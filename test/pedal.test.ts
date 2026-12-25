import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fetchStock } from '../server/core/stock.ts'
import { FirmwareBuilder, MotorImage } from '../server/core/firmware-builder.ts'
import { PEDAL_RANGE, PEDAL_WINDOWS, STOCK_PEDAL, cleanConfig, isMooffastMotor, mooffastMotor, motorVersionByte, motorVersionOf } from '../server/mooffast.ts'

const word = (d: Buffer, a: number): number => d.readUInt16LE(MotorImage.wordMap(d)!.get(a)!)

assert.deepEqual(await fetchStock(), [], 'the stock firmware is needed for these tests')

test('pedal detection: the most eager setting writes 2/16, 1/16 and a 250 ms window', () => {
  const b = new FirmwareBuilder()
  const d = mooffastMotor(b, { startPulses: 2, startPulsesFull: 1, pedalWindowMs: 250 })
  assert.equal(word(d, 0x3f231d), 0x5202)
  assert.equal(word(d, 0x3f2323), 0x5201)
  for (const a of FirmwareBuilder.pedalWindowWords) assert.equal(word(d, a), 0x02fa)
  const s = mooffastMotor(b)
  for (const a of FirmwareBuilder.pedalWindowWords) assert.equal(word(s, a), 0x0264)
  assert.equal(motorVersionOf(s), 'S.0.00.80')
})

test('pedal settings: one motor version per combination, clamped to the allowed range', () => {
  const seen = new Set<number>()
  for (let p = PEDAL_RANGE.start[0]; p <= PEDAL_RANGE.start[1]; p++)
    for (let f = PEDAL_RANGE.full[0]; f <= PEDAL_RANGE.full[1]; f++)
      for (const w of PEDAL_WINDOWS) {
        const v = motorVersionByte({ startPulses: p, startPulsesFull: f, pedalWindowMs: w })
        assert.ok(!seen.has(v)); seen.add(v)
        assert.ok(v === 80 || (v >= 145 && v <= 234)); assert.ok(isMooffastMotor(`S.0.00.${v}`))
      }
  assert.equal(motorVersionByte(STOCK_PEDAL), 80)
  assert.deepEqual(cleanConfig({ motor: { startPulses: 1, startPulsesFull: 8, pedalWindowMs: 400 } }).motor, { startPulses: 2, startPulsesFull: 3, pedalWindowMs: 250 })
  assert.deepEqual(cleanConfig({}).motor, { ...STOCK_PEDAL })
})
