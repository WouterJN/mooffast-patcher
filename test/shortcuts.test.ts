import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fetchStock } from '../server/core/stock.ts'
import { type MooffastConfig, buildImages, cleanConfig, defaultConfig, mooffastImages } from '../server/mooffast.ts'

assert.deepEqual(await fetchStock(), [], 'the stock firmware is needed for these tests')

const at = (a: number): number => a - 0x08020000
const CFG = 0x08050a00, HORN = 0x0802cb7a, BOOST = 0x0802cb92, SEND = 0x0803c5ec
const SITES = { tick: 0x080321da, boostAuto: 0x080286b2, boostManual: 0x0802877e, send: 0x08028850, field: 0x0804fe7e }
const make = (f: (c: MooffastConfig) => void): Buffer => { const c = defaultConfig(); f(c); return mooffastImages(cleanConfig(c)).mainware }
const open = mooffastImages().mainware

function target(d: Buffer, a: number): number {
  const hi = d.readUInt16LE(at(a)), lo = d.readUInt16LE(at(a) + 2)
  assert.equal(hi & 0xf800, 0xf000); assert.equal(lo & 0xd000, 0xd000)
  const s = (hi >> 10) & 1, i1 = 1 - (((lo >> 13) & 1) ^ s), i2 = 1 - (((lo >> 11) & 1) ^ s)
  const off = (s << 24) | (i1 << 23) | (i2 << 22) | ((hi & 0x3ff) << 12) | ((lo & 0x7ff) << 1)
  return a + 4 + (s ? off - (1 << 25) : off)
}
const hooked = (d: Buffer): string[] => Object.entries(SITES).filter(([, a]) => target(d, a) >= CFG).map(([k]) => k)
/* every changed byte below the module, outside the build date and checksum in the header */
const changed = (d: Buffer): number[] => {
  const out: number[] = []
  for (let i = 0x200; i < open.length; i++) if (d[i] !== open[i]) out.push(0x08020000 + i)
  return out
}

test('everything off: the build is the included patch, for old configs too', () => {
  assert.ok(buildImages().mainware.equals(open))
  const { drive: _d, shortcuts: _s, ...old } = defaultConfig()
  assert.deepEqual(cleanConfig(old), defaultConfig())
  assert.deepEqual(hooked(open), [])
})

test('walk assist and thumb throttle: one setting, so never both', () => {
  for (const [drive, byte] of [['walk', 1], ['throttle', 2]] as const) {
    const d = make((c) => { c.drive = drive })
    assert.deepEqual([...d.subarray(at(CFG), at(CFG) + 4)], [byte, 0, 0, 0])
    assert.deepEqual(hooked(d), ['tick', 'boostAuto', 'boostManual', 'send'])
  }
  for (const bad of ['both', 'walk,throttle', true, ['walk', 'throttle'], 3]) {
    assert.throws(() => cleanConfig({ ...defaultConfig(), drive: bad }), /walk assist or thumb throttle/)
    assert.throws(() => buildImages({ ...defaultConfig(), drive: bad } as unknown as MooffastConfig), /Unknown button setting/)
  }
})

test('shortcuts: the chosen actions and the stock top speeds are in the image', () => {
  const d = make((c) => { c.shortcuts = { boostDouble: 'flash', hornDouble: 'bell', boostTriple: 'bell', hornTriple: 'flash', limit: 'horn', limitOn: 'horn', sequence: ['boost', 'boost', 'horn', 'horn', 'horn'], swap: false } })
  assert.deepEqual([...d.subarray(at(CFG), at(CFG) + 4)], [0, 2, 1, 2])
  assert.deepEqual([0, 1, 2, 3].map((r) => d.readUInt16LE(at(CFG) + 4 + 2 * r)), [275, 320, 265, 380])
  assert.deepEqual([...d.subarray(at(CFG) + 12, at(CFG) + 14)], [1, 2])
  assert.deepEqual(hooked(d), ['tick', 'send', 'field'])
  assert.deepEqual(hooked(make((c) => { c.shortcuts.boostDouble = 'bell' })), ['tick'])
  for (const k of ['boostTriple', 'hornTriple'] as const) assert.deepEqual(hooked(make((c) => { c.shortcuts[k] = 'flash' })), ['tick'])
  assert.throws(() => cleanConfig({ shortcuts: { boostDouble: 'boost' } }), /double press boost/)
  assert.throws(() => cleanConfig({ shortcuts: { hornTriple: 'on' } }), /triple press horn/)
  assert.throws(() => cleanConfig({ shortcuts: { limit: 'both' } }), /four presses/)
})

test('shortcuts change nothing outside their own calls', () => {
  const d = make((c) => { c.drive = 'throttle'; c.shortcuts = { boostDouble: 'flash', hornDouble: 'flash', boostTriple: 'flash', hornTriple: 'flash', limit: 'boost', limitOn: 'horn', sequence: ['boost', 'boost', 'horn', 'horn', 'horn'], swap: true } })
  const allowed = new Set([HORN, BOOST, ...Object.values(SITES).flatMap((a) => [a, a + 1, a + 2, a + 3])])
  assert.deepEqual(changed(d).filter((a) => !allowed.has(a)), [])
  assert.equal(target(open, SITES.send), SEND); assert.equal(target(open, SITES.field), SEND)
})

test('a config saved before the triple press existed keeps its shortcuts', () => {
  const c = cleanConfig({ shortcuts: { boostDouble: 'flash', hornDouble: 'off', limit: 'horn', swap: true } })
  assert.deepEqual(c.shortcuts, { boostDouble: 'flash', hornDouble: 'off', boostTriple: 'off', hornTriple: 'off', limit: 'horn', limitOn: 'horn', sequence: ['boost', 'boost', 'horn', 'horn', 'horn'], swap: true })
})

test('swapped buttons: only the two pin numbers change', () => {
  const d = make((c) => { c.shortcuts.swap = true })
  assert.equal(d.length, open.length)
  assert.deepEqual(changed(d), [HORN, BOOST])
  assert.deepEqual([open[at(HORN)], open[at(BOOST)], d[at(HORN)], d[at(BOOST)]], [1, 2, 2, 1])
})

test('with the speed already restricted there is nothing to switch', () => {
  const a = make((c) => { c.restrict = true }), b = make((c) => { c.restrict = true; c.shortcuts.limit = 'boost' })
  assert.ok(a.equals(b))
})

test('the speed limit sequence is in the image, press by press', () => {
  const d = make((c) => { c.shortcuts.limit = 'sequence'; c.shortcuts.sequence = ['boost', 'boost', 'horn', 'horn', 'horn'] })
  assert.equal(d[at(CFG) + 3], 4)
  assert.equal(make((c) => { c.shortcuts.limit = 'sequence'; c.shortcuts.limitOn = 'boost' })[at(CFG) + 3], 3)
  assert.deepEqual([...d.subarray(at(CFG) + 12, at(CFG) + 16)], [0, 0, 5, 0b11100])
  assert.deepEqual(hooked(d), ['tick', 'send', 'field'])
  assert.deepEqual([...make((c) => { c.shortcuts.limit = 'horn' }).subarray(at(CFG) + 12, at(CFG) + 16)], [0, 0, 0, 0])
})
