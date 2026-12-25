import { roundHalfAway } from './bytes.ts'

export type Region = 'EU' | 'US' | 'OFFROAD'
export const Regions: Region[] = ['EU', 'US', 'OFFROAD']
export const consoleIndex = (r: Region): number => (r === 'EU' ? 0 : r === 'US' ? 1 : 3)
export function regionFromConsole(name: string): Region | null {
  const s = name.toUpperCase()
  if (s.includes('OFFROAD')) return 'OFFROAD'
  if (s.includes('US')) return 'US'
  if (s.includes('EU')) return 'EU'
  return null
}

export type BikeModel = 'S3' | 'X3'
export const circumference = (m: BikeModel): number => (m === 'S3' ? 2.28 : 1.914)

export type FirmwareKind = 'Mainware' | 'Motorware' | 'Bluetooth'
export const FirmwareKinds: FirmwareKind[] = ['Mainware', 'Motorware', 'Bluetooth']
export const fileName = (k: FirmwareKind): string =>
  k === 'Mainware' ? 'mainware_1.09.03.bin' : k === 'Motorware' ? 'motorware_S.0.00.22.bin' : 'bleware_2.4.01.bin'
export const kindShort = (k: FirmwareKind): string => (k === 'Mainware' ? 'Main' : k === 'Motorware' ? 'Motor' : 'BLE')

export interface AssistSlot { pct: number; capKmh: number }
export interface CurvePoint { kmh: number; pct: number }

export interface LightConfig {
  walkPct: number; walkBelowKmh: number; midPct: number; midBelowKmh: number; highPct: number; lowBatteryPct: number
}
export const defaultLights = (): LightConfig => ({ walkPct: 2, walkBelowKmh: 8.0, midPct: 35, midBelowKmh: 24.0, highPct: 100, lowBatteryPct: 35 })

export interface MotorConfig {
  clampKmh: number
  startPulses: number
  startPulsesFull: number
  pedalWindowMs: number
  kickPct: number
  kickTimeoutMs: number
  fieldWeakening: boolean
}
export const STOCK_KICK = { pct: 80, timeoutMs: 1000 } as const
export const isStockKick = (m: { kickPct: number; kickTimeoutMs: number }): boolean => m.kickPct === STOCK_KICK.pct && m.kickTimeoutMs === STOCK_KICK.timeoutMs

export const defaultMotor = (): MotorConfig => ({ clampKmh: 40, startPulses: 4, startPulsesFull: 2, pedalWindowMs: 100, kickPct: STOCK_KICK.pct, kickTimeoutMs: STOCK_KICK.timeoutMs, fieldWeakening: false })

export interface BuildConfig {
  tables: Record<string, AssistSlot[]>
  curves: Record<string, (CurvePoint[] | null)[]>
  jpCapsKmh: number[]
  speedCurves: boolean
  fieldWeakening: boolean
  offroad: boolean
  speedLights: boolean
  lights: LightConfig
  shifterFix: boolean
  threeSpeed: boolean
  motor: MotorConfig
}

export function newConfig(tables: Record<string, AssistSlot[]> = {}, curves: Record<string, (CurvePoint[] | null)[]> = {}): BuildConfig {
  return {
    tables, curves, jpCapsKmh: [], speedCurves: false, fieldWeakening: false, offroad: false, speedLights: false,
    lights: defaultLights(), shifterFix: false, threeSpeed: false, motor: defaultMotor(),
  }
}

export const clone = <T>(v: T): T => structuredClone(v)

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a == null || b == null) return a == null && b == null
  if (typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const bb = b as unknown[]
    return a.length === bb.length && a.every((v, i) => deepEqual(v, bb[i]))
  }
  const ao = a as Record<string, unknown>, bo = b as Record<string, unknown>
  const keys = new Set([...Object.keys(ao), ...Object.keys(bo)])
  for (const k of keys) if (!deepEqual(ao[k], bo[k])) return false
  return true
}

export function decodeMotor(j: any): MotorConfig {
  const m = defaultMotor()
  if (j && typeof j === 'object') {
    if (typeof j.clampKmh === 'number') m.clampKmh = j.clampKmh
    if (typeof j.startPulses === 'number') m.startPulses = j.startPulses
    if (typeof j.startPulsesFull === 'number') m.startPulsesFull = j.startPulsesFull
    if (typeof j.pedalWindowMs === 'number') m.pedalWindowMs = j.pedalWindowMs
    if (typeof j.fieldWeakening === 'boolean') m.fieldWeakening = j.fieldWeakening
  }
  return m
}

export function decodeConfig(j: any): BuildConfig | null {
  if (!j || typeof j !== 'object' || !j.tables || typeof j.tables !== 'object') return null
  const c = newConfig()
  for (const [r, slots] of Object.entries(j.tables as Record<string, any[]>)) {
    if (!Array.isArray(slots)) return null
    c.tables[r] = slots.map((s) => ({ pct: s.pct, capKmh: s.capKmh }))
  }
  if (j.curves && typeof j.curves === 'object') {
    for (const [r, lv] of Object.entries(j.curves as Record<string, any[]>)) {
      c.curves[r] = (lv ?? []).map((pts: any) => (Array.isArray(pts) ? pts.map((p: any) => ({ kmh: p.kmh, pct: p.pct })) : null))
    }
  }
  if (Array.isArray(j.jpCapsKmh)) c.jpCapsKmh = [...j.jpCapsKmh]
  for (const k of ['speedCurves', 'fieldWeakening', 'offroad', 'speedLights', 'shifterFix', 'threeSpeed'] as const) {
    if (typeof j[k] === 'boolean') c[k] = j[k]
  }
  if (j.lights && typeof j.lights === 'object') c.lights = { ...defaultLights(), ...j.lights }
  c.motor = decodeMotor(j.motor)
  if (!j.motor || typeof j.motor.fieldWeakening !== 'boolean') c.motor.fieldWeakening = c.fieldWeakening
  return c
}

export function encodeConfig(c: BuildConfig): any {
  const o: any = {
    tables: c.tables, curves: c.curves, jpCapsKmh: c.jpCapsKmh, speedCurves: c.speedCurves,
    fieldWeakening: c.fieldWeakening, offroad: c.offroad, speedLights: c.speedLights, lights: c.lights,
    shifterFix: c.shifterFix, threeSpeed: c.threeSpeed, motor: c.motor,
  }
  return o
}

function mainPart(c: BuildConfig) {
  return {
    tables: c.tables, curves: c.curves, jpCapsKmh: c.jpCapsKmh, speedCurves: c.speedCurves, fieldWeakening: c.fieldWeakening,
    offroad: c.offroad, speedLights: c.speedLights, lights: c.lights, shifterFix: c.shifterFix, threeSpeed: c.threeSpeed,
  }
}
const motorPart = (c: BuildConfig) => ({ motor: c.motor })

export function take(c: BuildConfig, k: FirmwareKind, other: BuildConfig): void {
  const o = clone(other)
  if (k === 'Mainware') {
    c.tables = o.tables; c.curves = o.curves; c.jpCapsKmh = o.jpCapsKmh; c.speedCurves = o.speedCurves
    c.fieldWeakening = o.fieldWeakening; c.offroad = o.offroad; c.speedLights = o.speedLights; c.lights = o.lights
    c.shifterFix = o.shifterFix; c.threeSpeed = o.threeSpeed
  } else if (k === 'Motorware') {
    c.motor = o.motor
  }
}

export const samePart = (c: BuildConfig, k: FirmwareKind, other: BuildConfig): boolean =>
  k === 'Mainware' ? deepEqual(mainPart(c), mainPart(other)) : k === 'Motorware' ? deepEqual(motorPart(c), motorPart(other)) : true

export const table = (c: BuildConfig, r: Region): AssistSlot[] => c.tables[r] ?? []
export const curve = (c: BuildConfig, r: Region, level: number): CurvePoint[] | null => c.curves[r]?.[level - 1] ?? null

export const maxClamp = 50
export const minClamp = 25

const inRange = (v: number, a: number, b: number): boolean => v >= a && v <= b

export function validate(c: BuildConfig): string[] {
  const e: string[] = []
  const names = ['Off', 'Level 1', 'Level 2', 'Level 3', 'Level 4', 'Level 5 / boost']
  for (const r of Regions) {
    const t = table(c, r)
    if (t.length !== 6) { e.push(`${r}: assist table is incomplete`); continue }
    t.forEach((s, i) => {
      if (!inRange(s.pct, 0, 101)) e.push(`${r} ${names[i]}: assist must be 0–101 %`)
      if (!inRange(s.capKmh, 0, 99.9)) e.push(`${r} ${names[i]}: top speed must be 0–99.9 km/h`)
    })
    if (!c.speedCurves) continue
    for (let lv = 1; lv <= 4; lv++) {
      const pts = curve(c, r, lv)
      if (!pts) continue
      const name = `${r} level ${lv} curve`
      if (pts.length === 0 || pts.length > 5) { e.push(`${name}: use 1 to 5 points`); continue }
      if (pts[0].kmh !== 0) e.push(`${name}: the first point must be at 0 km/h`)
      const hm = pts.map((p) => roundHalfAway(p.kmh * 10))
      if (hm.some((v, i) => i > 0 && hm[i - 1] >= v)) e.push(`${name}: each point needs a higher speed than the one before`)
      if (hm.some((v) => v > 999)) e.push(`${name}: speeds up to 99.9 km/h`)
      if (pts.some((p) => !inRange(p.pct, 0, 101))) e.push(`${name}: assist must be 0–101 %`)
    }
  }
  if (c.jpCapsKmh.some((v) => !inRange(v, 0, 99.9))) e.push('JP: top speed must be 0–99.9 km/h')
  const l = c.lights
  if (c.speedLights) {
    if (l.walkBelowKmh >= l.midBelowKmh) e.push('Lights: the walking band must end before the middle band')
    if (l.midBelowKmh > 51 || l.walkBelowKmh < 0.2) e.push('Lights: band speeds must be between 0.2 and 51 km/h')
    if ([l.walkPct, l.midPct, l.highPct, l.lowBatteryPct].some((v) => !inRange(v, 0, 100))) e.push('Lights: brightness must be 0–100 %')
  }
  const m = c.motor
  if (!inRange(m.clampKmh, minClamp, maxClamp)) e.push('Motor: top speed must be 25–50 km/h')
  if (!inRange(m.startPulses, 1, 8) || !inRange(m.startPulsesFull, 1, 8)) e.push('Motor: pedal start must be 1–8')
  if (!inRange(m.pedalWindowMs, 50, 255)) e.push('Motor: pedal detection window must be 50–255 ms')
  return e
}

const f1 = (v: number): string => (v === Math.round(v) ? String(Math.trunc(v)) : v.toFixed(1))

export function changes(c: BuildConfig, old: BuildConfig): { main: string[]; motor: string[] } {
  const main: string[] = [], motor: string[] = []
  const names = ['off', 'level 1', 'level 2', 'level 3', 'level 4', 'level 5/boost']
  for (const r of Regions) {
    const groups: { levels: number[]; text: string }[] = []
    const a0 = table(old, r), b0 = table(c, r)
    for (let i = 0; i < Math.min(a0.length, b0.length); i++) {
      const a = a0[i], b = b0[i]
      if (a.pct === b.pct && a.capKmh === b.capKmh) continue
      const parts: string[] = []
      if (a.pct !== b.pct) parts.push(`assist ${a.pct} → ${b.pct} %`)
      if (a.capKmh !== b.capKmh) parts.push(`top speed ${f1(a.capKmh)} → ${f1(b.capKmh)} km/h`)
      const text = parts.join(', ')
      const last = groups[groups.length - 1]
      if (last && last.text === text && last.levels[last.levels.length - 1] === i - 1) last.levels.push(i)
      else groups.push({ levels: [i], text })
    }
    for (const g of groups) {
      const who = g.levels.length === 1 ? names[g.levels[0]] : `levels ${g.levels[0]}–${g.levels[g.levels.length - 1]}`
      main.push(`${r} ${who}: ${g.text}`)
    }
  }
  if (!deepEqual(old.jpCapsKmh, c.jpCapsKmh)) main.push('JP top speeds: ' + c.jpCapsKmh.slice(1).map(f1).join(' / ') + ' km/h')
  const flag = (name: string, a: boolean, b: boolean): void => { if (a !== b) main.push(`${name} ${b ? 'on' : 'off'}`) }
  flag('Speed curves', old.speedCurves, c.speedCurves)
  if (c.speedCurves && old.speedCurves) {
    for (const r of Regions) {
      const edited = [1, 2, 3, 4].filter((lv) => !deepEqual(curve(old, r, lv), curve(c, r, lv)))
      if (edited.length) main.push(`${r} speed curve: level ` + edited.join(', '))
    }
  }
  flag('Field weakening support', old.fieldWeakening, c.fieldWeakening)
  if (old.motor.fieldWeakening !== c.motor.fieldWeakening) motor.push(`Field weakening ${c.motor.fieldWeakening ? 'on' : 'off'}`)
  flag('OFFROAD + level 5', old.offroad, c.offroad)
  flag('Speed-based lights', old.speedLights, c.speedLights)
  if (c.speedLights && old.speedLights && !deepEqual(old.lights, c.lights)) main.push('Light brightness edited')
  flag('Shifter auto-fix', old.shifterFix, c.shifterFix)
  flag('3-speed', old.threeSpeed, c.threeSpeed)
  const a = old.motor, b = c.motor
  if (a.clampKmh !== b.clampKmh) motor.push(`Top speed ${a.clampKmh} → ${b.clampKmh} km/h`)
  if (a.startPulses !== b.startPulses || a.startPulsesFull !== b.startPulsesFull) motor.push(`Pedal start ${a.startPulses} → ${b.startPulses}`)
  if (a.pedalWindowMs !== b.pedalWindowMs) motor.push(`Pedal detection ${a.pedalWindowMs} → ${b.pedalWindowMs} ms`)
  return { main, motor }
}
