import { attempt, sleep } from './core/async.ts'
import type { BikeSession } from './core/bike-session.ts'
import type { BikeInfo } from './core/console-parser.ts'

export interface Checkup {
  firmware: { main: string | null; stamp: string | null; motor: string | null; bluetooth: string | null; bluetoothCompile: string | null; bms: string | null; shifter: string | null }
  bike: { serial: string | null; region: string | null; distanceKm: number | null; batterySerial: string | null }
  motor: { io: string | null; error: string | null; tempC: number | null; driverTempC: number | null }
  battery: {
    charge: number | null; voltage: number | null; currentA: number | null
    designMah: number | null; fullMah: number | null; remainingMah: number | null; health: number | null
    cycleCounter: number | null; cycleRecord: number | null; trueCycles: number | null
    cells: (number | null)[]; cellSpread: number | null; cellMax: number | null; cellMin: number | null
    tempsC: (number | null)[]; switchTempC: number | null
    protections: Record<string, number | null>
    fault: string | null
    faultNow?: string[]; faultRecord?: string[]
  }
}

const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const tenths = (v: unknown): number | null => (n(v) === null || n(v)! <= -2000 ? null : n(v)! / 10)
export const FAULT_BITS = ['DOTP', 'DUTP', 'COTP', 'CUTP', 'DOCP1', 'DOCP2', 'COCP1', 'COCP2', 'OVP1', 'OVP2', 'UVP1', 'UVP2', 'PDOCP', 'PDSCP', 'MOTP', 'SCP']
const flags = (v: unknown): string[] => {
  const x = typeof v === 'number' ? v : typeof v === 'string' ? parseInt(v, 16) : NaN
  return Number.isFinite(x) ? FAULT_BITS.filter((_, i) => x & (1 << i)) : []
}
export const PROTECTIONS = ['SCP', 'PDSCP', 'PDOCP', 'DOCP1', 'DOCP2', 'COCP1', 'COCP2', 'OVP1', 'OVP2', 'UVP1', 'UVP2', 'DOTP', 'DUTP', 'COTP', 'CUTP', 'MOTP']

export async function readCheckup(s: BikeSession): Promise<Checkup> {
  if (!s.loggedIn) await s.relogin()
  s.info.bms = null; s.info.bmsRegs = null
  await s.refresh()
  await attempt(s.run('motorstatus', ['io '], 8))
  await s.run('battery', ['SCP'], 10)
  await sleep(400)
  const read = async (): Promise<boolean> => {
    const m = s.mark
    await s.send('breadreg 54 5')
    try { await s.waitFor(['MBB'], m, 3); await sleep(300); return true } catch { return false }
  }
  await s.send('bmsdebug'); await sleep(300)
  let on = await read()
  if (!on) { await s.send('bmsdebug'); await sleep(300); on = await read() }
  if (on) { await s.send('bmsdebug'); await sleep(300) }
  return summarize(s.info)
}

export function summarize(i: BikeInfo): Checkup {
  const b = i.bms ?? {}
  const r = i.bmsRegs ?? {}
  const counter = n(b.CYL_CNT) ?? i.cycles ?? null
  const record = n(r['3A'])
  const nom = n(b.NOM_CAP), full = n(b.FUL_CAP)
  const cells = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'A'].map((k) => n(b[`U_${k}`]))
  const known = cells.filter((x): x is number => x !== null && x > 0)
  return {
    firmware: { main: i.mainVersion ?? null, stamp: i.mainStamp ?? null, motor: i.motorware ?? null, bluetooth: i.bleware ?? null,
      bluetoothCompile: i.bleCompile ?? null, bms: i.bmsFirmware ?? (b.FW_VER != null ? String(b.FW_VER) : null), shifter: i.shifterware ?? null },
    bike: { serial: i.serial ?? null, region: i.region ?? null, distanceKm: i.distanceKm ?? null, batterySerial: i.batterySerial ?? null },
    motor: { io: i.motorIO ?? null, error: i.motorError ?? null, tempC: i.motorTemp ?? null, driverTempC: i.driverTemp ?? null },
    battery: {
      charge: n(b.RSOC), voltage: n(b.UBAT) === null ? null : n(b.UBAT)! / 1000,
      currentA: n(b.I) === null ? null : Math.round(n(b.I)! * 10) / 1000,
      designMah: nom, fullMah: full, remainingMah: n(b.REM_CAP), health: nom && full ? Math.round((full / nom) * 100) : null,
      cycleCounter: counter, cycleRecord: record,
      trueCycles: counter === null ? record : record === null ? counter : Math.max(counter, record),
      cells, cellSpread: known.length ? Math.max(...known) - Math.min(...known) : null, cellMax: n(b.U_MAX), cellMin: n(b.U_MIN),
      tempsC: [tenths(b.BAT_TP1), tenths(b.BAT_TP2)], switchTempC: tenths(b.MOS_TMP),
      protections: Object.fromEntries(PROTECTIONS.map((k) => [k, n(b[k])])),
      fault: b.FAULT != null ? `${b.FAULT} · ${b.FSR ?? '—'}` : null,
      faultNow: flags(b.FAULT), faultRecord: flags(b.FSR),
    },
  }
}
