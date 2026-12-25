import { ascii, cString, put32, stm32, u32 } from './bytes.ts'

export const Ware = {
  magic: 0xaa55aa55,
  mainType: 0xf4,
  motorType: 0xa1,

  type(d: Uint8Array): number | null {
    if (d.length < 0x28 || u32(d, 0) !== 0xaa55aa55) return null
    return d[4]
  },

  stamp(d: Uint8Array): string {
    return `${cString(d, 0x1c, 12)} ${cString(d, 0x10, 12)}`
  },

  setStamp(d: Uint8Array, date: Date): void {
    const ds = Buffer.alloc(12)
    ascii(`${MONTHS[date.getMonth()]} ${pad2(date.getDate())} ${date.getFullYear()}`).copy(ds)
    const ts = Buffer.alloc(12)
    ascii(`${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`).copy(ts)
    for (let i = 0; i < 12; i++) d[0x10 + i] = ds[i]
    for (let i = 0; i < 9; i++) d[0x1c + i] = ts[i]
  },

  finalize(d: Uint8Array): void {
    if (d.length % 4 !== 0) throw new Error('word-aligned')
    put32(d, 0x0c, d.length)
    const tmp = Buffer.from(d)
    put32(tmp, 0x08, 0xffffffff)
    put32(tmp, 0x0c, 0xffffffff)
    put32(d, 0x08, stm32(tmp))
  },

  crcValid(d: Uint8Array): boolean {
    if (d.length < 0x28 || d.length % 4 !== 0 || u32(d, 0x0c) !== d.length) return false
    const tmp = Buffer.from(d)
    put32(tmp, 0x08, 0xffffffff)
    put32(tmp, 0x0c, 0xffffffff)
    return stm32(tmp) === u32(d, 0x08)
  },

  crc(d: Uint8Array): number {
    return u32(d, 0x08)
  },

  pack(files: { name: string; data: Uint8Array }[]): Buffer {
    const parts: Buffer[] = [Buffer.alloc(12)]
    let size = 12
    const entries: Buffer[] = []
    for (const f of files) {
      const e = Buffer.alloc(64)
      Buffer.from(f.name, 'utf8').subarray(0, 56).copy(e)
      put32(e, 56, size)
      put32(e, 60, f.data.length)
      entries.push(e)
      parts.push(Buffer.from(f.data))
      size += f.data.length
      const pad = (4 - (size % 4)) % 4
      if (pad) { parts.push(Buffer.alloc(pad)); size += pad }
    }
    const out = Buffer.concat([...parts, ...entries])
    ascii('PACK').copy(out, 0)
    put32(out, 4, size)
    put32(out, 8, entries.length * 64)
    return out
  },

  unpack(p: Uint8Array): { name: string; data: Buffer }[] | null {
    if (p.length < 12 || Buffer.from(p.subarray(0, 4)).toString('latin1') !== 'PACK') return null
    const off = u32(p, 4), len = u32(p, 8)
    if (off + len > p.length || len % 64 !== 0) return null
    const out: { name: string; data: Buffer }[] = []
    for (let i = 0; i < len / 64; i++) {
      const e = off + 64 * i
      const name = cString(p, e, 56)
      const o = u32(p, e + 56), n = u32(p, e + 60)
      if (o + n > p.length) continue
      out.push({ name, data: Buffer.from(p.subarray(o, o + n)) })
    }
    return out
  },
}

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad2 = (n: number): string => String(n).padStart(2, '0')

export function parseStamp(s: string): Date | null {
  const m = /^(\d{2}):(\d{2}):(\d{2}) ([A-Z][a-z]{2}) (\d{2}) (\d{4})$/.exec(s)
  if (!m) return null
  const mon = MONTHS.indexOf(m[4])
  if (mon < 0) return null
  const d = new Date(+m[6], mon, +m[5], +m[1], +m[2], +m[3])
  return d.getMonth() === mon && d.getDate() === +m[5] ? d : null
}
