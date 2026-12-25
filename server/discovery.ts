import { type BleChild, spawnBle } from './ble-spawn.ts'
import { attempt, errorText, sleep } from './core/async.ts'
import { BikeSession } from './core/bike-session.ts'
import { type BikeInfo, ConsoleParser, InfoKit } from './core/console-parser.ts'
import type { BikeKeys } from './core/keys.ts'
import { ConsolePassword } from './core/keys.ts'
import { SerialPort } from './core/serial-port.ts'
import { normalizeMac, type Store } from './db.ts'
import { STOCK_STAMP, firmwareState, isStockMotor, mooffastImages } from './mooffast.ts'

export type CableStatus = 'connecting' | 'asleep' | 'ready' | 'busy' | 'error'

export interface CableBike {
  path: string
  status: CableStatus
  message: string | null
  bikeId: string | null
  session: BikeSession
  reading?: Promise<void> | null
  logRead?: boolean
  pendingLog?: { line: string; ts: number | null }[]
  soc?: number | null
}

export function logEntry(raw: string, ts: number | null): { line: string; ts: number | null } | null {
  const line = ConsoleParser.clean(raw).trim()
  if (!line || ConsoleParser.telemetry(line) || /\bMBB\s+0x/.test(line)) return null
  if (ts === null && !/^\d{2}\/\d{2}:\d{2}:\d{2}\s/.test(line)) return null
  return { line, ts }
}

export const publicInfo = (i: BikeInfo, soc: number | null = null) => ({
  mac: i.mac ?? null, serial: i.serial ?? null, model: InfoKit.model(i), mainVersion: i.mainVersion ?? null,
  mainStamp: i.mainStamp ?? null, motorware: i.motorware ?? null, motorIO: i.motorIO ?? null, rsoc: soc,
  region: i.region ?? null, bleware: i.bleware ?? null, bleCompile: i.bleCompile ?? null, bleKind: i.bleKind ?? null, firmware: firmwareState(i.mainStamp, i.motorware),
  mainKind: !i.mainStamp ? null : i.mainStamp === STOCK_STAMP ? 'stock' : 'patched',
  motorKind: !i.motorware ? null : isStockMotor(i.motorware) ? 'stock' : 'patched',
})

export class CableManager {
  readonly bikes = new Map<string, CableBike>()
  private password: string
  private timer: ReturnType<typeof setTimeout> | null = null
  onChange: (() => void) | null = null
  onLogDue: ((b: CableBike) => void) | null = null

  readonly store: Store
  readonly listPorts: () => string[] | Promise<string[]>

  constructor(store: Store, listPorts: () => string[] | Promise<string[]> = SerialPort.available) {
    this.store = store; this.listPorts = listPorts
    const pw = ConsolePassword.find(mooffastImages().mainware)
    if (!pw) throw new Error('no console password in the mainware')
    this.password = pw
  }

  start(): void {
    let listing = false
    const tick = async (): Promise<void> => {
      if (listing) return
      listing = true
      const ports = await attempt(Promise.resolve(this.listPorts()))
      listing = false
      if (!ports || !this.timer) return
      const now = new Set(ports)
      for (const p of now) if (!this.bikes.has(p)) this.add(p)
      for (const [p, b] of this.bikes) if (!now.has(p) && b.status !== 'busy') this.remove(p)
    }
    this.timer = setInterval(() => void tick(), 1500)
    void tick()
  }

  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = null; for (const p of [...this.bikes.keys()]) this.remove(p) }

  private changed(): void { this.onChange?.() }

  private add(path: string): void {
    const session = new BikeSession()
    const b: CableBike = { path, status: 'connecting', message: 'Connecting…', bikeId: null, session }
    session.onLogLine = (line, ts) => {
      const soc = /SOC: (\d+) %/.exec(line)
      if (soc && !/LiPo/.test(line)) { b.soc = Number(soc[1]); this.changed() }
      const e = logEntry(line, ts)
      if (!e) return
      const id = b.bikeId
      if (id && this.store.bike(id)) { try { this.store.addLogs(id, [e]) } catch {} return }
      ;(b.pendingLog ??= []).push(e)
      if (b.pendingLog.length > 5000) b.pendingLog.shift()
    }
    session.onChange = () => {
      if (!session.isConnected && this.bikes.get(path) === b && b.status !== 'busy' && b.status !== 'connecting' && b.status !== 'error') { this.remove(path); return }
      this.changed()
    }
    this.bikes.set(path, b)
    this.changed()
    void this.probe(b)
  }

  private remove(path: string): void {
    const b = this.bikes.get(path)
    if (!b) return
    this.bikes.delete(path)
    b.session.onChange = null
    b.session.disconnect()
    this.changed()
  }

  private async probe(b: CableBike): Promise<void> {
    try { await b.session.connect(b.path) } catch (e) {
      b.status = 'error'; b.message = `Can't open the UART adapter: ${errorText(e)}`; this.changed(); return
    }
    while (this.bikes.get(b.path) === b) {
      try {
        await b.session.login(this.password)
        await this.read(b)
        return
      } catch (e) {
        if (this.bikes.get(b.path) !== b) return
        b.status = 'asleep'
        b.message = 'Wake the bike: press the power button'
        this.changed()
        await sleep(4000)
      }
    }
  }

  private read(b: CableBike): Promise<void> {
    if (b.reading) return b.reading
    const r = this.readNow(b).finally(() => { if (b.reading === r) b.reading = null })
    b.reading = r
    return r
  }

  async idle(b: CableBike): Promise<void> { while (b.reading) await attempt(b.reading) }

  private async readNow(b: CableBike): Promise<void> {
    await b.session.refresh()
    const i = b.session.info
    const shell = await attempt(b.session.bleShell())
    if (!i.mac) i.mac = shell?.mac ?? null
    const id = normalizeMac(i.mac ?? '')
    if (!id) throw new Error('no MAC in ver')
    b.bikeId = id
    if (b.status !== 'busy') { b.status = 'ready'; b.message = null }
    if (this.store.bike(id)) {
      this.store.upsert(id, { model: InfoKit.model(i), serial: i.serial ?? null, firmware: firmwareState(i.mainStamp, i.motorware), mainStamp: i.mainStamp ?? null, motorware: i.motorware ?? null })
    }
    this.flushLog(b)
    this.changed()
  }

  flushLog(b: CableBike): void {
    const id = b.bikeId
    if (!id || !this.store.bike(id)) return
    if (b.pendingLog?.length) { this.store.addLogs(id, b.pendingLog); b.pendingLog = [] }
    if (!b.logRead) this.onLogDue?.(b)
  }

  async refresh(path: string): Promise<void> {
    const b = this.bikes.get(path)
    if (!b || b.status === 'busy' || b.status === 'connecting') return
    try {
      if (!b.session.loggedIn) await b.session.login(this.password)
      await this.read(b)
    } catch {
      b.status = 'asleep'; b.message = 'Wake the bike: press the power button'; this.changed()
      void this.probe(b)
    }
  }

  byBike(id: string): CableBike | null {
    for (const b of this.bikes.values()) if (b.bikeId === id) return b
    return null
  }

  setBusy(b: CableBike, busy: boolean): void {
    b.status = busy ? 'busy' : b.session.loggedIn ? 'ready' : 'asleep'
    if (!busy) void attempt(this.read(b))
    this.changed()
  }
}

export interface BleFound { id: string; name: string; rssi: number; lastSeen: number; mac: string | null }
export interface BleInfo { fw: string; region: number; power: number; frame: string; motor?: string; failed?: string[] }

export interface BleBridge {
  lost?(id: string): boolean
  info(id: string, keys: BikeKeys): Promise<BleInfo>
  flash(id: string, keys: BikeKeys, pack: Buffer, progress: (p: number) => void, plain?: boolean): Promise<void>
  riding(id: string, keys: BikeKeys, set?: { region?: number; shift?: number[]; power?: number[] }): Promise<{ region: number; shift: number[]; power: number[] }>
  log(id: string, keys: BikeKeys, progress?: (p: number) => void): Promise<{ text: string; mode: number; size: number }>
}

export const macFromName = (name: string): string | null => {
  const m = /([0-9A-Fa-f]{12})$/.exec(name.trim())
  return m ? normalizeMac(m[1]) : null
}

export class BleManager implements BleBridge {
  status: 'off' | 'starting' | 'ready' | 'unavailable' = 'off'
  scanning = false
  message: string | null = null
  lost: (id: string) => boolean = () => false
  get found(): BleFound[] { return this.seen.filter((f) => !this.lost(f.id)) }
  onChange: (() => void) | null = null
  private seen: BleFound[] = []
  private child: BleChild | null = null
  private next = 1
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; progress?: (p: number) => void }>()

  private changed(): void { this.onChange?.() }

  private worker(): BleChild {
    if (this.child) return this.child
    this.status = 'starting'; this.changed()
    const c = spawnBle((m) => {
      if (m.ev === 'ready') { this.status = 'ready'; this.message = null }
      else if (m.ev === 'found') { this.seen = m.bikes.map((b: any) => ({ ...b, mac: macFromName(b.name) })); this.message = null }
      else if (m.ev === 'state' && m.poweredOn) this.message = null
      else if (m.ev === 'scanning') this.scanning = m.on
      else if (m.ev === 'error') this.message = m.error
      else if (m.ev === 'progress') this.pending.get(m.req)?.progress?.(m.p)
      else if (m.ev === 'result') {
        const p = this.pending.get(m.req); this.pending.delete(m.req)
        if (p) m.ok ? p.resolve(m.data) : p.reject(new Error(m.error))
      }
      this.changed()
    }, (why) => {
      this.child = null; this.scanning = false
      this.status = 'unavailable'
      this.message = why
      for (const p of this.pending.values()) p.reject(new Error(why))
      this.pending.clear()
      this.changed()
    })
    this.child = c
    return c
  }

  scan(on: boolean): void {
    if (!on && !this.child) return
    this.worker().send({ op: 'scan', on })
    if (!on) { this.scanning = false; this.changed() }
  }

  private call<T>(msg: object, progress?: (p: number) => void): Promise<T> {
    const req = this.next++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(req, { resolve, reject, progress })
      this.worker().send({ ...msg, req })
    })
  }

  info(id: string, keys: BikeKeys): Promise<BleInfo> { return this.call({ op: 'info', id, keys }) }
  flash(id: string, keys: BikeKeys, pack: Buffer, progress: (p: number) => void, plain = false): Promise<void> {
    return this.call({ op: 'flash', id, keys, pack: pack.toString('base64'), plain }, progress)
  }

  riding(id: string, keys: BikeKeys, set?: { region?: number; shift?: number[]; power?: number[] }): Promise<{ region: number; shift: number[]; power: number[] }> {
    return this.call({ op: 'riding', id, keys, set })
  }

  log(id: string, keys: BikeKeys, progress?: (p: number) => void): Promise<{ text: string; mode: number; size: number }> {
    return this.call({ op: 'log', id, keys }, progress)
  }

  stop(): void { this.child?.kill() }
}
