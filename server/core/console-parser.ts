import { type AssistSlot, type BikeModel, type Region, regionFromConsole, deepEqual } from './build-config.ts'
import { strictNumber, strictInt, trimWS } from './bytes.ts'

export interface BikeInfo {
  mainVersion?: string | null
  mainStamp?: string | null
  boot?: string | null
  motorware?: string | null
  bmsFirmware?: string | null
  rsoc?: number | null
  cycles?: number | null
  batterySerial?: string | null
  shifterware?: string | null
  bleware?: string | null
  bleCompile?: string | null
  bleKind?: 'stock' | 'keyreader' | 'other' | null
  mac?: string | null
  serial?: string | null
  wheelInch?: number | null
  region?: Region | null
  regionName?: string | null
  table?: AssistSlot[] | null
  shiftUp?: number[] | null
  shiftDown?: number[] | null
  errorFlags?: string | null
  ibatLimit?: number | null
  distanceKm?: number | null
  powerLevel?: number | null
  lightMode?: string | null
  transmission?: string | null
  motorIO?: string | null
  motorError?: string | null
  motorTemp?: number | null
  driverTemp?: number | null
  bms?: Record<string, number | string> | null
  bmsRegs?: Record<string, number> | null
  bmsReadAt?: number | null
}

const bmsKeys = new Set(['BAT_ID', 'FAULT', 'BAT_TP1', 'BAT_TP2', 'MOS_TMP', 'UBAT', 'RSOC', 'I', 'CHARGE', 'DSG_PRT', 'HW_VER', 'FW_VER',
  'DATE_1', 'DATE_2', 'NOM_CAP', 'FUL_CAP', 'REM_CAP', 'ABS_SOC', 'CYL_CNT', 'CHG_ON', 'U_1', 'U_2', 'U_3', 'U_4', 'U_5', 'U_6', 'U_7', 'U_8',
  'U_9', 'U_A', 'U_MAX', 'U_MIN', 'FSR', 'DOTP', 'DUTP', 'COTP', 'CUTP', 'DOCP1', 'DOCP2', 'COCP1', 'COCP2', 'OVP1', 'OVP2', 'UVP1', 'UVP2',
  'PDOCP', 'PDSCP', 'MOTP', 'SCP'])

export function parseMBB(line: string): Record<string, number> | null {
  const m = line.match(/MBB\s+(.*)$/)
  if (!m) return null
  const t = m[1].trim().split(/[\s,]+/).map((x) => parseInt(x, 16)).filter((x) => Number.isFinite(x))
  if (t.length < 2) return null
  const out: Record<string, number> = {}
  const key = (r: number): string => r.toString(16).toUpperCase().padStart(2, '0')
  const pairs = t.length % 2 === 0 && (t.length === 2 || t[2] === t[0] + 1)
  if (pairs) for (let i = 0; i + 1 < t.length; i += 2) out[key(t[i])] = t[i + 1]
  else for (let i = 1; i < t.length; i++) out[key(t[0] + i - 1)] = t[i]
  return out
}

export const InfoKit = {
  model(i: BikeInfo | null | undefined): BikeModel | null {
    if (!i) return null
    if (i.wheelInch != null) return i.wheelInch === 24 ? 'X3' : 'S3'
    const m = i.motorware?.[0]
    if (m !== undefined) return m === 'X' ? 'X3' : m === 'S' ? 'S3' : null
    return null
  },
  motorIsNFS: (i: BikeInfo): boolean | null => (i.motorIO == null ? null : i.motorIO.startsWith('01')),
  bikeID: (i: BikeInfo | null | undefined): string | null => i?.mac ?? (i?.serial != null ? 'SN' + i.serial : null),
}

export interface Telemetry {
  time: number
  lipoSOC?: number | null
  soc?: number | null
  batteryTemp?: number | null
  voltage?: number | null
  current?: number | null
  motorCurrent?: number | null
  motorTemp?: number | null
  driverTemp?: number | null
  speed?: number | null
  odo?: number | null
  boost: boolean
  lux?: number | null
  dischargeOn?: boolean | null
}

export const splitLines = (s: string): string[] => s.split(/\r\n|[\n\v\f\r\x85\u2028\u2029]/).filter((x) => x.length > 0)
const words = (s: string): string[] => s.split(' ').filter((x) => x.length > 0)

function value(line: string, key: string): string | null {
  return line.startsWith(key) ? trimWS(line.slice(key.length)) : null
}
function field(s: string, key: string): string | null {
  const i = s.indexOf(key + ':')
  if (i < 0) return null
  return words(s.slice(i + key.length + 1))[0] ?? null
}
const isNumberChar = (c: string): boolean => /\p{N}/u.test(c)

export const ConsoleParser = {
  apply(raw: string, info: BikeInfo): boolean {
    const line = trimWS(raw)
    if (/\.{4,}\s*:/.test(line)) return false
    const before = structuredClone(info)
    let v: string | null
    let m: RegExpMatchArray | null
    if ((m = line.match(/^([A-Z][A-Z0-9_]*)\s+(-?(?:0x)?[0-9A-Fa-f.]+)$/)) && bmsKeys.has(m[1])) {
      const n = m[2].startsWith('0x') ? m[2] : Number(m[2])
      info.bms = { ...(info.bms ?? {}), [m[1]]: typeof n === 'number' && Number.isFinite(n) ? n : m[2] }
      if (m[1] === 'SCP') info.bmsReadAt = Date.now() / 1000
    } else if (line.includes('MBB ')) {
      const r = parseMBB(line)
      if (r) info.bmsRegs = { ...(info.bmsRegs ?? {}), ...r }
    } else if ((m = line.match(/^[EX]S3\.. Main\s+(.*)$/))) {
      v = m[1]
      info.mainVersion = words(v)[0] ?? null
      const a = v.indexOf('('), b = v.lastIndexOf(')')
      if (a >= 0 && b >= 0) info.mainStamp = b > a ? v.slice(a + 1, b) : info.mainStamp
    } else if ((v = value(line, 'ES3 boot')) !== null) info.boot = v
    else if ((v = value(line, 'Motorware')) !== null) {
      info.motorware = /^[SX]\.\d+\.\d+\.\d+$/.test(v) ? v : null
    } else if ((v = value(line, 'BMSWare')) !== null) {
      info.bmsFirmware = field(v, 'FW'); info.rsoc = strictInt(field(v, 'RSOC') ?? undefined)
      info.cycles = strictInt(field(v, 'Cycles') ?? undefined); info.batterySerial = field(v, 'ESN')
    } else if ((v = value(line, 'Shifterware')) !== null) info.shifterware = words(v)[0] ?? null
    else if ((v = value(line, 'BLEWare')) !== null) info.bleware = v
    else if ((v = value(line, 'CMD_BLE_MAC')) !== null) { if ([...v].length === 17 && !/^(00:){5}00$/.test(v)) info.mac = v }
    else if ((v = value(line, 'Serial')) !== null) { if (/^\d+$/.test(v)) info.serial = v }
    else if ((v = value(line, 'Wheel')) !== null && v.endsWith('inch')) info.wheelInch = strictInt(words(v)[0])
    else if ((v = value(line, 'Region:')) !== null) { info.regionName = v; info.region = regionFromConsole(v) }
    else if ((v = value(line, 'Error Flags:')) !== null) info.errorFlags = v
    else if ((v = value(line, 'Ibat')) !== null) info.ibatLimit = strictNumber(v.replaceAll('A', ''))
    else if ((v = value(line, 'Distance')) !== null) info.distanceKm = strictNumber(words(v)[0])
    else if ((v = value(line, 'power level:')) !== null) info.powerLevel = strictInt(v)
    else if ((v = value(line, 'Light mode:')) !== null) info.lightMode = v
    else if ((v = value(line, 'Transmission:')) !== null) info.transmission = v
    else if ((v = value(line, 'error 0x')) !== null) info.motorError = v
    else if ((v = value(line, 'm_tmp')) !== null) info.motorTemp = strictInt(v)
    else if ((v = value(line, 'd_tmp')) !== null) info.driverTemp = strictInt(v)
    else if ((v = value(line, 'io ')) !== null && [...v].length === 4) info.motorIO = v
    else if ((m = line.match(/^(\d) MaxSpeed (\d+) hm\/h\s+(\d+) %$/))) {
      const t = info.table ?? Array.from({ length: 6 }, () => ({ pct: 0, capKmh: 0 }))
      const i = Number(m[1])
      if (i < 6) t[i] = { pct: Number(m[3]), capKmh: Number(m[2]) / 10 }
      info.table = t
    } else if ((m = line.match(/^Moment (\d) up:(\d+)\s+down:(\d+) hm\/h$/))) {
      const up = info.shiftUp ?? [0, 0, 0], down = info.shiftDown ?? [0, 0, 0]
      const i = Number(m[1]) - 1
      if (i >= 0 && i < 3) { up[i] = Number(m[2]) / 10; down[i] = Number(m[3]) / 10 }
      info.shiftUp = up; info.shiftDown = down
    }
    return !deepEqual(info, before)
  },

  telemetry(line: string): Telemetry | null {
    const semi = line.indexOf(';')
    if (semi < 0) return null
    const head = trimWS(line.slice(0, semi))
    if (!/^(\d+\/\d\d:\d\d:\d\d|\d+)$/.test(head)) return null
    const f = line.slice(semi + 1).split(';')
    if (f.length < 13) return null
    const soc = strictInt(f[1])
    return {
      time: Date.now() / 1000,
      lipoSOC: strictNumber(f[0]), soc: soc === null || soc < 0 ? null : soc,
      batteryTemp: f[2].startsWith('-247') ? null : strictNumber(f[2]),
      voltage: strictNumber(f[3]), current: strictNumber(f[4]), motorCurrent: strictNumber(f[5]),
      motorTemp: strictInt(f[6]), driverTemp: strictInt(f[7]), speed: strictNumber(f[8]), odo: strictNumber(f[9]),
      boost: f[10] === '1', lux: strictInt(f[11]), dischargeOn: f[12].startsWith('1'),
    }
  },

  logTime(line: string): number | null {
    let head = ''
    for (const c of trimWS(line)) { if (!isNumberChar(c)) break; head += c }
    if ([...head].length < 9) return null
    const secs = strictNumber(head)
    if (secs === null || !(secs > 1_500_000_000) || !(secs < 3_000_000_000)) return null
    return secs
  },

  logLines(text: string): { line: string; ts: number | null }[] {
    return splitLines(text).flatMap((raw) => {
      const line = trimWS(ConsoleParser.clean(raw))
      if (!line || line === '>' || line.startsWith('Login:')) return []
      return [{ line, ts: ConsoleParser.logTime(line) }]
    })
  },

  clean(s: string): string {
    return s.replace(/\x1B\[[0-9;]*[A-Za-z]/g, '').replace(/[\x00-\x08\x0A-\x1F\x7F]/g, '')
  },
}
