import assert from 'node:assert/strict'
import { test } from 'node:test'
import { baseline } from '../scripts/baseline.ts'
import { BASELINE, baselinePack } from '../server/core/paths.ts'
import { fetchStock } from '../server/core/stock.ts'
import { cleanConfig, defaultConfig, isDefault, mooffastImages, STOCK_STAMP, stockImages } from '../server/mooffast.ts'

assert.deepEqual(await fetchStock(), [], 'the stock firmware is needed for these tests')

test('the included patch and key reader are what the source builds', () => {
  const built = baseline()
  for (const k of Object.keys(BASELINE) as (keyof typeof BASELINE)[]) assert.ok(built[k].equals(baselinePack(k)), `${k}: run npm run baseline`)
  assert.equal(STOCK_STAMP, stockImages().stamp)
})

test('only the default config uses the included patch', () => {
  assert.ok(isDefault(cleanConfig(defaultConfig())))
  const c = defaultConfig()
  c.regions.EU.pct[0] = 45
  assert.ok(!isDefault(cleanConfig(c)))
  assert.notDeepEqual(mooffastImages(cleanConfig(c)).mainware, mooffastImages().mainware)
})
