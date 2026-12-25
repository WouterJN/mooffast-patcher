import { sleep } from './core/async.ts'
import { type BikeSession, SessionError } from './core/bike-session.ts'

export type RidingRegion = 'EU' | 'US' | 'JP'
export const REGIONS: RidingRegion[] = ['EU', 'US', 'JP']
export const REGION_NUMBER: Record<RidingRegion, number> = { EU: 0, US: 1, JP: 2 }

export interface ShiftPoints { up: [number, number, number]; down: [number, number, number] }
export interface Power { level: number; rideChange: boolean }
export interface Riding { region: RidingRegion | 'OFFROAD' | null; shift: ShiftPoints | null; power: Power | null; via: 'cable' | 'bluetooth' }

export function cleanPower(j: any): Power {
  const level = Number(j?.level)
  if (!Number.isInteger(level) || level < 0 || level > 4) throw new Error('Assist level is 0 to 4')
  if (typeof j?.rideChange !== 'boolean') throw new Error('Say whether the assist level can change while riding')
  return { level, rideChange: j.rideChange }
}

export const SHIFT_MIN = 1
export const SHIFT_MAX = 50

export function cleanShift(j: any): ShiftPoints {
  const nums = (a: any): [number, number, number] => {
    if (!Array.isArray(a) || a.length !== 3) throw new Error('Give three shift points each way')
    return a.map((x) => {
      const n = Number(x)
      if (!Number.isInteger(n) || n < SHIFT_MIN || n > SHIFT_MAX) throw new Error(`Shift points are whole km/h from ${SHIFT_MIN} to ${SHIFT_MAX}`)
      return n
    }) as [number, number, number]
  }
  const up = nums(j?.up), down = nums(j?.down)
  for (let i = 0; i < 3; i++) if (down[i] >= up[i]) throw new Error(`Gear ${i + 2} ↓ ${i + 1} must be below gear ${i + 1} ↑ ${i + 2}`)
  if (!(up[0] < up[1] && up[1] < up[2])) throw new Error('Upshift points must rise from gear to gear')
  if (!(down[0] < down[1] && down[1] < down[2])) throw new Error('Downshift points must rise from gear to gear')
  return { up, down }
}

export const regionFromNumber = (n: number): Riding['region'] => n === 0 ? 'EU' : n === 1 ? 'US' : n === 2 ? 'JP' : n === 3 || n === 255 ? 'OFFROAD' : null

const regionFromName = (s: string): Riding['region'] =>
  /OFFROAD/i.test(s) ? 'OFFROAD' : /JP/i.test(s) ? 'JP' : /US/i.test(s) ? 'US' : /EU/i.test(s) ? 'EU' : null

export function parseShow(t: string): { region: Riding['region']; shift: ShiftPoints | null } {
  const rm = /Region:\s*(\S+)/.exec(t)
  const up: number[] = [], down: number[] = []
  for (const m of t.matchAll(/Moment (\d) up:(\d+)\s+down:(\d+) hm\/h/g)) {
    const i = Number(m[1]) - 1
    if (i >= 0 && i < 3) { up[i] = Math.round(Number(m[2]) / 10); down[i] = Math.round(Number(m[3]) / 10) }
  }
  const full = [0, 1, 2].every((i) => up[i] != null && down[i] != null)
  return { region: rm ? regionFromName(rm[1]) : null, shift: full ? { up: up as any, down: down as any } : null }
}

async function reply(s: BikeSession, m: number, done: RegExp, ms = 6000): Promise<string> {
  const end = Date.now() + ms
  let t = ''
  while (Date.now() < end) {
    t = s.text(m)
    if (done.test(t)) break
    await sleep(100)
  }
  return t
}

export async function readCable(s: BikeSession): Promise<Riding> {
  const m = s.mark
  await s.run('show', ['bike state'], 8)
  await sleep(200)
  const r = parseShow(s.text(m))
  return { ...r, power: await readPowerCable(s), via: 'cable' }
}

async function readPowerCable(s: BikeSession): Promise<Power | null> {
  const m = s.mark
  await s.send('mfpower')
  const t = await reply(s, m, /MFPOWER \d+ \d|not recognized|Bad command/, 4000)
  const p = /MFPOWER (\d+) (\d)/.exec(t)
  return p ? { level: Number(p[1]), rideChange: p[2] === '1' } : null
}

export async function applyCable(s: BikeSession, o: { region?: RidingRegion; shift?: ShiftPoints; power?: Power }): Promise<Riding> {
  if (o.power) {
    const m = s.mark
    await s.send(`mfpower ${o.power.level} ${o.power.rideChange ? 1 : 0}`)
    const t = await reply(s, m, /MFPOWER \d+ \d|MFPOWER ERR|not recognized|Bad command/)
    if (/not recognized|Bad command/.test(t)) {
      throw SessionError.refused('This mainware can\'t set the assist level over the debug port: install the latest Mooffast Patch, or use Bluetooth')
    }
    const e = /MFPOWER ERR ([^\r\n]+)/.exec(t)
    if (e) throw SessionError.refused(`The bike refused the assist setting (${e[1]})`)
  }
  if (o.region) {
    let m = s.mark
    await s.send(`mfregion ${REGION_NUMBER[o.region]}`)
    const t = await reply(s, m, /MFREGION r\d|MFREGION ERR|not recognized|Bad command/)
    if (/not recognized|Bad command/.test(t)) {
      m = s.mark
      await s.send(`region ${REGION_NUMBER[o.region]}`)
      await sleep(1000)
      if (/not recognized|Bad command/.test(s.text(m))) throw SessionError.refused('The bike didn\'t take the region command')
    } else {
      const e = /MFREGION ERR ([^\r\n]+)/.exec(t)
      if (e) throw SessionError.refused(e[1].includes('locked') ? 'The bike\'s region is locked' : `The bike refused the region (${e[1]})`)
    }
    const now = await readCable(s)
    if (now.region !== o.region) throw SessionError.refused(`The bike stayed in region ${now.region ?? '?'}`)
  }
  if (o.shift) {
    const v = [...o.shift.up, ...o.shift.down]
    const m = s.mark
    await s.send(`mfshift ${v.join(' ')}`)
    const t = await reply(s, m, /MFSHIFT r\d|MFSHIFT ERR|not recognized|Bad command/)
    if (/not recognized|Bad command/.test(t)) {
      throw SessionError.refused('This mainware can\'t set shift points over the debug port: install the latest Mooffast Patch, or apply them over Bluetooth')
    }
    const e = /MFSHIFT ERR ([^\r\n]+)/.exec(t)
    if (e) throw SessionError.refused(`The bike refused the shift points (${e[1]})`)
    if (!/MFSHIFT r\d/.test(t)) throw SessionError.refused('The bike didn\'t answer the shift command')
  }
  const now = await readCable(s)
  if (o.shift && JSON.stringify(now.shift) !== JSON.stringify(o.shift)) throw SessionError.refused('The bike reports other shift points than were sent')
  if (o.power && JSON.stringify(now.power) !== JSON.stringify(o.power)) throw SessionError.refused('The bike reports another assist setting than was sent')
  return now
}
