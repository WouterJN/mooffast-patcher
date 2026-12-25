import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanConfig, defaultConfig } from '../server/mooffast.ts'
import { readProfiles, writeProfiles } from '../web/src/profile-file.ts'

test('exported profiles come back the same, other files are refused', () => {
  const config = defaultConfig()
  config.regions.EU.pct[0] = 45
  config.regions.US.curves[1] = [{ kmh: 0, pct: 80 }, { kmh: 30, pct: 50 }]
  const back = readProfiles(writeProfiles([{ name: 'Track day', config }, { name: 'Rain', config: defaultConfig() }]))
  assert.deepEqual(back.map((p) => p.name), ['Track day', 'Rain'])
  assert.deepEqual(cleanConfig(back[0].config), config)
  for (const bad of ['', 'x', 'null', '[]', '{"profiles":[]}', '{"type":"mooffast-profiles","profiles":[null,{"name":"a"},{"name":" ","config":{"regions":{}}}]}']) assert.deepEqual(readProfiles(bad), [])
})
