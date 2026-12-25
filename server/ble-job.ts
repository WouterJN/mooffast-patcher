import { errorText } from './core/async.ts'
import { BikeKeysKit } from './core/keys.ts'
import type { Store } from './db.ts'
import type { BleBridge } from './discovery.ts'
import { type Action, Job } from './install-job.ts'
import { type MooffastConfig, combinedPack, defaultConfig, mooffastImages, motorVersionOf, sameMotor, stockImages } from './mooffast.ts'

const CHOOSE_PROMPT = 'The browser loses the bike when it restarts. Once its display is on again, choose it to continue.'
const CHOOSE_SECONDS = 3600

export class BleInstallJob extends Job {
  readonly ble: BleBridge
  readonly store: Store
  readonly peripheral: string
  readonly installSeconds: number
  settleSeconds = 15
  motorWaitSeconds = 240
  promptAfterSeconds = 45
  wakeWaitSeconds = 360

  static readonly PLAIN_INSTALL_SECONDS = 300
  static readonly PLAIN_WAKE_WAIT_SECONDS = 720
  static readonly PLAIN_MOTOR_WAIT_SECONDS = 480

  readonly config: MooffastConfig
  private paused = 0

  constructor(ble: BleBridge, store: Store, bikeId: string, peripheral: string, action: Action, installSeconds = 140, config: MooffastConfig = defaultConfig()) {
    super(bikeId, action, 'bluetooth', ['Connect over Bluetooth', 'Send the firmware', 'Install the firmware', 'Wake the bike', 'Verify'])
    this.config = config
    this.ble = ble; this.store = store; this.peripheral = peripheral; this.installSeconds = installSeconds
  }

  private async reachable(): Promise<boolean> {
    const gone = (): boolean => this.ble.lost?.(this.peripheral) === true
    if (!gone()) return false
    const t0 = Date.now(), locked = this.locked
    this.locked = false
    this.prompt = { kind: 'choose-bike', text: CHOOSE_PROMPT }
    this.detail('the browser lost the bike: waiting until it is chosen again')
    while (gone() && Date.now() - t0 < CHOOSE_SECONDS * 1000) await this.sleep(500)
    this.prompt = null; this.locked = locked
    this.paused += Date.now() - t0
    this.changed()
    return !gone()
  }

  async run(): Promise<void> {
    if (this.running) return
    this.running = true
    const id = this.store.startInstall(this.bikeId, this.action, 'bluetooth')
    this.changed()
    try {
      const keys = this.store.keys(this.bikeId)
      if (!keys || !BikeKeysKit.hasUserKey(keys)) throw new Error('No key saved for this bike: read it over the debug port, or sign in with your VanMoof account')
      const plain = !BikeKeysKit.hasMkey(keys)
      this.begin('Connect over Bluetooth')
      let before
      for (let tries = 0; ; tries++) {
        try { before = await this.ble.info(this.peripheral, keys); break } catch (e) {
          if (/keys don't match/i.test(errorText(e))) this.store.rejectKeys(this.bikeId, 'The bike refused to sign in over Bluetooth with these keys (UKEY).')
          if (await this.reachable()) continue
          if (!/asleep/i.test(errorText(e)) || tries >= 4) { this.prompt = null; throw e }
          this.prompt = { kind: 'power-on', text: 'Press the power button on the handlebar to wake the bike' }
          this.detail('the bike is asleep: waiting for the power button')
          this.changed()
          await this.sleep(3000)
        }
      }
      this.prompt = null
      for (const f of before.failed ?? []) this.detail(`couldn't read: ${f}`)
      this.done(`signed in · firmware ${before.fw || '?'} · frame ${before.frame || '?'}`)

      this.begin('Send the firmware')
      const images = this.action === 'mooffast' ? mooffastImages(this.config) : stockImages()
      const pack = combinedPack(images, true)
      if (plain) this.detail('no manufacturer key saved: sending with the session key only, in small blocks. This is a lot slower')
      let last = 0
      await this.ble.flash(this.peripheral, keys, pack, (p) => {
        this.progress = p
        if (Date.now() - last > 150 || p >= 1) { last = Date.now(); this.changed() }
      }, plain)
      this.progress = null
      this.done(`${Math.round(pack.length / 1024)} KB sent`)

      const installWaitSeconds = plain ? Math.max(this.installSeconds, BleInstallJob.PLAIN_INSTALL_SECONDS) : this.installSeconds
      const wakeWaitSeconds = plain ? Math.max(this.wakeWaitSeconds, BleInstallJob.PLAIN_WAKE_WAIT_SECONDS) : this.wakeWaitSeconds
      const motorWaitSeconds = plain ? Math.max(this.motorWaitSeconds, BleInstallJob.PLAIN_MOTOR_WAIT_SECONDS) : this.motorWaitSeconds

      this.begin('Install the firmware')
      this.locked = true
      this.detail('the bike installs the firmware and restarts; this can take several minutes with no way to track it over Bluetooth — watch the bike itself')
      let info: Awaited<ReturnType<BleBridge['info']>> | null = null
      const settleMs = Math.min(20, installWaitSeconds) * 1000
      await this.sleep(settleMs)
      {
        this.paused = 0
        const t0 = Date.now()
        const budgetMs = installWaitSeconds * 1000
        let lastNote = Date.now()
        while (!info && Date.now() - t0 - this.paused < budgetMs) {
          try { info = await this.ble.info(this.peripheral, keys) } catch {
            if (Date.now() - lastNote > 20000) { this.detail('still installing, keep the bike close'); lastNote = Date.now() }
            if (!await this.reachable()) await this.sleep(5000)
          }
        }
      }
      this.locked = false
      this.done(info ? 'the bike answers again' : 'no answer yet; still waiting for it')

      this.begin('Wake the bike')
      if (!info) {
        this.detail('still waiting for the bike to come back')
        this.paused = 0
        const w0 = Date.now()
        while (!info && Date.now() - w0 - this.paused < wakeWaitSeconds * 1000) {
          try { info = await this.ble.info(this.peripheral, keys) } catch (e) {
            if (await this.reachable()) continue
            if (!this.prompt && Date.now() - w0 - this.paused > this.promptAfterSeconds * 1000) {
              this.prompt = { kind: 'power-on', text: 'Press the power button on the handlebar to switch the bike back on' }
            }
            this.detail(`waiting for the bike (${errorText(e)})`)
            this.changed()
            await this.sleep(8000)
          }
        }
      } else {
        await this.sleep(this.settleSeconds * 1000)
      }
      this.prompt = null
      if (!info) throw new Error('The bike didn\'t come back over Bluetooth. Connect it over the debug port to check it.')
      this.done()
      this.begin('Verify')
      const target = motorVersionOf(images.motorware, (info.motor ?? before.motor)?.startsWith('X'))
      let motor = info.motor ?? ''
      this.paused = 0
      const v0 = Date.now()
      let lastOk = Date.now()
      while (!sameMotor(motor, target) && Date.now() - v0 - this.paused < motorWaitSeconds * 1000) {
        this.detail(`motor reports ${motor || '?'}, waiting for ${target}`)
        this.changed()
        await this.sleep(8000)
        try {
          motor = (await this.ble.info(this.peripheral, keys)).motor ?? motor
          lastOk = Date.now(); this.prompt = null
        } catch {
          if (await this.reachable()) { lastOk = Date.now(); continue }
          if (!this.prompt && Date.now() - lastOk > this.promptAfterSeconds * 1000) {
            this.prompt = { kind: 'power-on', text: 'Press the power button on the handlebar to switch the bike back on' }
          }
        }
      }
      this.prompt = null
      const kind = this.action === 'mooffast' ? 'Mooffast motorware' : 'Factory motorware'
      this.checks = [
        { label: 'Bike answers after the install', ok: true, value: info.fw || 'yes' },
        { label: kind, ok: sameMotor(motor, target), value: motor || 'not reported' },
      ]
      if (!sameMotor(motor, target)) {
        try {
          const log = await this.ble.log(this.peripheral, keys)
          const tail = log.text.split(/\r?\n/).filter((l) => l.trim()).slice(-15).join('\n')
          if (tail) this.detail(`Bluetooth log, most recent lines:\n${tail}`)
          else this.detail('Bluetooth log is empty (logging may not be on yet on this bike)')
        } catch (e) {
          this.detail(`couldn't read the Bluetooth log: ${errorText(e)}`)
        }
        throw new Error(`The motor reports ${motor || 'no version'} instead of ${target}: the install didn't finish`)
      }
      this.store.upsert(this.bikeId, { firmware: this.action, motorware: motor, patchedAt: this.action === 'mooffast' ? Date.now() : null })
      this.store.saveInstalledConfig(this.bikeId, this.action === 'mooffast' ? this.config : null)
      this.done()
      this.ok = true
      this.say('✔ Done')
    } catch (e) {
      this.fail(e)
    } finally {
      this.running = false; this.locked = false; this.prompt = null; this.progress = null
      this.finishedAt = Date.now()
      this.store.finishInstall(id, this.ok === true, this.ok ? 'installed over Bluetooth' : (this.error ?? 'failed'), this.log.join('\n'))
      this.changed()
    }
  }
}
