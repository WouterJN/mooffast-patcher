import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BikeSession } from '../server/core/bike-session.ts'
import { InfoKit } from '../server/core/console-parser.ts'
import { ConsolePassword } from '../server/core/keys.ts'
import { stockImage } from '../server/core/paths.ts'
import { fetchStock } from '../server/core/stock.ts'
import { Store } from '../server/db.ts'
import { FakeBike } from '../server/demo.ts'
import { publicInfo } from '../server/discovery.ts'
import { CableInstallJob } from '../server/install-job.ts'
import { firmwareState, isMooffastMotor, isStockMotor, sameMotor } from '../server/mooffast.ts'

assert.deepEqual(await fetchStock(), [], 'the stock firmware is needed for these tests')

test('motor versions match on the number, for S and X', () => {
  assert.ok(sameMotor('X.0.00.80', 'S.0.00.80') && !sameMotor('X.0.00.20', 'S.0.00.22') && !sameMotor(null, null))
  assert.ok(isStockMotor('X.0.00.20') && isStockMotor('S.0.00.22') && !isStockMotor('S.0.00.56') && !isStockMotor(null))
  assert.ok(isMooffastMotor('X.0.00.80') && !isMooffastMotor('X.0.00.22'))
})

test('X3 with older factory motorware: read keys, install, reset to stock', { timeout: 180_000 }, async () => {
  const id = 'F8:8A:5E:00:00:1B'
  const fake = new FakeBike('/dev/test-x3', { mac: id, serial: '1000000002', blockMs: 0, model: 'X3' })
  fake.motor = 20
  BikeSession.openPort = () => fake
  const store = new Store(':memory:')
  const s = new BikeSession()
  await s.connect('/dev/test-x3')
  await s.login(ConsolePassword.find(stockImage('mainware'))!)
  await s.refresh()
  assert.equal(InfoKit.model(s.info), 'X3')
  assert.equal(s.info.mainVersion, '1.09.03')
  assert.equal(s.info.motorware, 'X.0.00.20')
  assert.equal(publicInfo(s.info).motorKind, 'stock')
  assert.equal(firmwareState(s.info.mainStamp, s.info.motorware), 'stock')

  for (const [action, motor, state] of [['keys', 20, null], ['mooffast', 80, 'mooffast'], ['stock', 22, 'stock']] as const) {
    const job = new CableInstallJob(s, store, id, action, { region: null, restoreBluetooth: false })
    await job.run()
    assert.equal(job.ok, true, job.log.join('\n'))
    assert.ok(store.keys(id), 'keys saved')
    assert.equal(fake.motor, motor)
    if (state) assert.equal(store.bike(id)?.motorware, `X.0.00.${motor}`)
    assert.ok(!job.log.some((l) => /\bS\.0\.00/.test(l)), 'the log names the X motorware')
    if (state) assert.equal(store.bike(id)?.firmware, state)
  }
  s.disconnect()
})
