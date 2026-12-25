import { BikeSession } from '../../../server/core/bike-session.ts'
import { fetchStock } from '../../../server/core/stock.ts'
import { Store } from '../../../server/db.ts'
import { demoBikes, FakeBle } from '../../../server/demo.ts'
import { BleManager, CableManager } from '../../../server/discovery.ts'
import { createStation } from '../../../server/station.ts'
import type { Backend, State } from '../api.ts'
import { chooseBike, hasBluetooth, isChosen, isLost, knownBikes, watchBikes } from './noble.ts'
import { choosePort, hasSerial } from './serial-port.ts'
import { steadyTimers } from './timers.ts'
import { viaRelay } from './vanmoof.ts'

const dismissed = (e: unknown): boolean => e instanceof DOMException && (e.name === 'NotFoundError' || e.name === 'AbortError')

export async function start(o: { demo: boolean; dbKey: string; stockUrl: string; ready: () => Promise<void> }): Promise<Backend> {
  steadyTimers()
  const store = new Store(o.dbKey)
  const fakes = o.demo ? demoBikes() : null
  if (fakes) BikeSession.openPort = (p) => fakes.get(p)!
  const cable = new CableManager(store, fakes ? () => [...fakes.keys()] : undefined)
  const ble = fakes ? new FakeBle() : new BleManager()
  if (ble instanceof BleManager) { ble.lost = isLost; watchBikes(() => ble.onChange?.()) }
  const station = createStation({ store, cable, ble, fakes, fetchStock: () => fetchStock(o.stockUrl), scanSeconds: o.demo ? 30 : 4, vanmoof: viaRelay, ready: o.ready })
  if (!o.demo) await knownBikes().catch(() => {})
  station.start()

  let wake: { release(): Promise<void> } | null = null
  const stayAwake = async (): Promise<void> => {
    if (station.busy() && !wake && !document.hidden) wake = await navigator.wakeLock?.request('screen').catch(() => null) ?? null
    else if (!station.busy() && wake) { const w = wake; wake = null; await w.release().catch(() => {}) }
  }
  station.watch(() => { void stayAwake() })
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { wake = null; void stayAwake() } })
  addEventListener('beforeunload', (e) => { if (station.busy()) e.preventDefault() })
  void navigator.storage?.persist?.().catch(() => false)

  const choose = async (url: string, body: any): Promise<boolean> => {
    const scan = url === '/api/ble/scan' && body?.on !== false
    const connect = url === '/api/ble/connect' && !isChosen(body?.bikeId ?? '')
    if (o.demo || !(scan || connect)) return true
    try { await chooseBike(); return true } catch (e) { if (dismissed(e)) return false; throw e }
  }

  return {
    serial: o.demo || hasSerial(),
    bluetooth: o.demo || hasBluetooth(),
    async addPort() { try { await choosePort() } catch (e) { if (!dismissed(e)) throw e } },
    async call(method, url, body) {
      if (method === 'POST' && !await choose(url, body)) return { ok: false }
      return structuredClone(await station.handle(method, url, body))
    },
    watch(f) {
      const send = (): void => f(structuredClone(station.state()) as State)
      send()
      return station.watch(send)
    },
  }
}
