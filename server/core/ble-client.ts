import { clock, errorText, sleep } from './async.ts'
import { fromHex } from './bytes.ts'
import { BLE } from './ble-protocol.ts'
import { type BikeKeys, BikeKeysKit } from './keys.ts'

export class BLEError extends Error {
  static unavailable = (): BLEError => new BLEError('Bluetooth isn\'t available on this Mac')
  static poweredOff = (): BLEError => new BLEError('Turn Bluetooth on')
  static notFound = (): BLEError => new BLEError('No bike found over Bluetooth. Wake it and keep the phone app closed.')
  static timeout = (s: string): BLEError => new BLEError(`Bluetooth timed out while ${s}`)
  static notConnected = (): BLEError => new BLEError('Not connected over Bluetooth')
  static missingChar = (s: string, offered = ''): BLEError => {
    const names: Record<string, string> = { '5511': 'firmware upload', '5512': 'firmware upload', '5552': 'frame number', '554a': 'firmware version', '5535': 'region', '5537': 'shift points', '5534': 'power level', '5501': 'sign-in', '5502': 'sign-in' }
    const id = /^6acc([0-9a-f]{4})/i.exec(s.replaceAll('-', ''))?.[1]?.toLowerCase()
    const what = id ? `${names[id] ?? 'feature'} 0x${id}` : s
    return new BLEError(`The bike didn't offer a Bluetooth feature the station needs (${what}). Switch Bluetooth off and on on this Mac and try again${offered ? `. What it offered: ${offered}` : ''}`)
  }
  static auth = (): BLEError => new BLEError('Bluetooth sign-in failed: the keys don\'t match this bike')
  static badKeys = (): BLEError => new BLEError('The saved keys for this bike are incomplete')
  static refused = (s: string): BLEError => new BLEError(s)
}

export interface FoundBike { id: string; name: string; rssi: number }
export type BLEPhase = 'idle' | 'scanning' | 'connecting' | 'discovering' | 'authenticating' | 'ready' | 'working'

const short = (u: string): string => u.replaceAll('-', '').toLowerCase()

function withTimeout<T>(seconds: number, what: string, op: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = clock.set(() => reject(BLEError.timeout(what)), seconds * 1000)
    op.then((v) => { clock.clear(t); resolve(v) }, (e) => { clock.clear(t); reject(e) })
  })
}

export class BLEClient {
  phase: BLEPhase = 'idle'
  poweredOn = false
  found: FoundBike[] = []
  onChange: (() => void) | null = null

  private noble: any = null
  private nobleLoad: Promise<any> | null = null
  gatt = ''
  private peripherals = new Map<string, any>()
  private peripheral: any = null
  private chars = new Map<string, any>()
  private keys: BikeKeys | null = null
  private scanResults = new Map<string, FoundBike>()

  private changed(): void { this.onChange?.() }
  private setPhase(p: BLEPhase): void { this.phase = p; this.changed() }

  prepare(): void { void this.manager().catch(() => {}) }

  private manager(): Promise<any> {
    if (this.nobleLoad) return this.nobleLoad
    this.nobleLoad = (async () => {
      const mod: any = await import('@stoprocent/noble')
      const n = mod.default ?? mod
      this.noble = n
      n.on('stateChange', (s: string) => { this.poweredOn = s === 'poweredOn'; this.changed() })
      n.on('discover', (p: any) => this.discovered(p))
      this.poweredOn = n.state === 'poweredOn'
      return n
    })()
    return this.nobleLoad
  }

  private async waitPowered(): Promise<any> {
    let n: any
    try { n = await this.manager() } catch { throw BLEError.unavailable() }
    if (n.state === 'poweredOn') return n
    if (n.state === 'unsupported' || n.state === 'unauthorized') throw BLEError.unavailable()
    await new Promise<void>((resolve) => {
      const f = (s: string): void => { if (s !== 'unknown' && s !== 'resetting') { n.removeListener('stateChange', f); resolve() } }
      n.on('stateChange', f)
      if (n.state !== 'unknown' && n.state !== 'resetting') { n.removeListener('stateChange', f); resolve() }
    })
    if (n.state !== 'poweredOn') {
      await new Promise<void>((resolve) => {
        const t = setTimeout(done, 5000)
        function done(): void { clearTimeout(t); n.removeListener('stateChange', f); resolve() }
        const f = (s: string): void => { if (s === 'poweredOn') done() }
        n.on('stateChange', f)
      })
    }
    if (n.state !== 'poweredOn') throw BLEError.poweredOff()
    return n
  }

  private discovered(p: any): void {
    const ad = p.advertisement ?? {}
    const name: string = ad.localName ?? ''
    const svc: string[] = ad.serviceUuids ?? []
    const up = name.toUpperCase()
    const isBike = svc.some((u) => u.toLowerCase().startsWith('6acc')) || up.startsWith('ES3') || up.startsWith('EX3') || up.startsWith('VANMOOF')
    if (!isBike) return
    this.peripherals.set(p.id, p)
    this.scanResults.set(p.id, { id: p.id, name: name || 'VanMoof', rssi: p.rssi ?? 0 })
  }

  async scan(seconds = 6): Promise<FoundBike[]> {
    const n = await this.waitPowered()
    this.scanResults.clear()
    this.found = []
    this.setPhase('scanning')
    try { await n.startScanningAsync([], true) } catch {}
    await sleep(seconds * 1000)
    try { await n.stopScanningAsync() } catch {}
    this.found = [...this.scanResults.values()].sort((a, b) => b.rssi - a.rssi)
    this.setPhase('idle')
    return this.found
  }

  async connect(id: string, keys: BikeKeys): Promise<void> {
    await this.waitPowered()
    const uk = fromHex(keys.userKey)
    if (!BikeKeysKit.hasUserKey(keys) || !uk) throw BLEError.badKeys()
    this.keys = keys
    const p = this.peripherals.get(id)
    if (!p) throw BLEError.notFound()
    this.peripheral = p
    p.removeAllListeners('disconnect')
    p.once('disconnect', () => { if (this.peripheral === p) { this.chars.clear(); this.setPhase('idle') } })
    for (let attempt = 0; ; attempt++) {
      try {
        this.setPhase('connecting')
        await withTimeout(15, 'connecting', p.connectAsync())
        this.setPhase('discovering')
        await withTimeout(25, 'finding features', this.discover(p))
        this.setPhase('authenticating')
        await this.authenticate(uk, keys.userKeyID)
        break
      } catch (e) {
        const stale = /handle is invalid|invalid handle/i.test(errorText(e))
        if (!stale && !p.reused) throw e
        this.drop(p)
        if (attempt >= 1) throw !stale ? e : new BLEError(`The bike refused a Bluetooth feature handle twice. What it offered: ${this.gatt || 'nothing'}`)
        await sleep(1500)
      }
    }
    this.setPhase('ready')
  }

  private async discover(p: any): Promise<void> {
    const services: any[] = await p.discoverServicesAsync([])
    const vendor = services.filter((s) => short(String(s.uuid)).startsWith('6acc'))
    if (!vendor.some((s) => short(String(s.uuid)) === short(BLE.service))) throw BLEError.missingChar('vendor service')
    this.chars.clear()
    const seen: string[] = []
    for (const s of vendor) {
      const chs: any[] = await s.discoverCharacteristicsAsync([])
      const id = short(String(s.uuid)).slice(4, 8)
      const props = (c: any): string => (c.properties ?? []).map((x: string) => ({ read: 'r', write: 'w', writeWithoutResponse: 'W', notify: 'n', indicate: 'i' } as Record<string, string>)[x] ?? '').join('')
      seen.push(`${id}: ${chs.map((c) => `${short(String(c.uuid)).slice(4, 8)}(${props(c)})`).join(' ')}`)
      for (const ch of chs) {
        const u = short(String(ch.uuid))
        const full = u.length === 4 ? `6acc${u}e6314069944db8ca7598ad50` : u
        if (!this.chars.has(full)) this.chars.set(full, ch)
      }
    }
    this.gatt = seen.join(' · ')
  }

  async ensureAwake(id: string, keys: BikeKeys, tries = 7): Promise<void> {
    for (let i = 0; ; i++) {
      try {
        this.char(BLE.fwMetadata); this.char(BLE.fwBlock)
        if ((await this.readDecrypted(BLE.fwVersion)).length) return
      } catch {}
      if (i >= tries) throw new BLEError('The bike is asleep: press the power button on the handlebar to wake it')
      await sleep(3000)
      if (i === 3) this.drop(this.peripheral)
      this.disconnect()
      await sleep(500)
      await this.connect(id, keys)
    }
  }

  async connectNearest(keys: BikeKeys): Promise<void> {
    const bikes = await this.scan(5)
    if (!bikes.length) throw BLEError.notFound()
    await this.connect(bikes[0].id, keys)
  }

  private drop(p: any): void { try { p?.drop ? p.drop() : p?.disconnect() } catch {} }

  disconnect(): void {
    const p = this.peripheral
    if (p) { try { p.disconnect() } catch {} }
    this.peripheral = null; this.chars.clear(); this.setPhase('idle')
  }

  get isReady(): boolean { return this.phase === 'ready' || this.phase === 'working' }

  private char(uuid: string): any {
    const c = this.chars.get(short(uuid))
    if (!c) throw BLEError.missingChar(uuid, this.gatt)
    return c
  }

  private async readRaw(uuid: string): Promise<Buffer> {
    const c = this.char(uuid)
    try {
      const d = await withTimeout(8, 'reading', c.readAsync() as Promise<Buffer>)
      return Buffer.from(d ?? [])
    } catch (e) { throw this.featureError('reading', uuid, e) }
  }

  private async writeRaw(uuid: string, data: Uint8Array): Promise<void> {
    const c = this.char(uuid)
    try {
      await withTimeout(8, 'writing', c.writeAsync(Buffer.from(data), false) as Promise<void>)
    } catch (e) { throw this.featureError('writing', uuid, e) }
  }

  private featureError(what: string, uuid: string, e: unknown): BLEError {
    const msg = errorText(e).replace(/\.$/, '')
    if (/\(\w+ [^)]*0x[0-9a-f]{4}\)/.test(msg)) return e instanceof BLEError ? e : new BLEError(msg)
    const id = short(uuid).slice(4, 8)
    const names: Record<string, string> = { '5501': 'sign-in challenge', '5502': 'sign-in', '5511': 'firmware upload info', '5512': 'firmware upload', '5552': 'frame number', '554a': 'firmware version', '5535': 'region', '5537': 'shift points', '5534': 'power level', '5571': 'sound', '55c1': 'log mode', '55c2': 'log size', '55c3': 'log block' }
    const err = new BLEError(`${msg} (${what} ${names[id] ?? 'feature'} 0x${id}). What the bike offered: ${this.gatt || 'nothing'}`)
    return err
  }

  private async nonce(): Promise<Buffer> { return (await this.readRaw(BLE.challenge)).subarray(0, 2) }

  private async authenticate(userKey: Buffer, id: number): Promise<void> {
    const n = await this.nonce()
    const v = BLE.keyIndexValue(n, userKey, id)
    if (!v) throw BLEError.badKeys()
    await this.writeRaw(BLE.keyIndex, v)
  }

  private async readDecrypted(uuid: string): Promise<Buffer> {
    const uk = this.keys ? fromHex(this.keys.userKey) : null
    if (!uk) throw BLEError.badKeys()
    const d = BLE.decryptRead(await this.readRaw(uuid), uk)
    if (!d) throw BLEError.auth()
    return d
  }

  private async writeEncrypted(uuid: string, payload: number[] | Uint8Array): Promise<void> {
    const uk = this.keys ? fromHex(this.keys.userKey) : null
    if (!uk) throw BLEError.badKeys()
    const n = await this.nonce()
    const blob = BLE.encryptWrite(n, Uint8Array.from(payload), uk)
    if (!blob) throw BLEError.auth()
    await this.writeRaw(uuid, blob)
  }

  async readInfo(): Promise<{ fw: string; region: number; power: number; frame: string; motor: string; failed: string[] }> {
    const failed: string[] = []
    const opt = async <T,>(f: () => Promise<T>, fb: T): Promise<T> => {
      try { return await f() } catch (e) { failed.push(errorText(e)); return fb }
    }
    const frame = await opt(async () => (await this.readRaw(BLE.frameNumber)).toString('utf8').replace(/^[\0 ]+|[\0 ]+$/g, ''), '')
    const fw = await opt(async () => {
      const fwRaw = await this.readDecrypted(BLE.fwVersion)
      const z = fwRaw.indexOf(0)
      return (z < 0 ? fwRaw : fwRaw.subarray(0, z)).toString('utf8')
    }, '')
    const motor = await opt(async () => {
      const raw = await this.readDecrypted(BLE.motorVersion)
      const z = raw.indexOf(0)
      return (z < 0 ? raw : raw.subarray(0, z)).toString('utf8').trim()
    }, '')
    const r = await opt(async () => (await this.readDecrypted(BLE.region))[0] ?? 0, 0)
    const power = await opt(async () => (await this.readDecrypted(BLE.powerLevel))[0] ?? 0, 0)
    return { fw, region: r === 255 ? 3 : r, power, frame, motor, failed }
  }

  async setRegion(region: number): Promise<void> { await this.writeEncrypted(BLE.region, [region & 0xff]) }
  async readRegion(): Promise<number> { return (await this.readDecrypted(BLE.region))[0] ?? 0 }
  async readShift(): Promise<number[]> { return [...(await this.readDecrypted(BLE.shiftPoints)).subarray(0, 6)] }
  async setShift(v: number[]): Promise<void> { await this.writeEncrypted(BLE.shiftPoints, v.map((x) => x & 0xff)) }

  async riding(set?: { region?: number; shift?: number[]; power?: number[] }): Promise<{ region: number; shift: number[]; power: number[] }> {
    if (set?.power) {
      await this.writeEncrypted(BLE.powerLevel, set.power.map((x) => x & 0xff))
      await sleep(500)
    }
    if (set?.region != null) {
      await this.setRegion(set.region)
      await sleep(800)
    }
    if (set?.shift) {
      await this.setShift(set.shift)
      await sleep(500)
    }
    const power = [...(await this.readDecrypted(BLE.powerLevel)).subarray(0, 2)]
    return { region: await this.readRegion(), shift: await this.readShift(), power }
  }
  async setPower(level: number): Promise<void> { await this.writeEncrypted(BLE.powerLevel, [level & 0xff, 1]) }
  async beep(): Promise<void> { await this.writeEncrypted(BLE.playSound, [0x03, 1]) }

  async flashMainware(pack: Uint8Array, progress: (p: number) => void): Promise<void> {
    const mk = this.keys ? fromHex(this.keys.mkey) : null
    if (!mk) throw BLEError.badKeys()
    const blob = BLE.oadBlob(pack, mk)
    if (!blob) throw BLEError.refused('Couldn\'t prepare the firmware')
    this.char(BLE.fwMetadata); this.char(BLE.fwBlock)
    this.setPhase('working')
    try {
      try { await this.beep() } catch {}
      await this.writeEncrypted(BLE.fwMetadata, BLE.oadMetadata(pack))
      let off = 0
      while (off < blob.length) {
        const end = Math.min(off + BLE.chunk, blob.length)
        await this.writeRaw(BLE.fwBlock, blob.subarray(off, end))
        off = end
        progress(off / blob.length)
      }
    } finally { if (this.phase === 'working') this.setPhase('ready') }
  }

  async flashPlaintext(pack: Uint8Array, progress: (p: number) => void): Promise<void> {
    if (!this.keys || !fromHex(this.keys.userKey)) throw BLEError.badKeys()
    this.char(BLE.fwMetadata); this.char(BLE.fwBlock)
    this.setPhase('working')
    try {
      try { await this.beep() } catch {}
      await this.writeEncrypted(BLE.fwMetadata, BLE.oadMetadata(pack))
      let off = 0
      while (off < pack.length) {
        const end = Math.min(off + BLE.slowChunk, pack.length)
        await this.writeRaw(BLE.fwBlock, pack.subarray(off, end))
        off = end
        progress(off / pack.length)
      }
    } finally { if (this.phase === 'working') this.setPhase('ready') }
  }

  async readLog(progress: (p: number) => void): Promise<{ text: string; mode: number; size: number }> {
    this.setPhase('working')
    try {
      const mode = (await this.readDecrypted(BLE.logMode))[0] ?? 0
      const sz = (await this.readDecrypted(BLE.logSize)).subarray(0, 4)
      let size = 0
      for (const b of sz) size = size * 256 + b
      if (size <= 0) return { text: '', mode, size: 0 }
      const parts: Buffer[] = []
      let offset = 0
      while (offset < size) {
        const req = Buffer.alloc(5); req.writeUInt32BE(offset >>> 0, 0); req[4] = 255
        await this.writeEncrypted(BLE.logBlock, req)
        const chunk = await this.readDecrypted(BLE.logBlock)
        if (!chunk.length) break
        parts.push(chunk)
        offset += Math.floor(chunk.length / 16)
        progress(offset / size)
      }
      return { text: parts.map((p) => p.toString('utf8')).join('').replaceAll('\0', ''), mode, size }
    } finally { if (this.phase === 'working') this.setPhase('ready') }
  }
}
