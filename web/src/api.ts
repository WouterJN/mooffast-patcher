import { useEffect, useState } from 'react'
import { locale, t, tx } from './i18n.ts'

export type FirmwareState = 'mooffast' | 'stock' | 'custom' | 'unknown'
export type StepState = 'pending' | 'running' | 'done' | 'skipped' | 'failed'

export interface CableInfo {
  mac: string | null; serial: string | null; model: 'S3' | 'X3' | null; mainVersion: string | null; mainStamp: string | null
  motorware: string | null; motorIO: string | null; rsoc: number | null; region: string | null; bleware: string | null; firmware: FirmwareState
  mainKind?: 'stock' | 'patched' | null; motorKind?: 'stock' | 'patched' | null
  bleCompile?: string | null; bleKind?: 'stock' | 'keyreader' | 'other' | null
}
export interface CableBike { path: string; status: 'connecting' | 'asleep' | 'ready' | 'busy' | 'error'; message: string | null; bikeId: string | null; info: CableInfo | null }
export interface BleFound { id: string; name: string; rssi: number; lastSeen: number; mac: string | null }
export interface SavedBike {
  id: string; name: string | null; model: string | null; serial: string | null; firmware: FirmwareState | null; mainStamp: string | null
  motorware: string | null; manual: number; addedAt: number; lastSeen: number | null; patchedAt: number | null; hasKeys: number
  keysHasMkey: number
  keysSource: 'extracted' | 'manual' | 'account' | null; keysRejectedAt: number | null; keysRejected: string | null
}
export interface Step { title: string; state: StepState; detail: string | null }
export interface Check { label: string; ok: boolean | null; value: string }
export interface Job {
  id: string; bikeId: string; action: 'mooffast' | 'stock' | 'keys' | 'bleware'; via: 'cable' | 'bluetooth'; steps: Step[]; progress: number | null
  prompt: { kind: 'power-on' | 'choose-bike'; text: string } | null; running: boolean; ok: boolean | null; error: string | null; canCancel: boolean
  checks: Check[]; startedAt: number; finishedAt: number | null; log: string[]
}
export interface State {
  demo: boolean
  terms: boolean
  stockMissing: boolean
  cable: CableBike[]
  ble: { status: 'off' | 'starting' | 'ready' | 'unavailable'; scanning: boolean; scanUntil: number | null; message: string | null; found: BleFound[]; connecting: string | null }
  saved: SavedBike[]
  jobs: Job[]
}
export interface Patch {
  version: string; motorware: string
  levels: { level: number; pct: number; capKmh: number }[]
  usCurves: { level: number; points: { kmh: number; pct: number }[] }[]
  features: { icon: 'gauge' | 'curve' | 'motor' | 'light'; title: string; text: string }[]
}

export interface Backend {
  serial: boolean
  bluetooth: boolean
  addPort(): Promise<void>
  call(method: string, url: string, body?: unknown): Promise<unknown>
  watch(f: (s: State) => void): () => void
}
export const WEB = import.meta.env.MODE === 'web'
export let backend: Backend | null = null
export const setBackend = (b: Backend): void => { backend = b }

export function useStation(): { state: State | null; online: boolean } {
  const [state, setState] = useState<State | null>(null)
  const [online, setOnline] = useState(true)
  useEffect(() => {
    if (backend) return backend.watch(setState)
    let es: EventSource | null = null
    let retry: number | undefined
    const open = (): void => {
      es = new EventSource('/api/events')
      es.onmessage = (e) => { setState(JSON.parse(e.data)); setOnline(true) }
      es.onerror = () => { setOnline(false); es?.close(); retry = window.setTimeout(open, 1500) }
    }
    open()
    return () => { es?.close(); window.clearTimeout(retry) }
  }, [])
  return { state, online }
}

export function usePatch(): Patch | null {
  const [p, setP] = useState<Patch | null>(null)
  useEffect(() => { void api<Patch>('GET', '/api/patch').then(setP) }, [])
  return p
}

export async function api<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  if (backend) {
    try { return await backend.call(method, url, body) as T } catch (e) { throw new Error(tx((e as Error).message)) }
  }
  const r = await fetch(url, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(tx(j.error ?? r.statusText))
  return j as T
}

export const jobLog = async (id: string): Promise<string> =>
  backend ? await backend.call('GET', `/api/jobs/${id}/log`) as string : (await fetch(`/api/jobs/${id}/log`)).text()

export function saveText(name: string, text: string, type = 'text/plain'): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type }))
  a.download = name; a.click(); URL.revokeObjectURL(a.href)
}

export interface BikeEntry {
  id: string
  name: string
  model: string | null
  cable: CableBike | null
  ble: BleFound | null
  saved: SavedBike | null
  firmware: FirmwareState
  job: Job | null
}

export function sortBikes(list: BikeEntry[]): BikeEntry[] {
  const rank = (b: BikeEntry): number => (b.cable ? 0 : b.ble ? 1 : 2)
  return [...list].sort((a, b) => rank(a) - rank(b)
    || (a.ble && b.ble ? b.ble.rssi - a.ble.rssi : 0)
    || (b.saved?.lastSeen ?? 0) - (a.saved?.lastSeen ?? 0)
    || a.name.localeCompare(b.name))
}

export const shortMac = (mac: string): string => mac.replace(/:/g, '')
export const defaultName = (mac: string, model: string | null): string => `${model === 'X3' ? 'EX3' : 'ES3'}-${shortMac(mac)}`

export function bikeEntries(s: State): BikeEntry[] {
  const out = new Map<string, BikeEntry>()
  const get = (id: string, model: string | null): BikeEntry => {
    let e = out.get(id)
    if (!e) { e = { id, name: defaultName(id, model), model, cable: null, ble: null, saved: null, firmware: 'unknown', job: null }; out.set(id, e) }
    return e
  }
  for (const b of s.saved) {
    const e = get(b.id, b.model); e.saved = b; e.firmware = b.firmware ?? 'unknown'
    if (b.name) e.name = b.name
  }
  for (const c of s.cable) {
    if (!c.bikeId) continue
    const e = get(c.bikeId, c.info?.model ?? null)
    e.cable = c
    if (c.info) { e.firmware = c.info.firmware; e.model = c.info.model ?? e.model }
  }
  for (const f of s.ble.found) {
    if (!f.mac) continue
    const e = get(f.mac, f.name.startsWith('EX3') ? 'X3' : null)
    e.ble = f
  }
  for (const j of s.jobs) { const e = out.get(j.bikeId); if (e && (!e.job || j.running)) e.job = j }
  return [...out.values()]
}

export const firmwareLabel = (f: FirmwareState, version = ''): string =>
  f === 'mooffast' ? 'Mooffast' : f === 'stock' ? t('Stock') : f === 'custom' ? t('Custom') : t('Unknown')

export const when = (ms: number): string =>
  new Date(ms).toLocaleString(locale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export function ago(ms: number | null): string {
  if (!ms) return ''
  const s = (Date.now() - ms) / 1000
  if (s < 60) return t('just now')
  if (s < 3600) return t('{n} min ago', { n: Math.round(s / 60) })
  if (s < 86400) return t('{n} h ago', { n: Math.round(s / 3600) })
  return new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'short' })
}
