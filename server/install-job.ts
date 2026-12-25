import { CancelScope, CancellationError, attempt, errorText, sleep } from './core/async.ts'
import { type BikeSession, SessionError } from './core/bike-session.ts'
import { sha256 } from './core/bytes.ts'
import { InfoKit } from './core/console-parser.ts'
import { baselinePack, startupSound, stockImage } from './core/paths.ts'
import { Ware } from './core/ware.ts'
import { YModemSender } from './core/ymodem.ts'
import { normalizeMac, type Store } from './db.ts'
import {
  type MooffastConfig, defaultConfig, type Images, combinedPack, firmwareState, mooffastImages, motorVersionOf, sameMotor, stockImages,
} from './mooffast.ts'

const STARTUP_SLOT = 16

const WAKE = 'Wake the bike'
const POWER_PROMPT = 'Press the power button on the handlebar to switch the bike back on'
const STOP_MARKERS = ['BIKE_CPU_STOP_MODE', 'Shipping Mode', 'EnterSTOPMode']

export type Action = 'mooffast' | 'stock' | 'keys' | 'bleware'
export type StepState = 'pending' | 'running' | 'done' | 'skipped' | 'failed'
export interface Step { title: string; state: StepState; detail: string | null }
export interface Check { label: string; ok: boolean | null; value: string }
export type Prompt = { kind: 'power-on' | 'choose-bike'; text: string } | null
export type RegionChoice = 'EU' | 'US' | null

export interface JobSnapshot {
  id: string; bikeId: string; action: Action; via: 'cable' | 'bluetooth'; steps: Step[]; progress: number | null
  prompt: Prompt; running: boolean; ok: boolean | null; error: string | null; canCancel: boolean
  checks: Check[]; startedAt: number; finishedAt: number | null; log: string[]
}

const REGION_INDEX: Record<'EU' | 'US', number> = { EU: 0, US: 1 }

export abstract class Job {
  readonly id = Math.random().toString(36).slice(2, 10)
  steps: Step[] = []
  progress: number | null = null
  prompt: Prompt = null
  running = false
  ok: boolean | null = null
  error: string | null = null
  checks: Check[] = []
  readonly startedAt = Date.now()
  finishedAt: number | null = null
  readonly log: string[] = []
  readonly console: string[] = []
  fullLog(): string { return this.console.length ? this.console.join('\n') : this.log.join('\n') }
  readonly scope = new CancelScope()
  protected locked = false
  protected current = -1
  onChange: (() => void) | null = null
  onLog: ((s: string) => void) | null = null

  readonly bikeId: string
  readonly action: Action
  readonly via: 'cable' | 'bluetooth'

  constructor(bikeId: string, action: Action, via: 'cable' | 'bluetooth', titles: string[]) {
    this.bikeId = bikeId; this.action = action; this.via = via
    this.steps = titles.map((title) => ({ title, state: 'pending', detail: null }))
  }

  protected changed(): void { this.onChange?.() }
  protected say(s: string): void { this.log.push(`${new Date().toISOString().slice(11, 19)}  ${s}`); this.onLog?.(s); this.changed() }
  protected begin(title: string): void {
    this.current = this.steps.findIndex((s) => s.title === title && s.state === 'pending')
    this.steps[this.current].state = 'running'; this.progress = null
    this.say(`▶ ${title}`)
    this.changed()
  }
  protected skip(title: string): void {
    const s = this.steps.find((x) => x.title === title && x.state === 'pending')
    if (s) s.state = 'skipped'
  }
  protected detail(s: string): void { this.say(`  ${s}`) }
  protected done(detail: string | null = null, state: StepState = 'done'): void {
    const s = this.steps[this.current]; s.state = state
    if (detail) this.say(`  ${detail}`)
    this.changed()
  }
  protected sleep(ms: number): Promise<void> { return sleep(ms, this.scope) }

  cancel(): boolean {
    if (!this.running || this.locked) return false
    this.scope.cancel(); return true
  }

  protected fail(e: unknown): void {
    const msg = e instanceof CancellationError ? 'Cancelled' : errorText(e)
    if (this.current >= 0) { this.steps[this.current].state = 'failed'; this.steps[this.current].detail = msg }
    for (const s of this.steps) if (s.state === 'pending') s.state = 'skipped'
    this.error = msg; this.ok = false
    this.say(`✖ ${msg}`)
  }

  snapshot(): JobSnapshot {
    return {
      id: this.id, bikeId: this.bikeId, action: this.action, via: this.via, steps: this.steps, progress: this.progress,
      prompt: this.prompt, running: this.running, ok: this.ok, error: this.error, canCancel: this.running && !this.locked,
      checks: this.checks, startedAt: this.startedAt, finishedAt: this.finishedAt, log: this.log.slice(-200),
    }
  }

  abstract run(): Promise<void>
}

export interface CableOptions {
  region: RegionChoice
  restoreBluetooth: boolean
  idle?: () => Promise<void>
  config?: MooffastConfig
}

export class CableInstallJob extends Job {
  private images: Images
  private withMotor = true
  private regionBefore: RegionChoice = null

  readonly session: BikeSession
  readonly store: Store
  readonly opts: CableOptions

  constructor(session: BikeSession, store: Store, bikeId: string, action: Action, opts: CableOptions) {
    const keySteps = ['Install the key reader', WAKE, 'Save the bike keys']
    const fwSteps = ['Send the firmware', 'Install the firmware', WAKE, 'Update the motor']
    super(bikeId, action, 'cable', action === 'keys' ? ['Check the bike', ...keySteps]
      : action === 'bleware' ? ['Check the bike', 'Install stock Bluetooth firmware', WAKE, 'Verify']
      : action === 'mooffast' ? ['Check the bike', ...keySteps, ...fwSteps, 'Verify']
      : ['Check the bike', ...fwSteps, ...(opts.restoreBluetooth ? ['Restore Bluetooth firmware', WAKE] : []), 'Verify'])
    this.session = session; this.store = store; this.opts = opts
    this.images = action === 'mooffast' ? mooffastImages(opts.config ?? defaultConfig()) : stockImages()
  }

  get targetMotor(): string { return motorVersionOf(this.images.motorware, InfoKit.model(this.session.info) === 'X3') }

  async run(): Promise<void> {
    if (this.running) return
    this.running = true
    this.session.scope = this.scope
    await this.opts.idle?.()
    const id = this.store.startInstall(this.bikeId, this.action, 'cable')
    const prevConsole = this.session.onConsole
    this.session.onConsole = (l) => {
      prevConsole?.(l)
      const t = new Date(l.time * 1000).toTimeString().slice(0, 8)
      this.console.push(`${t} ${l.kind === 'tx' ? '>' : l.kind === 'rx' ? ' ' : '#'} ${l.text}`)
      if (this.console.length > 20000) this.console.splice(0, 2000)
    }
    this.changed()
    try {
      await this.check()
      if (this.action === 'bleware') {
        await this.restoreBluetooth('Install stock Bluetooth firmware')
        this.begin('Verify')
          await this.session.refresh()
        await this.session.bleShell()
        const k = this.session.info.bleKind
        this.checks = [{ label: 'Bluetooth firmware', ok: k === 'stock', value: k === 'stock' ? 'stock 2.4.01' : this.session.info.bleCompile ?? 'no answer' }]
        if (k !== 'stock') throw SessionError.refused('The Bluetooth chip still doesn\'t report the stock firmware')
        this.done('stock 2.4.01 · compiled ' + this.session.info.bleCompile)
        this.ok = true; this.say('✔ Done'); return
      }
      if (this.action !== 'stock') await this.keys()
      if (this.action === 'keys') { this.ok = true; this.say('✔ Done'); return }
      const pack = combinedPack(this.images, this.withMotor)
      const names = ['mainware_1.09.03.bin', ...(this.withMotor ? ['motorware_S.0.00.22.bin'] : [])]
      this.begin('Send the firmware')
      const mark = await this.upload(pack, 'mooffast.pck', names)
      this.done(`${Math.round(pack.length / 1024)} KB sent and confirmed`)
      this.begin('Install the firmware')
      await this.installMain()
      this.begin('Update the motor')
      await this.updateMotor(mark)
      if (this.opts.restoreBluetooth && this.action === 'stock') await this.restoreBluetooth('Restore Bluetooth firmware')
      this.begin('Verify')
      await this.verify()
      await this.startupSound()
      this.ok = true
      this.say('✔ Done')
    } catch (e) {
      this.fail(e)
      this.session.scope = null
      if (this.locked) this.say('  the bike may still be installing: leave it connected and powered; it restarts by itself')
      else await attempt(this.session.ensureMainBoard())
    } finally {
      this.running = false; this.locked = false; this.prompt = null; this.progress = null
      this.session.scope = null
      this.finishedAt = Date.now()
      this.session.onConsole = prevConsole
      this.store.finishInstall(id, this.ok === true, this.ok ? 'installed' : (this.error ?? 'failed'), this.log.join('\n') + '\n\n--- console ---\n' + this.console.join('\n'))
      this.changed()
    }
  }

  private async check(): Promise<void> {
    this.begin('Check the bike')
    const s = this.session
    if (!s.isConnected) throw SessionError.notConnected()
    await s.ensureMainBoard()
    if (!s.loggedIn) await s.relogin()
    await s.refresh()
    const i = s.info
    const mac = normalizeMac(i.mac ?? '')
    if (!mac || mac !== this.bikeId) throw SessionError.refused('The debug port is connected to a different bike than the one selected')
    if (i.mainVersion !== '1.09.03') throw SessionError.refused(`This bike runs mainware ${i.mainVersion ?? 'unknown'}; the patch needs 1.9.3`)
    if (i.bleware == null) throw SessionError.refused('The Bluetooth chip doesn\'t answer; sending firmware needs it')
    const soc = this.store.lastSoc(this.bikeId, Date.now() - 30 * 60_000) ?? i.rsoc
    if (soc != null && soc < 30) throw SessionError.refused(`Battery at ${soc} %: charge it to 30 % or more first`)
    if (i.motorware != null && !/^[SX]\.0\.00\.\d+$/.test(i.motorware)) throw SessionError.refused(`Unknown motorware ${i.motorware}`)
    this.regionBefore = i.region === 'EU' || i.region === 'US' ? i.region : null
    this.withMotor = !sameMotor(i.motorware, this.targetMotor)
    this.done(`battery ${soc ?? '?'} % · mainware ${i.mainStamp ?? '?'} · motor ${i.motorware ?? 'not answering'}`)
  }

  private async keys(): Promise<void> {
    const reader = 'Install the key reader', save = 'Save the bike keys'
    if (this.store.keys(this.bikeId)) {
      this.skip(reader); this.skip(WAKE); this.begin(save); this.done(); return
    }
    this.begin(reader)
    if (await this.tryDump()) {
      this.done(null, 'skipped'); this.skip(WAKE); this.begin(save); this.done(); return
    }
    const m = await this.upload(baselinePack('keyreader'), 'keyreader.pck', null)
    this.locked = true; this.changed()
    await this.bluetoothInstalled(m)
    this.locked = false
    this.begin(save)
    if (!await this.tryDump()) throw SessionError.refused('The key reader is installed but the keys couldn\'t be read')
    this.done()
  }

  private async tryDump(): Promise<boolean> {
    try {
      const k = await this.session.extractKeys()
      this.store.saveKeys(this.bikeId, k)
      return true
    } catch (e) {
      if (e instanceof CancellationError) throw e
      this.say(`  ${errorText(e)}`)
      return false
    }
  }

  private async upload(pack: Buffer, name: string, expect: string[] | null): Promise<number> {
    const s = this.session
    let m = s.mark
    for (let tries = 1; ; tries++) {
      m = s.mark
      await s.send('bledebug')
      await s.waitFor(['Connect to UART8'], m, 10)
      await this.sleep(600)
      await s.send('', false)
      await this.sleep(400)
      m = s.mark
      await s.send('pack-delete')
      const r = await s.waitFor(['Done', 'not recognized', 'Bad command'], m, 120)
      if (r === 'Done') break
      if (tries >= 3) throw SessionError.refused('The Bluetooth chip didn\'t take the upload command')
      this.say('  not in the Bluetooth chip shell yet, trying again')
      await attempt(s.ensureMainBoard())
    }
    m = s.mark
    await s.send('pack-upload')
    await this.sleep(300)
    const port = s.port
    if (!port) throw SessionError.notConnected()
    const y = new YModemSender((d) => port.write(d), this.scope)
    let last = 0
    await s.withRaw((d) => y.receive(d), () => y.send(name, pack, (p) => {
      this.progress = p
      if (Date.now() - last > 120 || p >= 1) { last = Date.now(); this.changed() }
    }))
    this.progress = null
    await s.waitFor(['successfully received'], m, 30)
    if (expect === null) return m
    for (let n = 1; n <= 4; n++) {
      const lm = s.mark
      await s.send('pack-list')
      const ok = await attempt(async () => {
        const end = Date.now() + 6000
        while (Date.now() < end) {
          const t = s.text(lm)
          if (expect.every((x) => t.includes(x))) return true
          await this.sleep(100)
        }
        throw new Error('listing incomplete')
      })
      if (ok) return m
      this.say(`  pack-list attempt ${n} didn't show every file`)
    }
    throw SessionError.refused('The bike didn\'t confirm the files it received')
  }

  private async startupSound(): Promise<void> {
    const kind = this.action === 'mooffast' ? 'mooffast' : 'stock'
    const s = this.session
    try {
      const file = startupSound(kind)
      const sha = sha256(file)
      if (this.store.startupSound(this.bikeId) === sha) { this.say(`  startup sound: ${kind} already on the bike, skipped`); return }
      await s.ensureMainBoard()
      this.store.setStartupSound(this.bikeId, null)
      let m = s.mark
      await s.send('bledebug')
      await s.waitFor(['Connect to UART8'], m, 10)
      await this.sleep(600)
      await s.send('', false)
      await this.sleep(400)
      m = s.mark
      await s.send(`audio-upload ${STARTUP_SLOT}`)
      await s.waitFor(['YModem audio file request'], m, 8, ['Bad command', 'not recognized', 'should be in range'])
      const port = s.port
      if (!port) throw SessionError.notConnected()
      const y = new YModemSender((d) => port.write(d), this.scope)
      await s.withRaw((d) => y.receive(d), () => y.send(`sound_${STARTUP_SLOT}.bin`, file, () => {}))
      await s.waitFor(['successfully received'], m, 30, ['YModem returned with status'])
      this.store.setStartupSound(this.bikeId, sha)
      this.say(`  startup sound: ${kind} (${Math.round(file.length / 1024)} KB, slot ${STARTUP_SLOT})`)
    } catch (e) {
      if (e instanceof CancellationError) throw e
      this.say(`  startup sound not written: ${errorText(e)}`)
    } finally {
      await attempt(s.ensureMainBoard())
    }
  }

  private async wakeUp(): Promise<void> {
    const s = this.session
    this.locked = false
    this.detail('the bike switched itself off')
    this.setPrompt({ kind: 'power-on', text: POWER_PROMPT })
    const m = s.mark
    await s.waitFor(['Wake Reason', 'ES3 v', 'S3.0 Main'], m, 900)
    this.setPrompt(null)
    await this.sleep(3000)
    await s.relogin()
  }

  private async bluetoothInstalled(m: number): Promise<void> {
    const r = await this.session.waitFor(['Firmware updated', 'Platform reset', 'Wake Reason', 'ES3 v', 'S3.0 Main'], m, 240)
    const t = this.session.text(m)
    await this.awaitButton(m + Buffer.byteLength(t.slice(0, Math.max(0, t.indexOf(r)))))
  }

  private async awaitButton(m: number): Promise<void> {
    const s = this.session
    this.locked = false
    this.done()
    this.begin(WAKE)
    this.setPrompt({ kind: 'power-on', text: POWER_PROMPT })
    const on = (): boolean => {
      const t = s.text(m)
      if (t.includes('BIKE_TURN_ON')) return true
      const stop = Math.max(...STOP_MARKERS.map((k) => t.lastIndexOf(k)))
      return stop >= 0 && t.lastIndexOf('Wake Reason') > stop
    }
    const end = Date.now() + 900_000
    while (!on()) {
      if (!s.isConnected) throw SessionError.notConnected()
      if (Date.now() > end) throw SessionError.timeout()
      await this.sleep(300)
    }
    this.setPrompt(null)
    await this.sleep(3000)
    await s.relogin()
    this.bootMark = s.mark
    this.done()
  }

  private async waitReboot(m: number, timeout: number, holdPrompt = false): Promise<void> {
    const s = this.session
    const markers = ['Wake Reason', 'ES3 v', 'S3.0 Main', 'Welcome to ES3', 'Login:']
    const hard = Date.now() + 600_000
    const soft = Date.now() + timeout * 1000
    let lastMark = s.mark, quietSince = Date.now()
    while (Date.now() < hard) {
      if (!s.isConnected) throw SessionError.notConnected()
      if (markers.some((k) => s.text(m).includes(k)) || s.awaitingLogin) break
      if (s.mark !== lastMark) { lastMark = s.mark; quietSince = Date.now(); if (!holdPrompt) this.setPrompt(null) }
      else if (Date.now() - quietSince > 10_000) this.setPrompt({ kind: 'power-on', text: POWER_PROMPT })
      if (!this.prompt && Date.now() > soft) break
      await sleep(300)
    }
    this.setPrompt(null)
    this.bootMark = m
    await sleep(3000)
    await s.relogin()
  }

  private bootMark = 0

  private setPrompt(p: Prompt): void {
    if ((p === null) !== (this.prompt === null)) { this.prompt = p; if (p) this.say(`  ⏻ ${p.text}`); this.changed() }
  }

  private async installMain(): Promise<void> {
    const s = this.session
    const m = s.mark
    this.locked = true; this.changed()
    await s.send('pack-process')
    await s.waitFor(['pakfs', 'Write 0x08', 'Update Main by reboot', 'Update ok'], m, 60)
    this.detail('writing the mainware')
    await s.waitFor(['Update ok, Reboot'], m, 300, ['Update fail'])
    const ut = s.text(m)
    await this.awaitButton(m + Buffer.byteLength(ut.slice(0, Math.max(0, ut.indexOf('Update ok, Reboot')))))
  }

  private async updateMotor(processMark: number): Promise<void> {
    if (!this.withMotor) { this.done(`already ${this.targetMotor}`, 'skipped'); this.locked = false; return }
    const s = this.session
    const before = s.text(processMark).slice(0, Math.max(0, this.bootMark - processMark))
    if (before.includes('F2806-OK')) { this.done(`motor updated to ${this.targetMotor}`); this.locked = false; return }
    const from = Math.max(processMark, this.bootMark)
    const started = (): boolean => ['F_ready', 'F_upload', 'F2806-OK'].some((k) => s.text(from).includes(k))
    const end = Date.now() + 20_000
    while (!started() && Date.now() < end) await this.sleep(300)
    let m = from
    this.locked = true; this.changed()
    if (started()) this.detail('the bike is updating the motor by itself (~30 s, keep it parked)')
    else {
      this.detail('starting the motor update (~30 s, keep it parked)')
      m = s.mark
      await s.send('motorupdate')
    }
    for (;;) {
      try {
        await s.waitFor(['F2806-OK'], m, 180, ['F2806-err', 'Fail 0x', 'Not a F2806 file', ...STOP_MARKERS])
        break
      } catch (e) {
        if (!(e instanceof SessionError) || !STOP_MARKERS.some((k) => e.message.includes(k))) throw e
        if (s.text(m).includes('F_upload')) {
          throw SessionError.refused('The bike went to standby during the motor update. Connect the charger (it keeps the bike awake) and run the install again; the motor\'s boot loader is fine.')
        }
        await this.wakeUp()
        m = s.mark
        const until = Date.now() + 20_000
        while (!['F_ready', 'F_upload', 'F2806-OK'].some((k) => s.text(m).includes(k)) && Date.now() < until) await this.sleep(300)
        if (!['F_ready', 'F_upload', 'F2806-OK'].some((k) => s.text(m).includes(k))) { m = s.mark; await s.send('motorupdate') }
        this.detail('the bike is updating the motor (~30 s, keep it parked)')
      }
    }
    this.locked = false
    this.done(`motor updated to ${this.targetMotor}`)
  }

  private async restoreBluetooth(step: string): Promise<void> {
    this.begin(step)
    if (this.session.info.bleware == null) throw SessionError.refused('The Bluetooth chip doesn\'t answer')
    const m = await this.upload(Ware.pack([{ name: 'bleware_2.4.01.bin', data: stockImage('bleware') }]), 'bleware.pck', null)
    this.locked = true; this.changed()
    await this.bluetoothInstalled(m)
    this.locked = false
  }

  private async verify(): Promise<void> {
    const s = this.session
    await this.sleep(3000)
    s.info.mainStamp = null; s.info.motorware = null; s.info.motorIO = null; s.info.motorError = null
    await s.refresh()
    if (s.info.motorIO == null) { await this.sleep(2000); await attempt(s.run('motorstatus', ['io '], 8)) }
    const i = s.info
    const wantIO = this.action === 'mooffast' ? '01' : '00'
    this.checks = [
      { label: 'Mainware', ok: i.mainStamp === this.images.stamp, value: i.mainStamp ?? 'no answer' },
      { label: 'Motorware', ok: sameMotor(i.motorware, this.targetMotor), value: i.motorware ?? 'no answer' },

    ]
    if (!i.motorIO?.startsWith(wantIO)) this.checks.push({ label: 'Motor', ok: false, value: !i.motorIO ? 'not answering' : 'not as expected' })
    if (i.motorError && i.motorError !== '0000') this.checks.push({ label: 'Motor error', ok: false, value: i.motorError })
    const region = this.opts.region ?? this.regionBefore
    if (region && i.region !== region) {
      await s.send(`region ${REGION_INDEX[region]}`)
      await this.sleep(1000)
      await attempt(s.run('show', ['Region:'], 6))
    }
    if (region && s.info.region !== region) this.say(`  region is ${s.info.region ?? '?'}, expected ${region}`)
    const state = firmwareState(i.mainStamp, i.motorware)
    this.store.upsert(this.bikeId, {
      firmware: state, mainStamp: i.mainStamp ?? null, motorware: i.motorware ?? null,
      patchedAt: this.action === 'mooffast' && this.checks.every((c) => c.ok !== false) ? Date.now() : null,
    })
    const bad = this.checks.filter((c) => c.ok === false)
    if (bad.length) throw SessionError.refused(`Check failed: ${bad.map((c) => `${c.label} (${c.value})`).join(', ')}`)
    this.store.saveInstalledConfig(this.bikeId, this.action === 'mooffast' ? (this.opts.config ?? defaultConfig()) : null)
    this.done(this.action === 'mooffast' ? `Mooffast Patch running · ${i.motorware} · io ${i.motorIO}` : `stock firmware · ${i.motorware} · io ${i.motorIO}`)
  }
}
