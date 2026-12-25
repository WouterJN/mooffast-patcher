import { CancelScope, attempt, errorText, sleep } from './async.ts'
import { type BikeSession, SessionError } from './bike-session.ts'
import { type Region, consoleIndex, fileName } from './build-config.ts'
import type { BuiltFirmware } from './firmware-builder.ts'
import { YModemSender } from './ymodem.ts'

export type FlashPart = 'mainware' | 'motorware' | 'bluetooth'
export const FlashParts: FlashPart[] = ['mainware', 'motorware', 'bluetooth']
export type StepState = { kind: 'pending' } | { kind: 'running' } | { kind: 'done' } | { kind: 'failed'; error: string } | { kind: 'skipped' }
export interface FlashStep { id: number; title: string; state: StepState; detail: string | null }

export class FlashJob {
  steps: FlashStep[] = []
  progress: number | null = null
  running = false
  finished: boolean | null = null
  awaitingPowerOn = false
  private log: string[] = []
  readonly scope = new CancelScope()
  onChange: (() => void) | null = null

  readonly session: BikeSession
  readonly firmware: BuiltFirmware
  readonly parts: Set<FlashPart>
  readonly region: Region | null

  constructor(session: BikeSession, firmware: BuiltFirmware, parts: Iterable<FlashPart>, region: Region | null) {
    const ps = new Set([...parts].filter((p) => (p === 'mainware' ? firmware.mainware : p === 'motorware' ? firmware.motorware : firmware.bluetooth) !== null))
    this.session = session; this.firmware = firmware; this.parts = ps; this.region = region
    const t = ['Check the bike']
    if (ps.has('mainware')) t.push('Send mainware to the bike', 'Install mainware', 'Check mainware')
    if (ps.has('motorware')) t.push('Send motorware to the bike', 'Store motorware', 'Update the motor', 'Check the motor')
    if (ps.has('bluetooth')) t.push('Send Bluetooth firmware', 'Bluetooth installs', 'Check Bluetooth')
    if (region !== null) t.push('Set region')
    t.push('Read the bike')
    this.steps = t.map((title, id) => ({ id, title, state: { kind: 'pending' }, detail: null }))
  }

  get logText(): string { return this.log.join('\n') }
  get currentStepTitle(): string { return this.steps.find((s) => s.state.kind === 'running')?.title ?? '' }

  cancel(): void { this.scope.cancel() }

  private changed(): void { this.onChange?.() }
  private current = 0
  private installing = false
  private begin(i: number): void { this.current = i; this.steps[i].state = { kind: 'running' }; this.progress = null; this.say(`▶ ${this.steps[i].title}`); this.changed() }
  private done(detail: string | null = null): void {
    this.steps[this.current].state = { kind: 'done' }; this.steps[this.current].detail = detail
    if (detail !== null) this.say(`  ${detail}`)
    this.changed()
  }
  private say(s: string): void { this.log.push(s); this.session.note(s) }
  private sleep(ms: number): Promise<void> { return sleep(ms, this.scope) }

  async run(): Promise<void> {
    if (this.running) return
    this.running = true; this.finished = null
    this.session.scope = this.scope
    this.changed()
    try {
      let i = 0
      this.begin(i); await this.precheck(); i += 1
      if (this.parts.has('mainware')) {
        this.begin(i); await this.upload(this.firmware.pack('Mainware')!, 'nfs_main.pck', fileName('Mainware')); this.done(); i += 1
        this.begin(i); await this.installMain(); i += 1
        this.begin(i); await this.verifyMain(); i += 1
      }
      if (this.parts.has('motorware')) {
        this.begin(i); await this.upload(this.firmware.pack('Motorware')!, 'nfs_motor.pck', fileName('Motorware')); this.done(); i += 1
        this.begin(i); await this.storeMotor(); i += 1
        this.begin(i); await this.flashMotor(); i += 1
        this.begin(i); await this.verifyMotor(); i += 1
      }
      if (this.parts.has('bluetooth')) {
        this.begin(i); const m = await this.upload(this.firmware.pack('Bluetooth')!, 'nfs_ble.pck', null); this.done(); i += 1
        this.begin(i); await this.installBluetooth(m); i += 1
        this.begin(i); await this.session.refresh()
        if (this.session.info.bleware == null) throw SessionError.refused('The bike doesn\'t report its Bluetooth chip after the update')
        this.done('Bluetooth chip answers'); i += 1
      }
      if (this.region !== null) {
        const region = this.region
        this.begin(i)
        await this.session.send(`region ${consoleIndex(region)}`)
        await this.sleep(1000)
        await this.session.run('show', ['Region:'], 6)
        await this.sleep(300)
        if (this.session.info.region !== region) throw SessionError.refused(`The bike didn't take region ${region}`)
        this.done(`region ${region}`); i += 1
      }
      this.begin(i); await this.session.refresh(); this.done(); i += 1
      this.finished = true
      this.say('✔ Done')
    } catch (e) {
      const msg = errorText(e)
      this.steps[this.current].state = { kind: 'failed', error: msg }
      for (let j = this.current + 1; j < this.steps.length; j++) this.steps[j].state = { kind: 'skipped' }
      this.say(`✖ ${msg}`)
      this.session.scope = null
      if (this.installing) {
        this.say('  the bike may still be installing: leave it connected and powered; it restarts by itself')
      } else {
        await attempt(this.session.ensureMainBoard())
      }
      this.finished = false
    } finally {
      this.running = false; this.progress = null; this.awaitingPowerOn = false
      this.session.scope = null
      this.changed()
    }
  }

  private async precheck(): Promise<void> {
    const s = this.session
    if (!s.isConnected) throw SessionError.notConnected()
    await s.ensureMainBoard()
    if (!s.loggedIn) await s.relogin()
    await s.refresh()
    const i = s.info
    if (i.mainVersion !== '1.09.03') throw SessionError.refused(`This bike runs mainware ${i.mainVersion ?? 'unknown'}; nfs needs 1.9.3`)
    if (this.parts.has('motorware')) {
      if (i.motorware == null) this.say('  the motor isn\'t answering; installing the motorware restores it')
      else if (!/^[SX]\.0\.00\.\d+$/.test(i.motorware)) {
        throw SessionError.refused(`This bike runs motorware ${i.motorware}; nfs needs S.0.00.xx`)
      }
    }
    if (i.bleware == null) throw SessionError.refused('The bike doesn\'t report its Bluetooth version; sending files needs the Bluetooth chip')
    if (i.rsoc != null && i.rsoc < 30) throw SessionError.refused(`Battery at ${i.rsoc} %: charge it to 30 % or more first`)
    if (!s.canRelogin) throw SessionError.refused('Log in first (Connect → password)')
    this.done(`battery ${i.rsoc != null ? `${i.rsoc} %` : '?'}`)
  }

  private async upload(pack: Buffer, name: string, expect: string | null): Promise<number> {
    const s = this.session
    let m = s.mark
    await s.send('bledebug')
    await s.waitFor(['Connect to UART8'], m, 10)
    await this.sleep(600)
    await s.send('', false)
    await this.sleep(400)

    this.say('  clearing the transfer area')
    m = s.mark
    await s.send('pack-delete')
    await s.waitFor(['Done'], m, 120)

    this.say(`  sending ${Math.floor(pack.length / 1024)} KB`)
    m = s.mark
    await s.send('pack-upload')
    await this.sleep(300)
    const port = s.port
    if (!port) throw SessionError.notConnected()
    const y = new YModemSender((d) => port.write(d), this.scope)
    let lastPush = 0
    await s.withRaw((d) => y.receive(d), () => y.send(name, pack, (p) => {
      this.progress = p
      const now = Date.now()
      if (now - lastPush > 100 || p >= 1) { lastPush = now; this.changed() }
    }))
    this.progress = null
    this.changed()
    await s.waitFor(['successfully received'], m, 30)
    if (expect === null) return m

    for (let n = 1; n <= 4; n++) {
      m = s.mark
      await s.send('pack-list')
      if ((await attempt(s.waitFor([expect], m, 6))) !== null) return m
      this.scope.check()
      this.say(`  pack-list attempt ${n} did not show ${expect}`)
    }
    throw SessionError.refused('The bike didn\'t confirm the file it received')
  }

  private async process(): Promise<number> {
    const m = this.session.mark
    this.installing = true
    await this.session.send('pack-process')
    await this.session.waitFor(['pakfs', 'Write 0x08', 'Update Main by reboot', 'Update ok'], m, 60)
    return m
  }

  private async waitReboot(m: number, timeout: number): Promise<void> {
    const s = this.session
    const markers = ['Wake Reason', 'ES3 v', 'ES3.0 Main', 'Welcome to ES3', 'Login:']
    const hardDeadline = Date.now() + 600_000
    const softDeadline = Date.now() + timeout * 1000
    let lastMark = s.mark
    let quietSince = Date.now()
    while (Date.now() < hardDeadline) {
      if (!s.isConnected) throw SessionError.notConnected()
      if (markers.some((k) => s.text(m).includes(k)) || s.awaitingLogin) break
      const before = this.awaitingPowerOn
      if (s.mark !== lastMark) { lastMark = s.mark; quietSince = Date.now(); this.awaitingPowerOn = false }
      else if (Date.now() - quietSince > 10_000) this.awaitingPowerOn = true
      if (before !== this.awaitingPowerOn) this.changed()
      if (!this.awaitingPowerOn && Date.now() > softDeadline) break
      await this.sleep(300)
    }
    this.awaitingPowerOn = false
    this.changed()
    if (!s.isConnected) throw SessionError.notConnected()
    await this.sleep(3000)
    await s.relogin()
  }

  private async installMain(): Promise<void> {
    const m = await this.process()
    this.say('  installing; this takes a minute or two and the bike restarts')
    await this.session.waitFor(['Update ok, Reboot'], m, 300, ['Update fail'])
    await this.waitReboot(this.session.mark, 120)
    this.done('installed')
  }

  private async verifyMain(): Promise<void> {
    await this.session.refresh()
    if (this.session.info.mainStamp !== this.firmware.stamp) throw SessionError.refused('The bike still reports the previous mainware')
    this.done('the bike runs the new mainware')
  }

  private async installBluetooth(m: number): Promise<void> {
    this.say('  the Bluetooth chip installs and the bike restarts (it may power off and wait for you)')
    await this.session.waitFor(['Firmware updated', 'Wake Reason', 'ES3 v', 'ES3.0 Main'], m, 240)
    await this.waitReboot(m, 120)
    this.done('installed')
  }

  private motorMark = 0

  private async storeMotor(): Promise<void> {
    const m = await this.process()
    this.motorMark = m
    await this.waitReboot(m, 180)
    this.done('stored')
  }

  private async flashMotor(): Promise<void> {
    this.say('  updating the motor; keep the bike parked, about 30 s')
    const since = this.session.text(this.motorMark)
    const auto = since.includes('F_ready') || since.includes('F_upload') || since.includes('F2806-OK')
    const m = auto ? this.motorMark : this.session.mark
    if (auto) this.say('  the bike started the motor update by itself')
    else await this.session.send('motorupdate')
    try {
      await this.session.waitFor(['F2806-OK'], m, 180, ['F2806-err', 'Fail 0x', 'Not a F2806 file', 'EnterSTOPMode'])
    } catch (e) {
      if (e instanceof SessionError && e.message.includes('EnterSTOPMode')) {
        throw SessionError.refused('The bike went to standby during the motor update, so the motor has no program now. Connect the charger (it keeps the bike awake) and flash the motorware again; the motor\'s boot loader is fine.')
      }
      throw e
    }
    this.done('motor updated')
  }

  private async verifyMotor(): Promise<void> {
    const s = this.session
    await this.sleep(3000)
    await s.run('motorstatus', ['io '], 8)
    await this.sleep(300)
    const want = this.firmware.motorHasMarker
    const nfs = s.info.motorIO == null ? null : s.info.motorIO.startsWith('01')
    if (nfs !== want) throw SessionError.refused(want ? 'The motor still runs motorware without field weakening' : 'The motor still runs motorware with field weakening')
    const e = s.info.motorError
    if (e != null && e !== '0000') this.say(`  the motor reports an error (${e})`)
    this.done(want ? 'motor runs the new motorware (field weakening)' : 'motor runs the new motorware')
  }
}
