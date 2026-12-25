import { createHash } from 'node:crypto'

export const u16 = (d: Uint8Array, o: number): number => d[o] | (d[o + 1] << 8)
export const u32 = (d: Uint8Array, o: number): number => (u16(d, o) | (u16(d, o + 2) << 16)) >>> 0

export function put16(d: Uint8Array, o: number, v: number): void {
  d[o] = v & 0xff
  d[o + 1] = (v >>> 8) & 0xff
}

export function put32(d: Uint8Array, o: number, v: number): void {
  put16(d, o, v & 0xffff)
  put16(d, o + 2, (v >>> 16) & 0xffff)
}

export const hexString = (d: Uint8Array): string => Buffer.from(d).toString('hex')

export function fromHex(hex: string): Buffer | null {
  const n = Math.floor(hex.length / 2)
  const out = Buffer.alloc(n)
  for (let i = 0; i < n; i++) {
    const p = hex.slice(2 * i, 2 * i + 2)
    if (!/^[0-9a-fA-F]{2}$/.test(p)) return null
    out[i] = parseInt(p, 16)
  }
  return out
}

export const equalBytes = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength))

export const sha256 = (d: Uint8Array): string => createHash('sha256').update(d).digest('hex')

const stmTable = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i << 24
    for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1
    t[i] = c >>> 0
  }
  return t
})()

export function stm32(data: Uint8Array, initial = 0xffffffff): number {
  if (data.length % 4 !== 0) throw new Error('word-aligned data')
  let crc = initial >>> 0
  for (let i = 0; i < data.length; i += 4) {
    crc = (crc ^ u32(data, i)) >>> 0
    for (let b = 0; b < 4; b++) crc = ((crc << 8) ^ stmTable[crc >>> 24]) >>> 0
  }
  return crc >>> 0
}

export function crc16(data: Uint8Array): number {
  let crc = 0
  for (const b of data) {
    crc ^= b << 8
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
  }
  return crc
}

const zTable = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
    t[i] = c >>> 0
  }
  return t
})()

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (const b of data) crc = (zTable[(crc ^ b) & 0xff] ^ (crc >>> 8)) >>> 0
  return (~crc) >>> 0
}

export const ascii = (s: string): Buffer => Buffer.from(s, 'utf8')

export function cString(d: Uint8Array, o: number, n: number): string {
  let e = o
  while (e < o + n && d[e] !== 0) e++
  return Buffer.from(d.subarray(o, e)).toString('utf8')
}

export const trimWS = (s: string): string => s.replace(/^[\p{Zs}\t]+|[\p{Zs}\t]+$/gu, '')

export function strictInt(s: string | undefined, radix = 10): number | null {
  if (s === undefined) return null
  const re = radix === 16 ? /^[+-]?[0-9a-fA-F]+$/ : /^[+-]?[0-9]+$/
  if (!re.test(s)) return null
  const v = parseInt(s, radix)
  return Number.isFinite(v) ? v : null
}

export function strictNumber(s: string | undefined): number | null {
  if (s === undefined) return null
  if (!/^[+-]?(\d+\.?\d*([eE][+-]?\d+)?|\.\d+([eE][+-]?\d+)?|inf|infinity|nan)$/i.test(s)) return null
  const v = Number(s)
  return Number.isNaN(v) && !/nan/i.test(s) ? null : v
}

export const roundHalfAway = (v: number): number => (v < 0 ? -Math.round(-v) : Math.round(v))
export function fixed(v: number, digits: number): string {
  return v.toFixed(digits)
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
export const standardCompare = (a: string, b: string): number => collator.compare(a, b)

export function prettyJSON(v: unknown): string {
  return JSON.stringify(v, null, 2)
    .replace(/^(\s*"(?:[^"\\]|\\.)*"): /gm, '$1 : ')
    .replaceAll('/', '\\/')
}
