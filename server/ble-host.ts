import { errorText, sleep } from './core/async.ts'
import { BLEClient } from './core/ble-client.ts'
import type { BikeKeys } from './core/keys.ts'

type Req =
  | { op: 'scan'; on: boolean }
  | { op: 'info'; req: number; id: string; keys: BikeKeys }
  | { op: 'flash'; req: number; id: string; keys: BikeKeys; pack: string; plain?: boolean }
  | { op: 'log'; req: number; id: string; keys: BikeKeys }
  | { op: 'riding'; req: number; id: string; keys: BikeKeys; set?: { region?: number; shift?: number[]; power?: number[] } }

export function bleHost(send: (m: unknown) => void, scanSeconds = 3): (m: Req) => Promise<void> {
  const c = new BLEClient()
  let scanning = false
  let looping = false
  let waiting = 0
  let queue: Promise<unknown> = Promise.resolve()
  let scanRun: Promise<unknown> | null = null
  const seen = new Map<string, { id: string; name: string; rssi: number; lastSeen: number }>()

  c.onChange = () => send({ ev: 'state', poweredOn: c.poweredOn, phase: c.phase })

  async function scanLoop(): Promise<void> {
    if (looping) return
    looping = true
    while (scanning) {
      if (waiting) { await sleep(500); continue }
      try {
        scanRun = c.scan(scanSeconds)
        const found = (await scanRun) as Awaited<ReturnType<typeof c.scan>>
        scanRun = null
        const now = Date.now()
        for (const b of found) seen.set(b.id, { ...b, lastSeen: now })
        for (const [k, v] of seen) if (now - v.lastSeen > 15_000) seen.delete(k)
        send({ ev: 'found', bikes: [...seen.values()] })
      } catch (e) {
        scanRun = null
        send({ ev: 'error', error: errorText(e) })
        await sleep(3000)
      }
    }
    looping = false
  }

  function withBike<T>(id: string, keys: BikeKeys, f: () => Promise<T>): Promise<T> {
    waiting++
    const run = queue.then(() => useBike(id, keys, f)).finally(() => { waiting-- })
    queue = run.then(() => sleep(300), () => sleep(300))
    return run
  }

  async function useBike<T>(id: string, keys: BikeKeys, f: () => Promise<T>): Promise<T> {
    try {
      if (scanRun) await scanRun.catch(() => {})
      for (let i = 0; i < 3; i++) {
        try { await c.connect(id, keys); break } catch (e) {
          if (i === 2 || !errorText(e).includes('No bike found')) throw e
          await c.scan(4)
        }
      }
      await c.ensureAwake(id, keys)
      return await f()
    } finally { c.disconnect() }
  }

  const handle = async (m: Req): Promise<void> => {
    if (m.op === 'scan') {
      if (m.on && !scanning) { scanning = true; c.prepare(); void scanLoop() }
      if (!m.on) scanning = false
      send({ ev: 'scanning', on: scanning })
      return
    }
    try {
      if (m.op === 'info') {
        const info = await withBike(m.id, m.keys, () => c.readInfo())
        send({ ev: 'result', req: m.req, ok: true, data: info })
      } else if (m.op === 'log') {
        const r = await withBike(m.id, m.keys, () => c.readLog((p) => send({ ev: 'progress', req: m.req, p })))
        send({ ev: 'result', req: m.req, ok: true, data: r })
      } else if (m.op === 'riding') {
        const r = await withBike(m.id, m.keys, () => c.riding(m.set))
        send({ ev: 'result', req: m.req, ok: true, data: r })
      } else if (m.op === 'flash') {
        const pack = Buffer.from(m.pack, 'base64')
        const prog = (p: number): void => send({ ev: 'progress', req: m.req, p })
        await withBike(m.id, m.keys, () => m.plain ? c.flashPlaintext(pack, prog) : c.flashMainware(pack, prog))
        send({ ev: 'result', req: m.req, ok: true, data: null })
      }
    } catch (e) {
      send({ ev: 'result', req: m.req, ok: false, error: errorText(e) })
    }
  }

  send({ ev: 'ready' })
  return handle
}
