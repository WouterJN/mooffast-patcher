import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanConfig, defaultConfig } from '../server/mooffast.ts'

test('the speed limit sequence takes 4 to 8 presses of boost or horn', () => {
  const clean = (sequence: unknown) => cleanConfig({ shortcuts: { limit: 'sequence', sequence } }).shortcuts
  assert.deepEqual(clean(['horn', 'boost', 'horn', 'boost']), { ...defaultConfig().shortcuts, limit: 'sequence', limitOn: 'horn', sequence: ['horn', 'boost', 'horn', 'boost'] })
  assert.deepEqual(clean(undefined).sequence, defaultConfig().shortcuts.sequence)
  assert.equal(cleanConfig({ shortcuts: { limitOn: 'boost' } }).shortcuts.limitOn, 'boost')
  assert.throws(() => cleanConfig({ shortcuts: { limitOn: 'off' } }), /turning the speed limit on/)
  for (const bad of [[], ['boost', 'horn', 'horn'], Array(9).fill('horn'), ['boost', 'boost', 'horn', 'bell'], 'boost']) {
    assert.throws(() => clean(bad), /4 to 8 presses/)
  }
})
