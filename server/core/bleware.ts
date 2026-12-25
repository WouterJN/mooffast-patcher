import fs from 'node:fs'
import path from 'node:path'
import { crc32, put32, u32 } from './bytes.ts'
import { keydumpDir, stockImage } from './paths.ts'

export const Bleware = {
  isImage(d: Uint8Array): boolean {
    return d.length > 0x2c && Buffer.from(d.subarray(0, 7)).toString('latin1') === 'OAD NVM'
  },

  crcValid(d: Uint8Array): boolean {
    return Bleware.isImage(d) && u32(d, 0x18) === d.length && u32(d, 0x08) === crc32(d.subarray(0x0c))
  },

  version(d: Uint8Array): string {
    return `${d[0x21]}.${String(d[0x22]).padStart(2, '0')}.${String(d[0x23]).padStart(2, '0')}`
  },

  finalize(d: Buffer): void {
    put32(d, 0x18, d.length)
    put32(d, 0x24, d.length - 1)
    put32(d, 0x08, crc32(d.subarray(0x0c)))
  },
}

const TABLE_ENTRY = 0x3237c
const TABLE_STOCK = 0x00010fa5
const STOCK_END = 0x3531c

export function buildKeydump(stock = stockImage('bleware'), dir = keydumpDir): Buffer {
  if (stock.length !== STOCK_END || !Bleware.crcValid(stock)) throw new Error('not the stock bleware 2.4.01 image')
  if (u32(stock, TABLE_ENTRY) !== TABLE_STOCK) throw new Error('command table entry is not the stock rtos-statistics handler')
  const code = fs.readFileSync(path.join(dir, 'keydump.bin'))
  const entry = parseInt(fs.readFileSync(path.join(dir, 'keydump.sym'), 'utf8').trim(), 16)
  if (entry !== STOCK_END) throw new Error(`keydump.bin must be linked at 0x${STOCK_END.toString(16)} (is 0x${entry.toString(16)})`)
  const pad = (4 - (code.length % 4)) % 4
  const out = Buffer.concat([stock, code, Buffer.alloc(pad, 0xff)])
  put32(out, TABLE_ENTRY, entry | 1)
  Bleware.finalize(out)
  return out
}

export function isKeydump(d: Uint8Array): boolean {
  return Bleware.crcValid(d) && d.length > STOCK_END && u32(d, TABLE_ENTRY) === (STOCK_END | 1)
}
