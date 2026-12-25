import { clock } from '../../../server/core/async.ts'
import { BLE } from '../../../server/core/ble-protocol.ts'

const bluetooth = (): any => (navigator as any).bluetooth
const NAMES = ['ES3', 'EX3']
const SERVICES = Array.from({ length: 16 }, (_, i) => BLE.uuid(0x5500 + i * 16))

type Listener = (...a: any[]) => void

class Emitter {
  private readonly on_ = new Map<string, Set<Listener>>()
  on(ev: string, f: Listener): void { this.on_.set(ev, (this.on_.get(ev) ?? new Set()).add(f)) }
  once(ev: string, f: Listener): void { const g: Listener = (...a) => { this.removeListener(ev, g); f(...a) }; this.on(ev, g) }
  removeListener(ev: string, f: Listener): void { this.on_.get(ev)?.delete(f) }
  removeAllListeners(ev: string): void { this.on_.delete(ev) }
  emit(ev: string, ...a: any[]): void { for (const f of [...this.on_.get(ev) ?? []]) f(...a) }
}

class Characteristic {
  private readonly c: any
  readonly uuid: string
  readonly properties: string[]
  constructor(c: any) {
    this.c = c; this.uuid = c.uuid
    this.properties = ['read', 'write', 'writeWithoutResponse', 'notify', 'indicate'].filter((p) => c.properties[p])
  }
  async readAsync(): Promise<Buffer> {
    const v: DataView = await this.c.readValue()
    return Buffer.from(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) as ArrayBuffer)
  }
  async writeAsync(d: Uint8Array): Promise<void> { await this.c.writeValueWithResponse(Uint8Array.from(d)) }
}

const GONE = 'The browser lost the bike: choose it again over Bluetooth'
const IDLE_MINUTES = 15
let changed: () => void = () => {}

class Peripheral extends Emitter {
  device: any
  readonly id: string
  readonly rssi = 0
  readonly advertisement: { localName: string; serviceUuids: string[] }
  lost = false
  reused = false
  private active = false
  private usedAt = Date.now()
  private opening: Promise<void> | null = null

  constructor(d: any) {
    super()
    this.id = d.id
    this.advertisement = { localName: d.name ?? '', serviceUuids: [] }
    this.use(d)
  }

  use(d: any): void {
    if (this.device !== d) d.addEventListener('gattserverdisconnected', () => this.dropped())
    this.device = d; this.usedAt = Date.now()
    this.setLost(false)
  }

  private setLost(v: boolean): void { if (this.lost !== v) { this.lost = v; changed() } }

  private dropped(): void {
    this.emit('disconnect')
    if (this.active || this.lost) return
    clock.set(() => { if (!this.active && !this.lost) void this.open().catch(() => {}) }, 1000)
  }

  open(): Promise<void> {
    if (this.device.gatt.connected) return Promise.resolve()
    if (this.opening) return this.opening
    const p: Promise<void> = this.device.gatt.connect().then(() => {}, (e: Error) => {
      if (/no longer in range/i.test(e.message)) this.setLost(true)
      throw this.lost ? new Error(GONE) : e
    }).finally(() => { if (this.opening === p) this.opening = null })
    this.opening = p
    return p
  }

  async connectAsync(): Promise<void> {
    if (this.lost) throw new Error(GONE)
    this.active = true; this.usedAt = Date.now()
    this.reused = this.device.gatt.connected
    await this.open()
  }

  disconnect(): void {
    this.active = false; this.usedAt = Date.now()
    if (!this.device.gatt.connected) this.drop()
  }

  drop(): void { this.opening = null; this.device.gatt.disconnect() }

  release(): void {
    if (this.active || this.lost || Date.now() - this.usedAt < IDLE_MINUTES * 60_000) return
    this.setLost(true); this.drop()
  }

  async discoverServicesAsync(): Promise<{ uuid: string; discoverCharacteristicsAsync(): Promise<Characteristic[]> }[]> {
    const list: any[] = await this.device.gatt.getPrimaryServices()
    return list.map((s) => ({
      uuid: s.uuid,
      discoverCharacteristicsAsync: async () => (await s.getCharacteristics()).map((c: any) => new Characteristic(c)),
    }))
  }
}

const chosen = new Map<string, Peripheral>()
function add(d: any): Peripheral {
  const known = chosen.get(d.id)
  if (known) { known.use(d); return known }
  const p = new Peripheral(d)
  chosen.set(d.id, p)
  return p
}

class Noble extends Emitter {
  state = bluetooth() ? 'poweredOn' : 'unsupported'
  async startScanningAsync(): Promise<void> { for (const p of chosen.values()) if (!p.lost) this.emit('discover', p) }
  async stopScanningAsync(): Promise<void> {}
}

export const hasBluetooth = (): boolean => !!bluetooth()

export async function chooseBike(): Promise<void> {
  const p = add(await bluetooth().requestDevice({ filters: NAMES.map((namePrefix) => ({ namePrefix })), optionalServices: SERVICES }))
  void p.open().catch(() => {})
}

export async function knownBikes(): Promise<void> {
  for (const d of await bluetooth()?.getDevices?.() ?? []) if (NAMES.some((n) => d.name?.startsWith(n))) add(d)
}

export const isChosen = (mac: string): boolean => [...chosen.values()].some((p) => !p.lost && p.advertisement.localName.toUpperCase().endsWith(mac.replaceAll(':', '')))

export const isLost = (id: string): boolean => chosen.get(id)?.lost === true

export function watchBikes(f: () => void): void {
  changed = f
  setInterval(() => { for (const p of chosen.values()) p.release() }, 30_000)
}

export default new Noble()
