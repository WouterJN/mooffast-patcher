import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FirmwareBuilder } from '../server/core/firmware-builder.ts'
import { fetchStock } from '../server/core/stock.ts'
import { cleanConfig, defaultConfig, mooffastConfig, mooffastImages, stockImages } from '../server/mooffast.ts'

assert.deepEqual(await fetchStock(), [], 'the stock firmware is needed for these tests')

const at = (a: number): number => a - 0x08020000
const caps = (d: Buffer, table: number): number[] => [1, 2, 3, 4, 5].map((i) => d.readUInt16LE(at(table) + 4 * i + 2) / 10)
const EU = 0x0804f938, US = 0x0804f968, FIELD = 0x0804fe5a

test('restricted speed: stock caps for every level and boost, no field current, same motorware', () => {
  const c = defaultConfig()
  c.restrict = true
  const d = mooffastImages(cleanConfig(c)), open = mooffastImages(), stock = stockImages().mainware
  assert.deepEqual(caps(d.mainware, EU), caps(stock, EU))
  assert.deepEqual(caps(d.mainware, US), caps(stock, US))
  assert.deepEqual(caps(open.mainware, EU), [26, 50, 50, 50, 50])
  assert.equal(d.mainware.subarray(at(FIELD), at(FIELD) + 4).toString('hex'), '4ff20000')
  assert.ok(d.motorware.equals(open.motorware))
})

test('restricted speed keeps the curves, and configs saved before it stay unrestricted', () => {
  const c = defaultConfig()
  c.restrict = true
  c.regions.EU.curves[1] = [{ kmh: 0, pct: 90 }, { kmh: 25, pct: 50 }]
  const b = new FirmwareBuilder(), m = mooffastConfig(b, cleanConfig(c))
  assert.deepEqual(m.curves.EU[1], c.regions.EU.curves[1])
  assert.equal(m.tables.EU[2].capKmh, 27.5)
  const { restrict: _, ...old } = defaultConfig()
  assert.deepEqual(cleanConfig(old), defaultConfig())
})
