import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BleInstallJob } from '../server/ble-job.ts'
import { Store } from '../server/db.ts'
import { MOTOR_VERSION } from '../server/mooffast.ts'

test('an install waits for the bike to be chosen again when the browser lost it', async () => {
  const id = 'F8:8A:5E:00:00:77'
  const store = new Store(':memory:')
  store.saveKeys(id, { userKey: '3a'.repeat(16), userKeyID: 1, mkey: '5c'.repeat(16), mac: id }, 'manual')
  let lost = false, motor = 'S.0.00.22', prompts = 0
  const ble = {
    lost: () => lost,
    info: async () => { if (lost) throw new Error('lost'); return { fw: '1.09.03', region: 0, power: 0, frame: '', motor } },
    flash: async () => { lost = true; motor = MOTOR_VERSION },
    riding: async () => { throw new Error('unused') },
    log: async () => { throw new Error('unused') },
  }
  const job = new BleInstallJob(ble, store, id, 'x', 'mooffast', 1)
  job.settleSeconds = 0
  job.onChange = () => {
    if (job.prompt?.kind !== 'choose-bike' || prompts) return
    prompts++
    setTimeout(() => { lost = false }, 3000)
  }
  await job.run()
  assert.equal(prompts, 1)
  assert.equal(job.error, null)
  assert.equal(job.ok, true)
})
