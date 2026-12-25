import fs from 'node:fs'
import path from 'node:path'
import { ascii, equalBytes, fromHex, put16, roundHalfAway, sha256, u16 } from './bytes.ts'
import {
  type BuildConfig, type CurvePoint, type FirmwareKind, type MotorConfig, type Region, clone, curve, deepEqual, defaultMotor,
  STOCK_KICK, fileName, isStockKick, newConfig, validate,
} from './build-config.ts'
import { featuresPath, stockImage } from './paths.ts'
import { Ware } from './ware.ts'

interface Site { addr: number; stock: string; on: string }
interface Module { addr: number; bytes: string; appended: boolean }
interface Feature { sites: Site[]; module?: Module | null }
interface CurveTable { addr: number; regions: string[]; levels: number; points: number; offPct: number; size: number }
interface MainManifest {
  stockSha256: string; stockEnd: number; order: string[]; features: Record<string, Feature>
  lightParams: Record<string, number>; lowBattery: number; curveTable: CurveTable; tables: Record<string, number[]>; jp: number
}
interface MotorSite { word: number; stock: number; on: number }
interface MotorManifest { stockSha256: string; fwBlock: string; fwBlockAddr: number; fwSites: MotorSite[]; params: Record<string, number> }
interface FeatureManifest { base: number; mainware: MainManifest; motorware: MotorManifest }

export class BuildError extends Error {
  constructor(kind: 'resource' | 'integrity' | 'invalid', s: string | string[]) {
    super(kind === 'resource' ? `Missing file: ${s}` : Array.isArray(s) ? s.join('\n') : s)
  }
}

export class BuiltFirmware {
  mainware: Buffer | null = null
  motorware: Buffer | null = null
  bluetooth: Buffer | null = null
  motorHasMarker = false
  get stamp(): string | null { return this.mainware ? Ware.stamp(this.mainware) : null }
  part(k: FirmwareKind): Buffer | null { return k === 'Mainware' ? this.mainware : k === 'Motorware' ? this.motorware : this.bluetooth }
  pack(k: FirmwareKind): Buffer | null {
    const d = this.part(k)
    return d ? Ware.pack([{ name: fileName(k), data: d }]) : null
  }
}

export type FeatureState = 'on' | 'off' | 'custom'

export const featureNames: Record<string, string> = {
  offroad: 'OFFROAD region and level 5', threeSpeed: 'Gears (skip 1st)', lights: 'Brightness by speed',
  shifterFix: 'Fix stuck gear', fieldWeakening: 'Field weakening', curves: 'Speed curves',
}

const hex = (s: string): Buffer => fromHex(s)!
const sub = (d: Uint8Array, a: number, b: number): Buffer => Buffer.from(d.subarray(a, b))

export const MotorImage = {
  wordMap(d: Uint8Array): Map<number, number> | null {
    let o = 0x28
    if (!(d.length > o + 22) || u16(d, o) !== 0x08aa) return null
    o += 2 + 16 + 4
    const map = new Map<number, number>()
    while (o + 2 <= d.length) {
      const n = u16(d, o)
      if (n === 0) return map
      if (o + 6 + 2 * n > d.length) return null
      const addr = u16(d, o + 2) * 0x10000 + u16(d, o + 4)
      o += 6
      for (let i = 0; i < n; i++) map.set(addr + i, o + 2 * i)
      o += 2 * n
    }
    return null
  },
}

export class FirmwareBuilder {
  readonly manifest: FeatureManifest
  readonly stockMain: Buffer
  readonly stockMotor: Buffer
  private readonly stockMotorWords: Map<number, number>
  private stockCfg: BuildConfig | null = null

  constructor(features = featuresPath) {
    if (!fs.existsSync(features)) throw new BuildError('resource', features)
    this.manifest = JSON.parse(fs.readFileSync(features, 'utf8'))
    this.stockMain = stockImage('mainware')
    this.stockMotor = stockImage('motorware')
    const words = MotorImage.wordMap(this.stockMotor)
    if (sha256(this.stockMain) !== this.manifest.mainware.stockSha256 || sha256(this.stockMotor) !== this.manifest.motorware.stockSha256 || !words) {
      throw new BuildError('integrity', 'The stock images or features.json do not match each other')
    }
    this.stockMotorWords = words
  }

  private get M(): MainManifest { return this.manifest.mainware }
  private off(addr: number): number { return addr - this.manifest.base }

  stockConfig(): BuildConfig {
    if (this.stockCfg) return clone(this.stockCfg)
    const c = newConfig()
    for (const [r, addrs] of Object.entries(this.M.tables)) {
      const a = this.off(addrs[0])
      c.tables[r] = [0, 1, 2, 3, 4, 5].map((i) => ({ pct: u16(this.stockMain, a + 4 * i), capKmh: u16(this.stockMain, a + 4 * i + 2) / 10 }))
    }
    for (const r of this.M.curveTable.regions) c.curves[r] = Array(this.M.curveTable.levels).fill(null)
    c.jpCapsKmh = [0, 1, 2, 3, 4, 5].map((i) => u16(this.stockMain, this.off(this.M.jp) + 8 * i + 6) / 10)
    this.stockCfg = c
    return clone(c)
  }

  cleanPatchConfig(): BuildConfig {
    const c = this.stockConfig()
    c.fieldWeakening = true
    c.motor.fieldWeakening = true
    for (const r of ['EU', 'US']) c.tables[r] = c.tables[r].map((s, i) => (i === 0 ? s : { pct: s.pct, capKmh: 45 }))
    c.jpCapsKmh = c.jpCapsKmh.map((v, i) => (i === 0 ? v : 45))
    c.motor.clampKmh = 45
    return c
  }

  problems(d: Uint8Array, kind: FirmwareKind): string[] {
    if (kind === 'Mainware') {
      if (Ware.type(d) !== Ware.mainType) return ['not a mainware file']
      const p: string[] = []
      if (!equalBytes(d.subarray(4, 8), this.stockMain.subarray(4, 8))) p.push('wrong version (needs 1.9.3)')
      if (!Ware.crcValid(d)) p.push('file is damaged')
      if (d.length > 0x40000) p.push('too large')
      return p
    }
    if (kind === 'Motorware') {
      if (Ware.type(d) !== Ware.motorType) return ['not a motorware file']
      const p: string[] = []
      const w = MotorImage.wordMap(d)
      if (!Ware.crcValid(d) || w === null) p.push('file is damaged')
      else if (!w.has(FirmwareBuilder.motorVersionWord) || u16(d, w.get(FirmwareBuilder.motorVersionWord)!) !== d[5]) p.push('not based on S.0.00.22')
      if (d.length > 0x20000) p.push('too large')
      return p
    }
    return d.length >= 8 && equalBytes(d.subarray(0, 8), ascii('OAD NVM1')) ? [] : ['not a Bluetooth firmware file']
  }

  isOn(f: string, c: BuildConfig): boolean {
    switch (f) {
      case 'offroad': return c.offroad
      case 'threeSpeed': return c.threeSpeed
      case 'lights': return c.speedLights
      case 'shifterFix': return c.shifterFix
      case 'fieldWeakening': return c.fieldWeakening
      case 'curves': return c.speedCurves
      default: return false
    }
  }

  setFeature(f: string, v: boolean, c: BuildConfig): void {
    switch (f) {
      case 'offroad': c.offroad = v; break
      case 'threeSpeed': c.threeSpeed = v; break
      case 'lights': c.speedLights = v; break
      case 'shifterFix': c.shifterFix = v; break
      case 'fieldWeakening': c.fieldWeakening = v; break
      case 'curves': c.speedCurves = v; break
    }
  }

  private writeSites(d: Buffer, sites: Site[]): void {
    for (const s of sites) hex(s.on).copy(d, this.off(s.addr))
  }

  private writeLights(d: Buffer, c: BuildConfig): void {
    const p = this.M.lightParams, l = c.lights
    d[this.off(p.walkPct)] = l.walkPct & 0xff; d[this.off(p.walkBelow)] = roundHalfAway(l.walkBelowKmh * 5) & 0xff
    d[this.off(p.midPct)] = l.midPct & 0xff; d[this.off(p.midBelow)] = roundHalfAway(l.midBelowKmh * 5) & 0xff
    d[this.off(p.highPct)] = l.highPct & 0xff; d[this.off(this.M.lowBattery)] = l.lowBatteryPct & 0xff
  }

  private writeCurves(d: Buffer, c: BuildConfig): void {
    let o = this.off(this.M.curveTable.addr)
    for (const r of this.M.curveTable.regions) {
      for (let lv = 1; lv <= this.M.curveTable.levels; lv++) {
        const pts = lv < 5 ? curve(c, r as Region, lv) : null
        for (const [s, p] of FirmwareBuilder.storedPoints(pts, this.M.curveTable.points, this.M.curveTable.offPct)) {
          put16(d, o, s & 0xffff); put16(d, o + 2, p & 0xffff); o += 4
        }
      }
    }
  }

  private writeTables(d: Buffer, c: BuildConfig, was: BuildConfig): void {
    for (const [r, addrs] of Object.entries(this.M.tables)) {
      if (deepEqual(c.tables[r], was.tables[r])) continue
      for (const a of addrs) {
        c.tables[r].forEach((s, i) => {
          put16(d, this.off(a) + 4 * i, s.pct & 0xffff)
          put16(d, this.off(a) + 4 * i + 2, roundHalfAway(s.capKmh * 10) & 0xffff)
        })
      }
    }
  }

  private writeJP(d: Buffer, c: BuildConfig): void {
    c.jpCapsKmh.forEach((cap, i) => put16(d, this.off(this.M.jp) + 8 * i + 6, roundHalfAway(cap * 10) & 0xffff))
  }

  buildMain(c: BuildConfig): Buffer {
    const problems = validate(c)
    if (problems.length) throw new BuildError('invalid', problems)
    const enabled = this.M.order.filter((f) => this.isOn(f, c))
    let end = this.M.stockEnd
    for (const f of enabled) {
      const m = this.M.features[f].module
      if (m && m.appended) end = Math.max(end, m.addr + m.bytes.length / 2)
    }
    if (enabled.includes('curves')) end = Math.max(end, this.M.curveTable.addr + this.M.curveTable.size)
    const d = Buffer.concat([this.stockMain, Buffer.alloc(Math.max(0, end - this.M.stockEnd), 0xff)])
    for (const f of enabled) {
      const feat = this.M.features[f]
      this.writeSites(d, feat.sites)
      if (feat.module) hex(feat.module.bytes).copy(d, this.off(feat.module.addr))
    }
    if (c.speedLights) this.writeLights(d, c)
    if (c.speedCurves) this.writeCurves(d, c)
    this.writeTables(d, c, this.stockConfig())
    this.writeJP(d, c)
    return d
  }

  private readLightsInto(d: Uint8Array, c: BuildConfig): void {
    const p = this.M.lightParams
    const byte = (a: number): number => d[this.off(a)]
    c.lights.walkPct = byte(p.walkPct); c.lights.walkBelowKmh = byte(p.walkBelow) / 5
    c.lights.midPct = byte(p.midPct); c.lights.midBelowKmh = byte(p.midBelow) / 5
    c.lights.highPct = byte(p.highPct); c.lights.lowBatteryPct = byte(this.M.lowBattery)
  }

  private readCurvesInto(d: Uint8Array, c: BuildConfig): void {
    let o = this.off(this.M.curveTable.addr)
    for (const r of this.M.curveTable.regions) {
      for (let lv = 0; lv < this.M.curveTable.levels; lv++) {
        const pts: CurvePoint[] = []
        for (let k = 0; k < this.M.curveTable.points; k++) {
          const s = u16(d, o), p = u16(d, o + 2); o += 4
          if (p !== this.M.curveTable.offPct && s <= 999) pts.push({ kmh: s / 10, pct: p })
        }
        if (c.curves[r]) c.curves[r][lv] = pts.length ? pts : null
      }
    }
  }

  private readTablesInto(d: Uint8Array, c: BuildConfig): void {
    for (const [r, addrs] of Object.entries(this.M.tables)) {
      const a = this.off(addrs[0])
      c.tables[r] = [0, 1, 2, 3, 4, 5].map((i) => ({ pct: u16(d, a + 4 * i), capKmh: u16(d, a + 4 * i + 2) / 10 }))
    }
    c.jpCapsKmh = [0, 1, 2, 3, 4, 5].map((i) => u16(d, this.off(this.M.jp) + 8 * i + 6) / 10)
  }

  private siteState(d: Uint8Array, s: Site): FeatureState {
    const o = this.off(s.addr), n = s.on.length / 2
    if (o + n > d.length) return 'custom'
    const cur = d.subarray(o, o + n)
    return equalBytes(cur, hex(s.on)) ? 'on' : equalBytes(cur, hex(s.stock)) ? 'off' : 'custom'
  }

  readMain(d: Uint8Array): BuildConfig | null {
    if (this.problems(d, 'Mainware').length || d.length < this.stockMain.length) return null
    const c = this.stockConfig()
    for (const f of this.M.order) {
      const states = this.M.features[f].sites.map((s) => this.siteState(d, s))
      if (states.includes('custom') || new Set(states).size !== 1) return null
      this.setFeature(f, states[0] === 'on', c)
    }
    if (c.speedLights) this.readLightsInto(d, c)
    if (c.speedCurves) {
      if (d.length < this.off(this.M.curveTable.addr) + this.M.curveTable.size) return null
      this.readCurvesInto(d, c)
    }
    this.readTablesInto(d, c)
    let again: Buffer
    try { again = this.buildMain(c) } catch { return null }
    if (again.length !== d.length || !equalBytes(again.subarray(0x28), d.subarray(0x28))) return null
    return c
  }

  private setWords(d: Buffer, w: Map<number, number>, m: MotorConfig): void {
    const set = (a: number, v: number): void => put16(d, w.get(a)!, v & 0xffff)
    set(0x3ee6c8, m.clampKmh * 256)
    set(0x3f231d, 0x5200 | m.startPulses); set(0x3f2323, 0x5200 | m.startPulsesFull)
    for (const a of FirmwareBuilder.pedalWindowWords) set(a, 0x0200 | (m.pedalWindowMs & 0xff))
    const k = roundHalfAway((m.kickPct / 100) * 16_777_216)
    set(0x3eed2c, k & 0xffff); set(0x3eed2d, 0x9b00 | (k >> 16))
    set(0x3f2351, 0x8f00 | (m.kickTimeoutMs >> 16)); set(0x3f2352, m.kickTimeoutMs & 0xffff)
  }

  static pedalWindowWords = [0x3f27ef, 0x3f28fc, 0x3f2925]

  static motorVersionWord = 0x3f50a8

  buildMotor(m: MotorConfig, fieldWeakening: boolean, version = 0x16): Buffer {
    let d = Buffer.from(this.stockMotor)
    this.setWords(d, this.stockMotorWords, { ...m, kickPct: STOCK_KICK.pct, kickTimeoutMs: STOCK_KICK.timeoutMs })
    d[5] = version & 0xff
    put16(d, this.stockMotorWords.get(FirmwareBuilder.motorVersionWord)!, version & 0xff)
    if (fieldWeakening) {
      const w = this.stockMotorWords
      for (const s of this.manifest.motorware.fwSites) put16(d, w.get(s.word)!, s.on & 0xffff)
      const blk = hex(this.manifest.motorware.fwBlock)
      put16(blk, 6 + 2 * (0x3f5414 - this.manifest.motorware.fwBlockAddr), ((m.clampKmh + 1) * 512) & 0xffff)
      const at = FirmwareBuilder.bootTableEnd(this.stockMotor)!
      d = Buffer.concat([d.subarray(0, at), blk, d.subarray(at)])
    }
    Ware.finalize(d)
    return d
  }

  private motorWords(d: Uint8Array): { m: MotorConfig; ok: boolean } | null {
    const w = MotorImage.wordMap(d)
    if (!w) return null
    const word = (a: number): number | null => (w.has(a) ? u16(d, w.get(a)!) : null)
    const clamp = word(0x3ee6c8), p1 = word(0x3f231d), p2 = word(0x3f2323), klo = word(0x3eed2c)
    const khi = word(0x3eed2d), thi = word(0x3f2351), tlo = word(0x3f2352)
    const win = FirmwareBuilder.pedalWindowWords.map(word)
    if (win.some((x) => x === null || x >> 8 !== 0x02 || x !== win[0])) return null
    if (clamp === null || p1 === null || p2 === null || klo === null || khi === null || thi === null || tlo === null) return null
    const m = defaultMotor()
    m.clampKmh = clamp >> 8; m.startPulses = p1 & 0xff; m.startPulsesFull = p2 & 0xff
    m.pedalWindowMs = win[0]! & 0xff
    m.kickPct = roundHalfAway((((khi & 0xff) * 0x10000 + klo) / 16_777_216) * 100)
    m.kickTimeoutMs = (thi & 0x3f) * 0x10000 + tlo
    const ok = m.startPulses >= 1 && m.startPulses <= 8 && m.startPulsesFull >= 1 && m.startPulsesFull <= 8 && m.clampKmh >= 25 && m.clampKmh <= 50
    return { m, ok }
  }

  readMotor(d: Uint8Array): { motor: MotorConfig; fieldWeakening: boolean } | null {
    if (this.problems(d, 'Motorware').length) return null
    const r = this.motorWords(d)
    if (!r || !r.ok) return null
    const fw = this.motorHasFieldWeakening(d)
    r.m.fieldWeakening = fw
    return equalBytes(this.buildMotor(r.m, fw, d[5]), d) ? { motor: r.m, fieldWeakening: fw } : null
  }

  motorKick(d: Uint8Array): { kickPct: number; kickTimeoutMs: number; stock: boolean } | null {
    if (this.problems(d, 'Motorware').length) return null
    const r = this.motorWords(d)
    if (!r) return null
    return { kickPct: r.m.kickPct, kickTimeoutMs: r.m.kickTimeoutMs, stock: isStockKick(r.m) }
  }

  motorHasFieldWeakening(d: Uint8Array): boolean {
    const w = MotorImage.wordMap(d)
    if (!w) return false
    return this.manifest.motorware.fwSites.every((s) => w.has(s.word) && u16(d, w.get(s.word)!) === s.on)
  }

  static bootTableEnd(d: Uint8Array): number | null {
    let o = 0x28
    if (u16(d, o) !== 0x08aa) return null
    o += 2 + 16 + 4
    while (o + 2 <= d.length) {
      const n = u16(d, o)
      if (n === 0) return o
      o += 6 + 2 * n
    }
    return null
  }

  build(c: BuildConfig, parts: FirmwareKind[], date = new Date(), motorVersion = 0x16): BuiltFirmware {
    const problems = validate(c)
    if (problems.length) throw new BuildError('invalid', problems)
    const out = new BuiltFirmware()
    if (parts.includes('Mainware')) {
      const d = this.buildMain(c)
      Ware.setStamp(d, date)
      Ware.finalize(d)
      out.mainware = d
    }
    if (parts.includes('Motorware')) {
      out.motorware = this.buildMotor(c.motor, c.motor.fieldWeakening, motorVersion)
      out.motorHasMarker = c.motor.fieldWeakening
    }
    return out
  }

  static storedPoints(pts: CurvePoint[] | null, n: number, offPct: number): [number, number][] {
    if (!pts || pts.length === 0) return Array.from({ length: n }, () => [0, offPct] as [number, number])
    const s: [number, number][] = pts.map((p) => [roundHalfAway(p.kmh * 10), p.pct])
    const pad = n - s.length
    for (let i = 0; i < pad; i++) s.push([0x10000 - pad + i, s[s.length - 1][1]])
    return s
  }
}
