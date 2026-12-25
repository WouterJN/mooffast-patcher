import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BikeSession } from '../server/core/bike-session.ts'
import { fetchStock } from '../server/core/stock.ts'
import { FirmwareBuilder, MotorImage } from '../server/core/firmware-builder.ts'
import { ConsolePassword } from '../server/core/keys.ts'
import { sha256 } from '../server/core/bytes.ts'
import { startupSound, stockImage } from '../server/core/paths.ts'
import { applyCable, cleanPower, cleanShift, readCable, type ShiftPoints } from '../server/riding.ts'
import { Ware } from '../server/core/ware.ts'
import { Store } from '../server/db.ts'
import { FakeBike } from '../server/demo.ts'
import { CableInstallJob } from '../server/install-job.ts'
import { cleanConfig, combinedPack, defaultConfig, firmwareState, launchCurve, mooffastConfig, mooffastImages, stockImages } from '../server/mooffast.ts'

assert.deepEqual(await fetchStock(), [], 'the stock firmware is needed for these tests')

test('the patch has the requested tables, curves and features', () => {
  const b = new FirmwareBuilder()
  const c = mooffastConfig(b)
  const stock = b.stockConfig()
  for (const r of ['EU', 'US']) {
    assert.deepEqual(c.tables[r].slice(1, 5), [{ pct: 40, capKmh: 26 }, { pct: 50, capKmh: 50 }, { pct: 65, capKmh: 50 }, { pct: 100, capKmh: 50 }])
  }
  assert.deepEqual(c.tables.OFFROAD, stock.tables.OFFROAD)
  assert.deepEqual(c.jpCapsKmh, stock.jpCapsKmh)
  assert.deepEqual(c.curves.EU, stock.curves.EU)
  assert.deepEqual(c.curves.US, stock.curves.US)
  assert.ok(c.speedLights && c.fieldWeakening && !c.speedCurves && !c.offroad && !c.shifterFix && !c.threeSpeed)
  const withCurve = defaultConfig(); withCurve.regions.US.curves[1] = launchCurve(50)
  const cc = mooffastConfig(b, cleanConfig(withCurve))
  assert.deepEqual(cc.curves.US[1], launchCurve(50))
  assert.equal(cc.curves.US[3], null)
  assert.ok(cc.speedCurves)
  assert.ok(Ware.crcValid(mooffastImages(cleanConfig(withCurve)).mainware))
  const img = mooffastImages()
  assert.equal(img.mainware.subarray(0x0804fe5a - 0x08020000, 0x0804fe5e - 0x08020000).toString('hex'), '4ff27800')
  assert.ok(Ware.crcValid(img.mainware))
  assert.equal(img.motorware[5], 80)
  const ws = MotorImage.wordMap(stockImage('motorware'))!, wm = MotorImage.wordMap(img.motorware)!
  const changed = [...wm].filter(([a, o]) => ws.has(a) && stockImage('motorware').readUInt16LE(ws.get(a)!) !== img.motorware.readUInt16LE(o)).map(([a]) => a.toString(16)).sort()
  assert.deepEqual(changed, ['3ee4e1', '3ee4e2', '3ee521', '3ee6c8', '3f50a8', '3f71af', '3f71b0'])
  assert.equal(img.motorware.readUInt16LE(wm.get(0x3f5414)!), 46 * 512)
  assert.equal(img.stamp, mooffastImages().stamp)
  const both = Ware.unpack(combinedPack(img, true))!
  assert.deepEqual(both.map((e) => e.name), ['mainware_1.09.03.bin', 'motorware_S.0.00.22.bin'])
})

test('install Mooffast over the cable, then reset to stock', { timeout: 180_000 }, async () => {
  const fake = new FakeBike('/dev/test-bike', { mac: 'F8:8A:5E:00:00:1A', serial: '1000000001', blockMs: 0 })
  BikeSession.openPort = () => fake
  const store = new Store(':memory:')
  const s = new BikeSession()
  await s.connect('/dev/test-bike')
  await s.login(ConsolePassword.find(stockImage('mainware'))!)
  await s.refresh()
  const id = 'F8:8A:5E:00:00:1A'
  assert.equal(firmwareState(s.info.mainStamp, s.info.motorware), 'stock')

  assert.deepEqual(await readCable(s), { region: 'EU', shift: { up: [10, 19, 24], down: [8, 17, 22] }, power: null, via: 'cable' })
  await assert.rejects(applyCable(s, { shift: { up: [12, 18, 25], down: [9, 15, 22] } }), /install the latest Mooffast Patch/)

  const job = new CableInstallJob(s, store, id, 'mooffast', { region: null, restoreBluetooth: false })
  await job.run()
  if (!job.ok) console.log(job.log.join('\n'))
  assert.equal(job.ok, true)
  assert.ok(store.keys(id), 'keys saved')
  assert.ok(fake.keyReader, 'key reader installed')
  const sent = Ware.unpack(fake.received['mooffast.pck'])!
  assert.ok(sent[0].data.equals(mooffastImages().mainware) && sent[1].data.equals(mooffastImages().motorware))
  assert.equal(fake.motor, 80)
  assert.equal(fake.io, '0103')
  assert.equal(store.bike(id)?.firmware, 'mooffast')
  assert.ok(job.checks.every((c) => c.ok === true))
  assert.ok(fake.sounds[16]?.equals(startupSound('mooffast')), 'Mooffast startup sound in slot 16')

  assert.equal(fake.consoleModule, true)
  const set = { up: [12, 18, 25], down: [9, 15, 22] } as ShiftPoints
  assert.deepEqual((await applyCable(s, { shift: set })).shift, set)
  assert.deepEqual(fake.shift[0], [120, 180, 250, 90, 150, 220])
  const us = await applyCable(s, { region: 'JP' })
  assert.equal(us.region, 'JP')
  assert.equal(fake.regionSounds, 1, 'switched with mfregion (sound, animation, speed table)')
  assert.deepEqual(us.shift, { up: [10, 19, 24], down: [8, 17, 22] }, 'JP keeps its own points')
  await applyCable(s, { region: 'EU' })
  assert.deepEqual((await readCable(s)).shift, set)
  assert.throws(() => cleanShift({ up: [12, 18, 25], down: [12, 15, 22] }), /must be below/)
  assert.deepEqual((await readCable(s)).power, { level: 2, rideChange: true })
  assert.deepEqual((await applyCable(s, { power: { level: 4, rideChange: false } })).power, { level: 4, rideChange: false })
  assert.equal(fake.powerShows, 1, 'a new level shows on the matrix')
  await applyCable(s, { power: { level: 4, rideChange: true } })
  assert.equal(fake.powerShows, 1, 'same level: no matrix digit')
  assert.throws(() => cleanPower({ level: 5, rideChange: true }), /0 to 4/)

  const again = new CableInstallJob(s, store, id, 'mooffast', { region: 'US', restoreBluetooth: false })
  await again.run()
  assert.equal(again.ok, true, again.log.join('\n'))
  const st = (title: string, n = 0) => again.steps.filter((x) => x.title === title)[n]?.state
  assert.equal(st('Install the key reader'), 'skipped')
  assert.equal(st('Wake the bike', 0), 'skipped')
  assert.equal(st('Save the bike keys'), 'done')
  assert.equal(st('Wake the bike', 1), 'done')
  assert.equal(st('Update the motor'), 'skipped')
  assert.equal(Ware.unpack(fake.received['mooffast.pck'])!.length, 1)
  assert.equal(fake.region, 'REGION_US')
  assert.ok(again.log.some((l) => l.includes('startup sound: mooffast already on the bike, skipped')), 'sound not sent twice')

  const reset = new CableInstallJob(s, store, id, 'stock', { region: null, restoreBluetooth: true })
  await reset.run()
  assert.equal(reset.ok, true, reset.log.join('\n'))
  assert.equal(fake.motor, 22)
  assert.equal(fake.io, '0003')
  assert.equal(fake.stamp, stockImages().stamp)
  assert.equal(fake.keyReader, false)
  assert.ok(store.keys(id), 'keys stay saved')
  assert.equal(store.bike(id)?.firmware, 'stock')
  assert.ok(fake.sounds[16]?.equals(startupSound('stock')), 'factory startup sound back in slot 16')
  assert.equal(store.startupSound(id), sha256(startupSound('stock')))
  s.disconnect()
})

test('a different bike on the cable is refused', { timeout: 30_000 }, async () => {
  const fake = new FakeBike('/dev/other', { mac: 'F8:8A:5E:00:00:99', serial: '2', blockMs: 0 })
  BikeSession.openPort = () => fake
  const store = new Store(':memory:')
  const s = new BikeSession()
  await s.connect('/dev/other')
  await s.login(ConsolePassword.find(stockImage('mainware'))!)
  const job = new CableInstallJob(s, store, 'F8:8A:5E:00:00:1A', 'mooffast', { region: null, restoreBluetooth: false })
  await job.run()
  assert.equal(job.ok, false)
  assert.match(job.error!, /different bike/)
  s.disconnect()
})

