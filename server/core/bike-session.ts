import { type CancelScope, sleep, attempt } from './async.ts'
import { type BikeInfo, type Telemetry, ConsoleParser } from './console-parser.ts'
import { type PortLike, SerialPort } from './serial-port.ts'
import { type BikeKeys, BikeKeysKit } from './keys.ts'
import { trimWS } from './bytes.ts'

export type LineKind = 'rx' | 'tx' | 'note' | 'error'
export interface ConsoleLine { id: number; time: number; kind: LineKind; text: string }

export const STOCK_BLE_COMPILE = 'Mar 29 2021 / 14:17:30'

export class SessionError extends Error {
  static notConnected = (): SessionError => new SessionError('No bike connected')
  static timeout = (): SessionError => new SessionError('Timed out')
  static refused = (s: string): SessionError => new SessionError(s)
  static loginFailed = (): SessionError => new SessionError('Console login failed: check the password')
}

export function posixText(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  const table: [RegExp, number, string][] = [
    [/no such file/i, 2, 'No such file or directory'], [/resource busy/i, 16, 'Resource busy'],
    [/permission denied/i, 13, 'Permission denied'], [/device not configured/i, 6, 'Device not configured'],
    [/bad file descriptor/i, 9, 'Bad file descriptor'], [/input\/output/i, 5, 'Input/output error'],
  ]
  for (const [re, n, t] of table) if (re.test(msg)) return `The operation couldn’t be completed. (POSIX error ${n} - ${t})`
  return msg
}

const NEWLINE = /\r\n|[\n\v\f\r\x85\u2028\u2029]/

type Console = 'login' | 'mainboard' | 'unknown'

export class BikeSession {
  static openPort: (path: string) => PortLike = (path) => new SerialPort(path)
  port: PortLike | null = null
  loggedIn = false
  awaitingLogin = false
  lines: ConsoleLine[] = []
  info: BikeInfo = {}
  telemetry: Telemetry | null = null
  history: Telemetry[] = []
  busy: string | null = null

  onTelemetry: ((t: Telemetry) => void) | null = null
  onInfo: ((i: BikeInfo) => void) | null = null
  onLogLine: ((line: string, ts: number | null) => void) | null = null
  onConsole: ((l: ConsoleLine) => void) | null = null
  onChange: (() => void) | null = null
  onLinesReset: (() => void) | null = null

  private password: string | null = null
  private rx: Buffer[] = []
  private rxLen = 0
  private rxBase = 0
  private partial = ''
  private nextID = 0
  private raw: ((d: Buffer) => void) | null = null

  demo = false
  scope: CancelScope | null = null
  get isConnected(): boolean { return this.demo || this.port?.isOpen === true }
  get mark(): number { return this.rxBase + this.rxLen }

  private changed(): void { this.onChange?.() }
  setBusy(s: string | null): void { this.busy = s; this.changed() }

  async connect(path: string): Promise<void> {
    this.disconnect()
    const p = BikeSession.openPort(path)
    p.onData = (d) => this.receive(d)
    p.onClose = () => this.dropped()
    try { await p.open() } catch (e) { throw new Error(posixText(e)) }
    this.port = p
    this.note(`Connected to ${path}`)
    await attempt(p.write(Buffer.from('\r')))
    this.changed()
  }

  disconnect(): void {
    const p = this.port
    if (p && p.isOpen) this.note(`Disconnected from ${p.path}`)
    p?.close()
    this.port = null
    this.loggedIn = false
    this.awaitingLogin = false
    this.password = null
    this.changed()
  }

  private dropped(): void {
    this.note('Serial adapter disconnected', 'error')
    this.port = null; this.loggedIn = false; this.password = null
    this.changed()
  }

  private receive(d: Buffer): void {
    this.raw?.(d)
    this.rx.push(Buffer.from(d)); this.rxLen += d.length
    if (this.rxLen > 2_000_000) {
      const all = Buffer.concat(this.rx)
      this.rx = [all.subarray(1_000_000)]; this.rxLen = all.length - 1_000_000; this.rxBase += 1_000_000
    }
    this.partial += d.toString('utf8')
    let m: RegExpExecArray | null
    while ((m = NEWLINE.exec(this.partial))) {
      const line = ConsoleParser.clean(this.partial.slice(0, m.index))
      this.partial = this.partial.slice(m.index + m[0].length)
      if (trimWS(line)) this.handle(line)
    }
    const p = ConsoleParser.clean(this.partial)
    if (p.endsWith('Login: ') || p === 'Login:') { this.awaitingLogin = true; this.loggedIn = false }
    this.changed()
  }

  replay(text: string): void {
    this.receive(Buffer.from(text, 'utf8'))
    this.onInfo?.(this.info)
  }

  private handle(line: string): void {
    this.append('rx', line)
    this.onLogLine?.(line, ConsoleParser.logTime(line))
    if (line.includes('Welcome to ES3')) { this.loggedIn = true; this.awaitingLogin = false }
    if (line.startsWith('Login:') && !line.includes('*')) { this.awaitingLogin = true; this.loggedIn = false }
    if (line.startsWith('ES3 v') || line.startsWith('Wake Reason')) this.loggedIn = false
    const t = ConsoleParser.telemetry(line)
    if (t) {
      this.telemetry = t
      this.history.push(t); if (this.history.length > 720) this.history.shift()
      this.onTelemetry?.(t)
    } else if (ConsoleParser.apply(line, this.info)) {
      this.onInfo?.(this.info)
    }
  }

  quiet = false

  private append(k: LineKind, s: string): void {
    if (this.quiet && k === 'rx') return
    const line: ConsoleLine = { id: this.nextID, time: Date.now() / 1000, kind: k, text: this.scrubSecret(s) }
    this.nextID += 1
    this.lines.push(line)
    if (this.lines.length > 6000) { this.lines.splice(0, 1000); this.onLinesReset?.() }
    this.onConsole?.(line)
    this.changed()
  }

  private scrubSecret(s: string): string {
    s = s.replace(/(?<![0-9a-fA-F])[0-9a-fA-F]{32}(?![0-9a-fA-F])/g, '•'.repeat(8) + ' (key hidden)')
    const pw = this.password
    if (!pw || [...pw].length < 4 || !s.includes(pw)) return s
    return s.replaceAll(pw, '••••••')
  }

  note(s: string, k: LineKind = 'note'): void { this.append(k, s) }
  clearConsole(): void { this.lines = []; this.onLinesReset?.(); this.changed() }

  setInfo(i: BikeInfo): void { this.info = i; this.changed() }
  clearTable(): void { this.info.table = null }

  static refusal(cmd: string): string | null {
    const c = cmd.toLowerCase().split(' ').filter((x) => x)
    if (c.some((w) => w.includes('ccfg'))) return 'Blocked: `dump ccfg` permanently unlocks the Bluetooth chip\'s debug port.'
    if (c[0] === 'breadreg' && c.length >= 3) {
      const n = /^[+-]?\d+$/.test(c[2]) ? parseInt(c[2], 10) : null
      if (n !== null && n > 6) return 'Blocked: read at most 6 battery registers per command. Longer `breadreg` output writes a log line over 256 characters, which crashes the bike in a reset loop.'
    }
    return null
  }

  static needsConfirmation(cmd: string): string | null {
    const head = cmd.toLowerCase().split(' ').filter((x) => x)[0] ?? ''
    const warn: Record<string, string> = {
      'factory': 'Loads factory defaults (region, shift points, settings).',
      'factory-shipping': 'Puts the bike in factory shipping mode, ignoring the battery.',
      'shipping': 'Puts the bike in shipping mode; it wakes again on the charger.',
      'batware': 'Starts a battery firmware update.', 'batboot': 'Starts a battery boot loader update.',
      'batreset': 'Resets the battery controller.', 'shiftware': 'Starts a shifter firmware update.',
      'pack-delete': 'Deletes the update archive on the Bluetooth chip.',
      'error': 'Sets an error code on the bike.',
      'bmsdebug': 'Prints battery Modbus traffic into the log. Keep `breadreg` to 6 registers while it is on and switch it off afterwards.',
    }
    return Object.hasOwn(warn, head) ? warn[head] : null
  }

  async send(cmd: string, echo = true): Promise<void> {
    const port = this.port
    if (!port || !port.isOpen) throw SessionError.notConnected()
    const r = BikeSession.refusal(cmd)
    if (r) { this.note(r, 'error'); throw SessionError.refused(r) }
    if (echo) this.append('tx', cmd)
    try { await port.write(Buffer.from(cmd + '\r', 'utf8')) } catch (e) { throw new Error(posixText(e)) }
  }

  private async writePort(s: string): Promise<void> {
    const port = this.port
    if (!port) throw SessionError.notConnected()
    try { await port.write(Buffer.from(s, 'utf8')) } catch (e) { throw new Error(posixText(e)) }
  }

  private async reachMainBoard(): Promise<Console> {
    if (!this.port) throw SessionError.notConnected()
    for (let i = 0; i < 4; i++) {
      const m = this.mark
      await this.writePort('\r')
      await attempt(sleep(500, this.scope))
      const t = this.text(m)
      if (t.includes('Login:') || this.awaitingLogin) return 'login'
      if (t.includes('> ') || t.includes('Bad command')) {
        this.note('Leaving the Bluetooth chip shell (exit)')
        await this.writePort('exit\r')
        await sleep(1000)
        continue
      }
      const v = this.mark
      await this.writePort('ver\r')
      if ((await attempt(this.waitFor(['CMD_BLE_MAC'], v, 3))) !== null) return 'mainboard'
      const vt = this.text(v)
      if (vt.includes('BLE MAC Address') || vt.includes('Find-My')) {
        this.note('Leaving the Bluetooth chip shell (exit)')
        await this.writePort('exit\r')
        await sleep(1000)
        continue
      }
      if (vt.includes('Login:')) return 'login'
    }
    return 'unknown'
  }

  async login(pw: string): Promise<void> {
    if (!this.port) throw SessionError.notConnected()
    const now = await this.reachMainBoard()
    if (now === 'mainboard') {
      this.password = pw
      this.loggedIn = true; this.awaitingLogin = false; this.changed()
      return
    }
    if (!(now === 'login' || this.awaitingLogin)) {
      throw SessionError.refused('Couldn\'t reach the bike\'s Login: prompt — the console may be stuck in the Bluetooth chip shell. Disconnect and reconnect, or power-cycle the bike.')
    }
    this.password = pw
    const m = this.mark
    this.append('tx', '•••••• (password)')
    await this.writePort(pw + '\r')
    try {
      await this.waitFor(['Welcome to ES3'], m, 6, ['Login incorrect', 'Error login'])
      this.loggedIn = true; this.awaitingLogin = false; this.changed()
    } catch {
      this.password = null
      throw SessionError.loginFailed()
    }
  }

  async relogin(): Promise<void> {
    if (this.password === null) throw SessionError.loginFailed()
    await this.login(this.password)
  }

  async ensureMainBoard(): Promise<void> { await this.reachMainBoard() }

  get canRelogin(): boolean { return this.password !== null }

  text(since: number): string {
    const s = Math.max(0, since - this.rxBase)
    if (s >= this.rxLen) return ''
    if (this.rx.length > 1) this.rx = [Buffer.concat(this.rx)]
    return this.rx[0].subarray(s).toString('utf8')
  }

  async waitFor(patterns: string[], since: number, timeout: number, failOn: string[] = []): Promise<string> {
    const end = Date.now() + timeout * 1000
    while (Date.now() < end) {
      const t = this.text(since)
      const f = failOn.find((x) => t.includes(x))
      if (f !== undefined) throw SessionError.refused(`Bike reported "${f}"`)
      const p = patterns.find((x) => t.includes(x))
      if (p !== undefined) return p
      if (!this.isConnected) throw SessionError.notConnected()
      await sleep(50, this.scope)
    }
    this.note(`no answer in ${timeout} s (expected ${patterns.join(' / ')})`)
    throw SessionError.timeout()
  }

  async run(cmd: string, until: string[], timeout = 8, failOn: string[] = [], echo = true): Promise<void> {
    const m = this.mark
    await this.send(cmd, echo)
    await this.waitFor(until, m, timeout, failOn)
  }

  async refresh(): Promise<void> {
    this.info.table = null
    await this.run('ver', ['CMD_BLE_MAC'], 6)
    await this.run('show', ['bike state', 'Region:'], 6)
    await sleep(400)
    await attempt(this.run('motorstatus', ['io '], 6))
    await sleep(300)
    this.onInfo?.(this.info)
    this.changed()
  }

  async bleShell(): Promise<{ mac: string | null }> {
    if (!this.isConnected) throw SessionError.notConnected()
    try {
      let m = this.mark
      await this.send('bledebug')
      await this.waitFor(['Connect to UART8'], m, 10)
      await sleep(500, this.scope)
      await this.send('', false)
      await sleep(300, this.scope)
      m = this.mark
      await this.send('ver')
      await this.waitFor(['BLE MAC Address'], m, 8)
      await attempt(this.waitFor(['Compile date'], m, 2))
      await sleep(400, this.scope)
      const vt = this.text(m)
      const macLine = vt.split(/\r?\n/).find((l) => l.includes('BLE MAC Address')) ?? ''
      const hex = macLine.slice(macLine.indexOf('BLE MAC Address') + 15).replace(/[^0-9A-Fa-f]/g, '')
      const mac = hex.length >= 12 && !/^0{12}/.test(hex) ? hex.slice(0, 12).toUpperCase().match(/../g)!.join(':') : null
      const cm = /Compile date \/ time[ .]*:\s*(.+?)\s*$/m.exec(vt)
      const compile = cm ? cm[1].replace(/\s+/g, ' ') : null
      m = this.mark
      await this.send('help')
      await attempt(this.waitFor(['rtos-statistics', 'print the valid key slots'], m, 6))
      await sleep(300, this.scope)
      const ht = this.text(m)
      const reader = ht.includes('print the valid key slots'), stockCmd = ht.includes('rtos-statistics')
      this.info.bleCompile = compile
      this.info.bleKind = compile === null ? null
        : compile !== STOCK_BLE_COMPILE ? 'other'
        : reader ? 'keyreader' : stockCmd ? 'stock' : 'other'
      this.note(`Bluetooth chip: compiled ${compile ?? '?'} · ${this.info.bleKind ?? 'unknown'}`)
      this.changed()
      return { mac }
    } finally {
      await attempt(this.ensureMainBoard())
    }
  }

  async extractKeys(): Promise<BikeKeys> {
    if (!this.isConnected) throw SessionError.notConnected()
    await this.ensureMainBoard()
    if (!this.loggedIn) await this.relogin()
    await this.refresh()
    try {
      let m = this.mark
      await this.send('bledebug')
      await this.waitFor(['Connect to UART8'], m, 10)
      await sleep(500, this.scope)
      await this.send('', false)
      await sleep(300, this.scope)
      m = this.mark
      await this.send('dump keys')
      await this.waitFor(['MKEY'], m, 15, ['Bad command', 'Unknown'])
      await sleep(400, this.scope)
      const keys = BikeKeysKit.parse(this.text(m), this.info.mac ?? null)
      if (!keys) throw SessionError.refused('Couldn\'t read the keys. Make sure the key-reader Bluetooth firmware is flashed.')
      await attempt(this.ensureMainBoard())
      this.note('Keys read from the bike', 'note')
      return keys
    } catch (e) {
      await attempt(this.ensureMainBoard())
      throw e
    }
  }

  async pullLog(): Promise<{ line: string; ts: number | null }[]> {
    if (!this.isConnected) throw SessionError.notConnected()
    if (!this.loggedIn) await this.relogin()
    const m = this.mark
    await this.send('logprn')
    let last = -1, stableFor = 0
    while (stableFor < 6) {
      await sleep(500, this.scope)
      const now = this.mark
      if (now === last) stableFor += 1; else { stableFor = 0; last = now }
      if (!this.isConnected) break
    }
    return ConsoleParser.logLines(this.text(m))
  }

  async withRaw<T>(sink: (d: Buffer) => void, body: () => Promise<T>): Promise<T> {
    this.raw = sink
    try { return await body() } finally { this.raw = null }
  }

  async writeRaw(d: Uint8Array): Promise<void> {
    const port = this.port
    if (!port) throw SessionError.notConnected()
    try { await port.write(d) } catch (e) { throw new Error(posixText(e)) }
  }
}
