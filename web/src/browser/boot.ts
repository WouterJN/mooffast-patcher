import { Buffer } from 'buffer/'
import wasm from 'sql.js/dist/sql-wasm-browser.wasm?url'
import type { Backend } from '../api.ts'
import { put } from './fs.ts'
import { load } from './idb.ts'
import { prepareDatabase } from './sqlite.ts'

Object.assign(globalThis, { Buffer, process: { pid: 1, platform: 'browser', env: {} } })

const STOCK_URL = 'https://archive.org/cors/vmstockfw'
const FIRST = ['features.json', 'console/console.json', 'gears/gears.json', 'shortcuts/shortcuts.json', 'mooffast/mooffast_1.0.pck']
const LATER = ['keydump/keydump.bin', 'keydump/keydump.sym', 'mooffast/keyreader_2.4.01.pck', 'sounds/startup-mooffast.vmsound', 'sounds/startup-stock.vmsound']

async function fetchFile(name: string): Promise<void> {
  const r = await fetch(`${import.meta.env.BASE_URL}firmware/${name}`)
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`)
  put(`/firmware/${name}`, new Uint8Array(await r.arrayBuffer()))
}

function only(name: string, onWait: () => void): Promise<void> {
  return new Promise((resolve) => {
    const hold = (): Promise<void> => { resolve(); return new Promise(() => {}) }
    void navigator.locks.request(name, { ifAvailable: true }, (l) => {
      if (l) return hold()
      onWait()
      void navigator.locks.request(name, hold)
    })
  })
}

export async function boot(onWait: () => void): Promise<Backend> {
  const demo = new URLSearchParams(location.search).has('demo')
  const dbKey = demo ? 'demo.db' : 'mooffast.db'
  await only(dbKey, onWait)
  await Promise.all([prepareDatabase(dbKey, wasm), ...FIRST.map(fetchFile)])

  const { STOCK } = await import('../../../server/core/paths.ts')
  await Promise.all(Object.values(STOCK).map(async (s) => {
    const p = `/firmware/stock/${s.pack}`
    const d = await load(p).catch(() => null)
    if (d) put(p, d)
  }))
  const { start } = await import('./station.ts')
  let later: Promise<unknown> | null = null
  const ready = async (): Promise<void> => {
    later ??= Promise.all(LATER.map(fetchFile))
    try { await later } catch (e) { later = null; throw e }
  }
  void ready().catch(() => {})
  return start({ demo, dbKey, stockUrl: STOCK_URL, ready })
}
