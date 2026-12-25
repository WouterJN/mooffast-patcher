import { type BuildConfig, type CurvePoint, type LightConfig, STOCK_KICK, defaultLights, defaultMotor, fileName } from './core/build-config.ts'
import { equalBytes } from './core/bytes.ts'
import { FirmwareBuilder, MotorImage } from './core/firmware-builder.ts'
import fs from 'node:fs'
import path from 'node:path'
import { baselinePack, repoRoot, stockImage } from './core/paths.ts'
import { Ware } from './core/ware.ts'

export const PATCH_VERSION = '1.0'
export const PATCH_DATE = new Date(2026, 11, 20, 12, 0, 1)
const MOTOR_VERSION_BYTE = 80
export const MOTOR_VERSION = `S.0.00.${MOTOR_VERSION_BYTE}`
export const motorNumber = (v: string | null | undefined): number | null => {
  const m = v?.match(/^[SX]\.0\.00\.(\d+)$/)
  return m ? +m[1] : null
}
export const sameMotor = (a: string | null | undefined, b: string | null | undefined): boolean => {
  const n = motorNumber(a)
  return n !== null && n === motorNumber(b)
}
export const isMooffastMotor = (v: string | null | undefined): boolean => {
  const n = motorNumber(v)
  return n !== null && n >= 80 && n <= 234
}
export const motorVersionByte = (p: Pedal): number => {
  if (p.startPulses === STOCK_PEDAL.startPulses && p.startPulsesFull === STOCK_PEDAL.startPulsesFull && p.pedalWindowMs === STOCK_PEDAL.pedalWindowMs) return MOTOR_VERSION_BYTE
  const w = PEDAL_WINDOWS.indexOf(p.pedalWindowMs as (typeof PEDAL_WINDOWS)[number])
  if (w < 0 || p.startPulses < PEDAL_RANGE.start[0] || p.startPulses > PEDAL_RANGE.start[1] || p.startPulsesFull < PEDAL_RANGE.full[0] || p.startPulsesFull > PEDAL_RANGE.full[1]) throw new Error('pedal settings out of range')
  const fulls = PEDAL_RANGE.full[1] - PEDAL_RANGE.full[0] + 1
  return 145 + ((p.startPulses - PEDAL_RANGE.start[0]) * fulls + (p.startPulsesFull - PEDAL_RANGE.full[0])) * PEDAL_WINDOWS.length + w
}
export const STOCK_MOTOR_VERSION = 'S.0.00.22'
export const isStockMotor = (v: string | null | undefined): boolean => {
  const n = motorNumber(v)
  return n !== null && n <= 22
}
export const STOCK_STAMP = '07:21:48 Jun  7 2023'
export const MOTOR_CLAMP_KMH = 50
export const FW_CUTOFF_KMH = 46
const FW_CUTOFF_WORD = 0x3f5414

const FIELD_CURRENT = { addr: 0x0804fe5a, amps15: '4ff29600', amps12: '4ff27800', off: '4ff20000' }

export const LEVELS = [
  { level: 1, pct: 40, capKmh: 26 },
  { level: 2, pct: 50, capKmh: 50 },
  { level: 3, pct: 65, capKmh: 50 },
  { level: 4, pct: 100, capKmh: 50 },
]

export const LAUNCH = { pct: 90, holdKmh: 10, endKmh: 20 }
export function launchCurve(levelPct: number): CurvePoint[] {
  const pts: CurvePoint[] = [{ kmh: 0, pct: LAUNCH.pct }, { kmh: LAUNCH.holdKmh, pct: LAUNCH.pct }]
  for (const t of [1 / 3, 2 / 3, 1]) {
    const kmh = Math.round((LAUNCH.holdKmh + t * (LAUNCH.endKmh - LAUNCH.holdKmh)) * 10) / 10
    const pct = Math.round(levelPct + (LAUNCH.pct - levelPct) * (1 + Math.cos(Math.PI * t)) / 2)
    pts.push({ kmh, pct })
  }
  return pts
}

export type Gear = 1 | 2 | 3 | 4
export const STOCK_PEDAL = { startPulses: 4, startPulsesFull: 2, pedalWindowMs: 100 } as const
export type Pedal = { startPulses: number; startPulsesFull: number; pedalWindowMs: number }
export const PEDAL_RANGE = { start: [2, 6], full: [1, 3] } as const
export const PEDAL_WINDOWS = [250, 188, 150, 125, 100, 83] as const
export const LEVEL1_CAP = 26
export const LIGHT_RIDING_MAX_KMH = 30
export const LIGHT_RIDING_MIN_PCT = 35
export const TOP_CAP = 50
export const STOCK_CAP = { EU: 27.5, US: 32 } as const

export interface MooffastConfig {
  regions: Record<'EU' | 'US', { pct: number[]; curves: (CurvePoint[] | null)[] }>
  motor: Pedal
  lights: { on: boolean } & LightConfig
  gears: { off: Gear[] }
  restrict: boolean
  drive: Drive
  shortcuts: Shortcuts
}

export const DRIVES = ['off', 'walk', 'throttle'] as const
export type Drive = (typeof DRIVES)[number]
export const PRESS_ACTIONS = ['off', 'bell', 'flash'] as const
export type PressAction = (typeof PRESS_ACTIONS)[number]
export const LIMIT_BUTTONS = ['off', 'boost', 'horn', 'sequence'] as const
export type LimitButton = (typeof LIMIT_BUTTONS)[number]
export type Press = 'boost' | 'horn'
export const PRESSES: readonly Press[] = ['horn', 'boost']
export const SEQUENCE_LENGTH = [4, 8] as const
export interface Shortcuts { boostDouble: PressAction; hornDouble: PressAction; boostTriple: PressAction; hornTriple: PressAction; limit: LimitButton; limitOn: Press; sequence: Press[]; swap: boolean }

export function defaultConfig(): MooffastConfig {
  return {
    regions: {
      EU: { pct: LEVELS.map((l) => l.pct), curves: [null, null, null, null] },
      US: { pct: LEVELS.map((l) => l.pct), curves: [null, null, null, null] },
    },
    motor: { ...STOCK_PEDAL },
    lights: { on: true, ...defaultLights() },
    gears: { off: [] },
    restrict: false,
    drive: 'off',
    shortcuts: { boostDouble: 'off', hornDouble: 'off', boostTriple: 'off', hornTriple: 'off', limit: 'off', limitOn: 'horn', sequence: ['boost', 'boost', 'horn', 'horn', 'horn'], swap: false },
  }
}

export const REMOVABLE_GEARS: Gear[] = [1, 2, 3, 4]

const num = (v: unknown, lo: number, hi: number, fb: number, step = 1): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fb
  return Math.min(hi, Math.max(lo, Math.round(n / step) * step))
}

function pick<T extends string>(all: readonly T[], v: unknown, what: string): T {
  if (v === undefined || v === null) return all[0]
  if (!all.includes(v as T)) throw new Error(`Unknown setting for ${what}`)
  return v as T
}

function cleanSequence(v: unknown, fb: Press[]): Press[] {
  if (v === undefined || v === null) return fb
  const [min, max] = SEQUENCE_LENGTH
  if (!Array.isArray(v) || v.length < min || v.length > max || !v.every((p) => p === 'boost' || p === 'horn')) {
    throw new Error(`The speed limit sequence needs ${min} to ${max} presses of boost or horn`)
  }
  return [...v]
}

export function cleanConfig(j: any): MooffastConfig {
  const d = defaultConfig()
  const c = d
  for (const r of ['EU', 'US'] as const) {
    const src = j?.regions?.[r]
    c.regions[r].pct = [0, 1, 2, 3].map((i) => num(src?.pct?.[i], 0, 100, d.regions[r].pct[i]))
    if (src && Array.isArray(src.curves)) {
      c.regions[r].curves = [0, 1, 2, 3].map((i) => {
        const pts = src.curves[i]
        if (!Array.isArray(pts) || pts.length === 0) return null
        const out = pts.slice(0, 5).map((p: any) => ({ kmh: num(p?.kmh, 0, 50, 0, 0.1), pct: num(p?.pct, 0, 100, 0) }))
        out[0].kmh = 0
        for (let k = 1; k < out.length; k++) {
          if (out[k].kmh <= out[k - 1].kmh) throw new Error(`${r} level ${i + 1}: each curve point needs a higher speed than the one before`)
        }
        return out
      })
    }
  }
  c.motor.startPulses = num(j?.motor?.startPulses, PEDAL_RANGE.start[0], PEDAL_RANGE.start[1], STOCK_PEDAL.startPulses)
  c.motor.startPulsesFull = num(j?.motor?.startPulsesFull, PEDAL_RANGE.full[0], PEDAL_RANGE.full[1], STOCK_PEDAL.startPulsesFull)
  const win = typeof j?.motor?.pedalWindowMs === 'number' ? j.motor.pedalWindowMs : STOCK_PEDAL.pedalWindowMs
  c.motor.pedalWindowMs = PEDAL_WINDOWS.reduce((a, b) => (Math.abs(b - win) < Math.abs(a - win) ? b : a))
  const l = j?.lights ?? {}
  c.lights = {
    on: typeof l.on === 'boolean' ? l.on : true,
    walkPct: num(l.walkPct, 0, 100, d.lights.walkPct), walkBelowKmh: num(l.walkBelowKmh, 0.2, LIGHT_RIDING_MAX_KMH - 0.2, d.lights.walkBelowKmh, 0.2),
    midPct: num(l.midPct, LIGHT_RIDING_MIN_PCT, 100, d.lights.midPct), midBelowKmh: num(l.midBelowKmh, 0.4, LIGHT_RIDING_MAX_KMH, d.lights.midBelowKmh, 0.2),
    highPct: num(l.highPct, 0, 100, d.lights.highPct), lowBatteryPct: num(l.lowBatteryPct, 0, 100, d.lights.lowBatteryPct),
  }
  if (c.lights.walkBelowKmh >= c.lights.midBelowKmh) throw new Error('Lights: the walking band must end before the riding band')
  const off = Array.isArray(j?.gears?.off) ? j.gears.off : []
  c.gears.off = REMOVABLE_GEARS.filter((g) => off.includes(g))
  if (c.gears.off.length === 4) throw new Error('Keep at least one gear')
  c.restrict = j?.restrict === true
  c.drive = pick(DRIVES, j?.drive, 'walk assist or thumb throttle')
  const s = j?.shortcuts
  c.shortcuts = {
    boostDouble: pick(PRESS_ACTIONS, s?.boostDouble, 'double press boost'),
    hornDouble: pick(PRESS_ACTIONS, s?.hornDouble, 'double press horn'),
    boostTriple: pick(PRESS_ACTIONS, s?.boostTriple, 'triple press boost'),
    hornTriple: pick(PRESS_ACTIONS, s?.hornTriple, 'triple press horn'),
    limit: pick(LIMIT_BUTTONS, s?.limit, 'four presses'),
    limitOn: pick(PRESSES, s?.limitOn, 'turning the speed limit on'),
    sequence: cleanSequence(s?.sequence, d.shortcuts.sequence),
    swap: s?.swap === true,
  }
  return c
}

export function mooffastConfig(b: FirmwareBuilder, m: MooffastConfig = defaultConfig()): BuildConfig {
  const c = b.stockConfig()
  const cap = (r: 'EU' | 'US', level: number): number => m.restrict ? STOCK_CAP[r] : level === 1 ? LEVEL1_CAP : TOP_CAP
  const table = (r: 'EU' | 'US', boostPct: number) => [
    { pct: 0, capKmh: 0 },
    ...m.regions[r].pct.map((pct, i) => ({ pct, capKmh: cap(r, i + 1) })),
    { pct: boostPct, capKmh: cap(r, 5) },
  ]
  c.tables.EU = table('EU', 100)
  c.tables.US = table('US', 101)
  const any = (['EU', 'US'] as const).some((r) => m.regions[r].curves.some((x) => x))
  c.speedCurves = any
  if (any) for (const r of ['EU', 'US'] as const) c.curves[r] = [...m.regions[r].curves, null]
  c.speedLights = m.lights.on
  if (m.lights.on) { const { on: _on, ...l } = m.lights; c.lights = l }
  c.threeSpeed = gearPlan(m.gears.off) !== 'mask' && m.gears.off.includes(1)
  c.fieldWeakening = true
  c.motor.fieldWeakening = true
  c.motor.clampKmh = 50
  c.motor.startPulses = m.motor.startPulses
  c.motor.startPulsesFull = m.motor.startPulsesFull
  c.motor.pedalWindowMs = m.motor.pedalWindowMs
  return c
}

export function gearPlan(off: Gear[]): 'none' | 'tested' | 'mask' {
  if (off.length === 0) return 'none'
  return off.every((g) => g === 1 || g === 4) ? 'tested' : 'mask'
}

const GEARS_MODULE = JSON.parse(fs.readFileSync(path.join(repoRoot, 'firmware', 'gears', 'gears.json'), 'utf8')) as
  { addr: number; bytes: string; symbols: Record<string, number> }

function branch(src: number, dst: number, link: boolean): Buffer {
  const off = dst - (src + 4)
  const s = (off >> 24) & 1, i1 = (off >> 23) & 1, i2 = (off >> 22) & 1
  const j1 = (1 - i1) ^ s, j2 = (1 - i2) ^ s
  const hi = 0xf000 | (s << 10) | ((off >> 12) & 0x3ff)
  const lo = (link ? 0xd000 : 0x9000) | (j1 << 13) | (j2 << 11) | ((off >> 1) & 0x7ff)
  const b = Buffer.alloc(4); b.writeUInt16LE(hi, 0); b.writeUInt16LE(lo, 2); return b
}

const CONSOLE_MODULE = JSON.parse(fs.readFileSync(path.join(repoRoot, 'firmware', 'console', 'console.json'), 'utf8')) as
  { addr: number; bytes: string; symbols: Record<string, number> }

export function applyConsole(d: Buffer): Buffer {
  const M = CONSOLE_MODULE
  const at = (a: number): number => a - 0x08020000
  const end = at(M.addr) + M.bytes.length / 2
  const out = d.length >= end ? Buffer.from(d) : Buffer.concat([d, Buffer.alloc(end - d.length, 0xff)])
  if (out.subarray(at(M.addr), end).some((x) => x !== 0xff)) throw new Error('the console module would overlap the image')
  Buffer.from(M.bytes, 'hex').copy(out, at(M.addr))
  const site = 0x08038a32
  const have = out.subarray(at(site), at(site) + 4).toString('hex')
  if (have !== 'd8f80030') throw new Error(`console site holds ${have}, expected d8f80030`)
  branch(site, M.symbols.mf_unknown_hook, true).copy(out, at(site))
  const load = 0x0803f212
  const was = out.subarray(at(load), at(load) + 4).toString('hex')
  if (was !== 'eef7a5fa') throw new Error(`settings load site holds ${was}, expected eef7a5fa (bl 0x0802d760)`)
  branch(load, M.symbols.mf_settings_hook, true).copy(out, at(load))
  return out
}

export function applyGearMask(d: Buffer, off: Gear[]): Buffer {
  const allowed = ([1, 2, 3, 4] as Gear[]).filter((g) => !off.includes(g))
  const mask = allowed.reduce((m, g) => m | (1 << (g - 1)), 0)
  const L = allowed[0], H = allowed[allowed.length - 1]
  const near2 = allowed.includes(2) ? 2 : allowed.find((g) => g > 2) ?? H
  const M = GEARS_MODULE, sym = M.symbols
  const at = (a: number): number => a - 0x08020000
  const end = at(M.addr) + M.bytes.length / 2
  const out = d.length >= end ? Buffer.from(d) : Buffer.concat([d, Buffer.alloc(end - d.length, 0xff)])
  if (out.subarray(at(M.addr), end).some((x) => x !== 0xff)) throw new Error('the gear module would overlap the image')
  Buffer.from(M.bytes, 'hex').copy(out, at(M.addr))
  out[at(sym.mask)] = mask
  const site = (addr: number, stock: string, b: Buffer): void => {
    const have = out.subarray(at(addr), at(addr) + stock.length / 2).toString('hex')
    if (have !== stock) throw new Error(`gear site ${addr.toString(16)} holds ${have}, expected ${stock}`)
    b.copy(out, at(addr))
  }
  const imm = (v: number, op: number): Buffer => Buffer.from([v, op])
  site(0x08039af0, '3378013b', branch(0x08039af0, sym.auto_decide, false))
  site(0x0803991e, '0138c0b2', branch(0x0803991e, sym.man_down, true))
  site(0x080399c4, '0130c0b2', branch(0x080399c4, sym.man_up, true))
  site(0x0803aa3a, '013b032b', branch(0x0803aa3a, sym.ble_gear, true))
  site(0x080398e4, '012b', imm(L, 0x2b))
  site(0x0803994a, '032b', imm(H - 1, 0x2b))
  site(0x08039960, '012b', imm(L, 0x2b))
  site(0x08039970, '0120', imm(L, 0x20))
  site(0x08039bd0, '0223', imm(near2, 0x23))
  site(0x08039bfa, '0123', imm(L, 0x23))
  return out
}

const SHORTCUTS_MODULE = JSON.parse(fs.readFileSync(path.join(repoRoot, 'firmware', 'shortcuts', 'shortcuts.json'), 'utf8')) as
  { addr: number; bytes: string; symbols: Record<string, number> }

export function applyShortcuts(d: Buffer, m: Pick<MooffastConfig, 'drive' | 'shortcuts' | 'restrict'>): Buffer {
  const at = (a: number): number => a - 0x08020000
  let out: Buffer = Buffer.from(d)
  const site = (addr: number, stock: string, b: Buffer): void => {
    const have = out.subarray(at(addr), at(addr) + stock.length / 2).toString('hex')
    if (have !== stock) throw new Error(`button site ${addr.toString(16)} holds ${have}, expected ${stock}`)
    b.copy(out, at(addr))
  }
  if (m.shortcuts.swap) {
    site(0x0802cb7a, '0121', Buffer.from('0221', 'hex'))
    site(0x0802cb92, '0221', Buffer.from('0121', 'hex'))
  }
  const drive = DRIVES.indexOf(m.drive), boost2 = PRESS_ACTIONS.indexOf(m.shortcuts.boostDouble), horn2 = PRESS_ACTIONS.indexOf(m.shortcuts.hornDouble)
  const boost3 = PRESS_ACTIONS.indexOf(m.shortcuts.boostTriple), horn3 = PRESS_ACTIONS.indexOf(m.shortcuts.hornTriple)
  const mode = LIMIT_BUTTONS.indexOf(m.shortcuts.limit)
  const limit = m.restrict ? 0 : m.shortcuts.limit === 'sequence' && m.shortcuts.limitOn === 'horn' ? mode + 1 : mode
  if (Math.min(drive, boost2, horn2, boost3, horn3, limit) < 0) throw new Error('Unknown button setting')
  if (!drive && !boost2 && !horn2 && !boost3 && !horn3 && !limit) return out
  const M = SHORTCUTS_MODULE, sym = M.symbols
  const end = at(M.addr) + M.bytes.length / 2
  if (out.length < end) out = Buffer.concat([out, Buffer.alloc(end - out.length, 0xff)])
  if (out.subarray(at(M.addr), end).some((x) => x !== 0xff)) throw new Error('the shortcuts module would overlap the image')
  Buffer.from(M.bytes, 'hex').copy(out, at(M.addr))
  Buffer.from([drive, boost2, horn2, limit]).copy(out, at(sym.mf_cfg))
  const seq = m.shortcuts.limit === 'sequence' ? cleanSequence(m.shortcuts.sequence, []) : []
  const bits = seq.reduce((v, p, i) => v | (p === 'horn' ? 1 << i : 0), 0)
  Buffer.from([boost3, horn3, seq.length, bits]).copy(out, at(sym.mf_cfg) + 12)
  const call = (addr: number, stock: string, to: number): void => site(addr, stock, branch(addr, to, true))
  call(0x080321da, 'faf7e5fc', sym.mf_tick)
  if (drive) {
    call(0x080286b2, '04f06dfa', sym.mf_boost)
    call(0x0802877e, '04f007fa', sym.mf_boost)
  }
  if (drive || limit) call(0x08028850, '13f0ccfe', sym.mf_send)
  if (limit) call(0x0804fe7e, branch(0x0804fe7e, 0x0803c5ec, true).toString('hex'), sym.mf_field)
  return out
}

const NO_FOURTH = [
  { addr: 0x08039b7e, stock: '9342', on: '9b42' },
  { addr: 0x0803994a, stock: '032b', on: '022b' },
]
function removeFourth(d: Buffer, noFirst: boolean): void {
  const at = (a: number): number => a - 0x08020000
  for (const s of NO_FOURTH) {
    const have = d.subarray(at(s.addr), at(s.addr) + 2).toString('hex')
    if (have !== s.stock) throw new Error(`gear site ${s.addr.toString(16)} holds ${have}, expected ${s.stock}`)
    Buffer.from(s.on, 'hex').copy(d, at(s.addr))
  }
  const ble = at(0x0803aa3c), want = noFirst ? 0x02 : 0x03
  if (d[ble] !== want || d[ble + 1] !== 0x2b) throw new Error('Bluetooth set-gear site not as expected')
  d[ble] = want - 1
}

export interface Images { mainware: Buffer; motorware: Buffer; stamp: string }

const cache = new Map<string, Images>()

export const isDefault = (m: MooffastConfig): boolean => JSON.stringify(m) === JSON.stringify(defaultConfig())

function baselineImages(): Images {
  const [main, motor] = Ware.unpack(baselinePack('patch')) ?? []
  if (!main || !motor) throw new Error('the Mooffast Patch file is incomplete')
  return { mainware: main.data, motorware: motor.data, stamp: Ware.stamp(main.data) }
}

export function mooffastImages(m: MooffastConfig = defaultConfig()): Images {
  const key = JSON.stringify(m)
  const hit = cache.get(key)
  if (hit) return hit
  const out = isDefault(m) ? baselineImages() : buildImages(m)
  if (cache.size > 40) cache.clear()
  cache.set(key, out)
  return out
}

export function buildImages(m: MooffastConfig = defaultConfig()): Images {
  const b = new FirmwareBuilder()
  const d = b.buildMain(mooffastConfig(b, m))
  const off = FIELD_CURRENT.addr - 0x08020000
  const have = d.subarray(off, off + 4).toString('hex')
  if (have !== FIELD_CURRENT.amps15) throw new Error(`field current site holds ${have}, expected ${FIELD_CURRENT.amps15}`)
  Buffer.from(m.restrict ? FIELD_CURRENT.off : FIELD_CURRENT.amps12, 'hex').copy(d, off)
  const plan = gearPlan(m.gears.off)
  if (plan === 'tested' && m.gears.off.includes(4)) removeFourth(d, m.gears.off.includes(1))
  const main = applyShortcuts(applyConsole(plan === 'mask' ? applyGearMask(d, m.gears.off) : d), m)
  Ware.setStamp(main, PATCH_DATE)
  Ware.finalize(main)
  const motor = mooffastMotor(b, m.motor)
  const mp = b.problems(motor, 'Motorware'), dp = b.problems(main, 'Mainware')
  if (mp.length || dp.length) throw new Error([...mp, ...dp].join('; '))
  if (!b.motorHasFieldWeakening(motor)) throw new Error('the Mooffast motorware has no field weakening')
  return { mainware: main, motorware: motor, stamp: Ware.stamp(main) }
}

export function mooffastMotor(b = new FirmwareBuilder(), p: Pedal = STOCK_PEDAL): Buffer {
  const d = b.buildMotor({ ...defaultMotor(), ...p, clampKmh: MOTOR_CLAMP_KMH, fieldWeakening: true }, true, motorVersionByte(p))
  const at = MotorImage.wordMap(d)?.get(FW_CUTOFF_WORD)
  if (at === undefined) throw new Error('field-weakening cutoff word not found')
  d.writeUInt16LE(FW_CUTOFF_KMH * 512, at)
  Ware.finalize(d)
  return d
}

export function stockImages(): Images {
  const m = stockImage('mainware')
  return { mainware: m, motorware: stockImage('motorware'), stamp: Ware.stamp(m) }
}

export const motorVersionOf = (d: Uint8Array, x3 = false): string => `${x3 ? 'X' : 'S'}.0.00.${d[5]}`

export function combinedPack(i: Images, withMotor: boolean): Buffer {
  const entries = [{ name: fileName('Mainware'), data: i.mainware }]
  if (withMotor) entries.push({ name: fileName('Motorware'), data: i.motorware })
  return Ware.pack(entries)
}

export type FirmwareState = 'mooffast' | 'stock' | 'custom' | 'unknown'

export function firmwareState(stamp: string | null | undefined, motor: string | null | undefined): FirmwareState {
  if (!stamp) return 'unknown'
  if (stamp === mooffastImages().stamp && isMooffastMotor(motor)) return 'mooffast'
  if (stamp === STOCK_STAMP && isStockMotor(motor)) return 'stock'
  return 'custom'
}

export function patchSummary() {
  return {
    version: PATCH_VERSION,
    motorware: MOTOR_VERSION,
    levels: LEVELS,
    usCurves: [2, 3].map((lv) => ({ level: lv, points: launchCurve(LEVELS[lv - 1].pct) })),
    features: [
      { icon: 'gauge', title: 'Faster', text: 'Increased top speeds for assist levels 2 to 4, up to ~45 km/h.' },
      { icon: 'curve', title: 'Custom assist curves', text: 'Create custom assist curves at different speeds to fit your riding style.' },
      { icon: 'motor', title: 'Custom motorware', text: 'Custom unrestricted motorware to achieve higher top speeds.' },
      { icon: 'light', title: 'Lights that follow your speed', text: 'Dimmed when walking, brighter as you ride faster.' },
    ],
  }
}

export const sameImage = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && equalBytes(a, b)
