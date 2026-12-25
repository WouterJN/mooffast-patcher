import { attempt, errorText, sleep } from './core/async.ts'
import { importVanMoofAccount, type Send } from './core/account.ts'
import { ConsoleParser } from './core/console-parser.ts'
import { stockReady } from './core/stock.ts'
import { BleInstallJob } from './ble-job.ts'
import { normalizeMac, type Store } from './db.ts'
import type { FakeBike, FakeBle } from './demo.ts'
import { type BleBridge, type BleManager, type CableManager, logEntry, publicInfo } from './discovery.ts'
import { type Action, CableInstallJob, type Job } from './install-job.ts'
import { readCheckup } from './checkup.ts'
import { applyCable, cleanPower, cleanShift, type Power, readCable, REGION_NUMBER, REGIONS, regionFromNumber, type Riding, type RidingRegion, type ShiftPoints } from './riding.ts'
import { cleanConfig, defaultConfig, isDefault, type MooffastConfig, mooffastImages, patchSummary, REMOVABLE_GEARS, STOCK_PEDAL, PEDAL_RANGE, PEDAL_WINDOWS } from './mooffast.ts'

export class HttpError extends Error { readonly code: number; constructor(code: number, msg: string) { super(msg); this.code = code } }

export interface StationOptions {
  store: Store
  cable: CableManager
  ble: BleManager | FakeBle
  fakes?: Map<string, FakeBike> | null
  fetchStock: () => Promise<string[]>
  scanSeconds?: number
  vanmoof?: Send
  ready?: () => Promise<void>
}

export function createStation(o: StationOptions) {
  const { store, cable, ble } = o
  const fakes = o.fakes ?? null
  const demo = fakes !== null
  const jobs = new Map<string, Job>()

  let accepted = store.termsAccepted()
  let stockFailed = false
  async function getStock(): Promise<boolean> {
    if (stockReady()) return true
    const missing = await o.fetchStock()
    stockFailed = missing.length > 0
    if (stockFailed) console.error(`stock firmware missing: ${missing.join(', ')}`)
    push()
    return !stockFailed
  }
  async function needStock(action: string | null, c: MooffastConfig): Promise<void> {
    const needed = action === 'stock' || action === 'bleware' || (action !== 'keys' && !isDefault(c))
    if (needed && !await getStock()) throw new HttpError(409, 'The stock firmware is missing')
  }

  function state() {
    const bikes = [...cable.bikes.values()].map((b) => ({
      path: b.path, status: b.status, message: b.message, bikeId: b.bikeId,
      info: b.bikeId ? publicInfo(b.session.info, b.soc ?? store.lastSoc(b.bikeId, Date.now() - 30 * 60_000)) : null,
    }))
    return {
      demo,
      terms: demo || accepted,
      stockMissing: stockFailed && !stockReady(),
      cable: bikes,
      ble: {
        status: ble.status, scanning: ble.scanning, message: ble.message, found: ble.found, scanUntil: ble.scanning && manualScan() ? scanUntil : null,
        connecting: hold && connectingTo(hold) ? hold.bikeId : null,
      },
      saved: store.bikes(),
      jobs: [...jobs.values()].map((j) => j.snapshot()),
    }
  }

  const scanSeconds = o.scanSeconds ?? 30
  let scanUntil: number | null = null
  let scanTimer: ReturnType<typeof setTimeout> | null = null
  function scan(on: boolean): void {
    if (scanTimer) { clearTimeout(scanTimer); scanTimer = null }
    scanUntil = on ? Date.now() + scanSeconds * 1000 : null
    if (on) scanTimer = setTimeout(() => scan(false), scanSeconds * 1000)
    applyScan()
    push()
  }
  const manualScan = (): boolean => scanUntil !== null && Date.now() < scanUntil

  type Hold = { bikeId: string; until: number; connectUntil: number | null; lastSeen: number }
  let hold: Hold | null = null
  const HOLD_SECONDS = 45, CONNECT_SECONDS = 30, KEEP_LOOKING_SECONDS = 120
  const seenAt = (id: string): number => ble.found.find((f) => f.mac === id)?.lastSeen ?? 0
  const connectingTo = (h: Hold): boolean => h.connectUntil !== null && Date.now() < h.connectUntil && !ble.found.some((f) => f.mac === h.bikeId)
  function applyScan(): void {
    const now = Date.now()
    if (hold && now > hold.until) hold = null
    if (hold) hold.lastSeen = Math.max(hold.lastSeen, seenAt(hold.bikeId))
    if (hold && hold.connectUntil !== null && !connectingTo(hold)) hold.connectUntil = null
    const installing = [...jobs.values()].some((j) => j.running)
    const keep = !!hold && !installing && (hold.connectUntil !== null || now - hold.lastSeen < KEEP_LOOKING_SECONDS * 1000)
    const want = manualScan() || keep
    if (want !== ble.scanning && ble.status !== 'unavailable') ble.scan(want)
  }
  const holdTimer = setInterval(() => { const was = hold?.connectUntil ?? null; applyScan(); if ((hold?.connectUntil ?? null) !== was) push() }, 2000)

  const watchers = new Set<() => void>()
  let pending: ReturnType<typeof setTimeout> | null = null
  function push(): void {
    if (pending) return
    pending = setTimeout(() => {
      pending = null
      for (const f of watchers) f()
    }, 80)
  }
  cable.onChange = push
  cable.onLogDue = (c) => {
    if (c.logRead || !c.bikeId) return
    c.logRead = true
    const id = c.bikeId
    setTimeout(() => { void readStoredLog(id).catch(() => { c.logRead = false }) }, 1500)
  }
  async function readStoredLog(id: string): Promise<{ read: number; added: number; via: 'cable' | 'bluetooth' }> {
    const c = cable.byBike(id)
    if (c && (c.status === 'ready' || c.status === 'busy')) {
      const lines = (await withCable(id, (x) => x.session.pullLog())).flatMap((l) => logEntry(l.line, l.ts) ?? [])
      const added = store.addLogs(id, lines)
      push()
      return { read: lines.length, added, via: 'cable' }
    }
    const found = ble.found.find((f) => f.mac === id)
    const keys = store.keys(id)
    if (!found || !keys) throw new HttpError(409, !keys ? 'Connect the bike over the debug port: its keys aren\'t saved yet' : 'Connect the bike over the debug port, or over Bluetooth')
    if ([...jobs.values()].some((j) => j.running && j.bikeId === id)) throw new HttpError(409, 'An install is running on this bike')
    const r = await (ble as BleBridge).log(found.id, keys)
    if (!r.size && !r.mode) throw new HttpError(409, 'Bluetooth logging is off on this bike: install the Mooffast Patch (it switches it on), or read the log over the debug port')
    const lines = ConsoleParser.logLines(r.text).flatMap((l) => logEntry(l.line, l.ts) ?? [])
    const added = store.addLogs(id, lines)
    push()
    return { read: lines.length, added, via: 'bluetooth' }
  }
  ble.onChange = push

  function startJob(body: any): Job {
    const bikeId = normalizeMac(String(body.bikeId ?? ''))
    if (!bikeId) throw new HttpError(400, 'bikeId missing')
    const action: Action = body.action === 'stock' ? 'stock' : body.action === 'keys' ? 'keys' : body.action === 'bleware' ? 'bleware' : 'mooffast'
    for (const j of jobs.values()) if (j.bikeId === bikeId && j.running) throw new HttpError(409, 'This bike is already being installed')
    let job: Job
    if (body.via === 'bluetooth') {
      if (action === 'keys') throw new HttpError(409, 'Keys can only be extracted over the debug port')
      if (action === 'bleware') throw new HttpError(409, 'The Bluetooth firmware can only be restored over the debug port')
      const found = ble.found.find((f) => f.mac === bikeId)
      if (!found) throw new HttpError(409, 'The bike isn\'t nearby over Bluetooth: scan first')
      if (!store.keys(bikeId)) throw new HttpError(409, 'No key saved for this bike: read it over the debug port, or sign in with your VanMoof account')
      job = new BleInstallJob(ble as BleBridge, store, bikeId, found.id, action, demo ? 18 : 140, bikeConfig(bikeId))
      if (demo) (job as BleInstallJob).settleSeconds = 4
    } else {
      const c = cable.byBike(bikeId)
      if (!c || c.status !== 'ready') throw new HttpError(409, 'Connect a UART adapter to the bike\'s debug port and wake the bike')
      const region = body.region === 'EU' || body.region === 'US' ? body.region : null
      job = new CableInstallJob(c.session, store, bikeId, action, { region, restoreBluetooth: body.restoreBluetooth === true, idle: () => cable.idle(c), config: bikeConfig(bikeId) })
      cable.setBusy(c, true)
      const prev = job.onChange
      job.onChange = () => { prev?.(); push() }
      void job.run().finally(() => cable.setBusy(c, false))
    }
    if (!job.running) {
      job.onChange = push
      void job.run()
    }
    for (const [k, j] of jobs) if (j.bikeId === bikeId && !j.running && j !== job) jobs.delete(k)
    jobs.set(job.id, job)
    push()
    return job
  }

  function bikeConfig(id: string) {
    const d = store.config(id).draft
    try { return d ? cleanConfig(d) : defaultConfig() } catch { return defaultConfig() }
  }

  function installedConfig(id: string) {
    const c = store.config(id).installed
    try { return c ? cleanConfig(c) : null } catch { return null }
  }

  async function riding(id: string, set: { region?: RidingRegion; shift?: ShiftPoints; power?: Power }): Promise<Riding> {
    const write = set.region != null || set.shift != null || set.power != null
    const c = cable.byBike(id)
    if (c && (c.status === 'ready' || c.status === 'busy')) {
      const r = await withCable(id, (x) => write ? applyCable(x.session, set) : readCable(x.session))
      if (set.region) { await attempt(cable.refresh(c.path)); push() }
      return r
    }
    const found = ble.found.find((f) => f.mac === id)
    const keys = store.keys(id)
    if (!found || !keys) {
      throw new HttpError(409, !keys ? 'Connect the bike over the debug port and wake it' : 'Connect the bike over the debug port, or scan for it over Bluetooth')
    }
    if ([...jobs.values()].some((j) => j.running && j.bikeId === id)) throw new HttpError(409, 'An install is running on this bike')
    const r = await (ble as BleBridge).riding(found.id, keys, write ? { region: set.region ? REGION_NUMBER[set.region] : undefined, shift: set.shift ? [...set.shift.up, ...set.shift.down] : undefined,
      power: set.power ? [set.power.level, set.power.rideChange ? 1 : 0] : undefined } : undefined)
    const region = regionFromNumber(r.region)
    const shift = r.shift.length === 6 ? { up: r.shift.slice(0, 3), down: r.shift.slice(3) } as ShiftPoints : null
    if (set.region && region !== set.region) throw new HttpError(409, `The bike stayed in region ${region ?? '?'}`)
    if (set.shift && JSON.stringify(shift) !== JSON.stringify(set.shift)) throw new HttpError(409, 'The bike reports other shift points than were sent')
    const power = r.power?.length === 2 && r.power[0] <= 4 ? { level: r.power[0], rideChange: r.power[1] === 1 } : null
    if (set.power && JSON.stringify(power) !== JSON.stringify(set.power)) throw new HttpError(409, 'The bike reports another assist setting than was sent')
    return { region, shift, power, via: 'bluetooth' }
  }

  async function withCable<T>(id: string, f: (c: NonNullable<ReturnType<typeof cable.byBike>>) => Promise<T>): Promise<T> {
    const c = cable.byBike(id)
    for (;;) {
      if ([...jobs.values()].some((j) => j.running && j.bikeId === id)) throw new HttpError(409, 'An install is running on this bike')
      if (!c || (c.status !== 'ready' && c.status !== 'busy')) throw new HttpError(409, 'Connect the bike over the debug port and wake it')
      if (c.status === 'ready') { await cable.idle(c); if (cable.byBike(id)?.status === 'ready') break }
      await sleep(200)
    }
    cable.setBusy(c, true)
    try { return await f(c) } finally { cable.setBusy(c, false) }
  }

  const cleanOr400 = (j: unknown) => { try { return cleanConfig(j) } catch (e) { throw new HttpError(400, errorText(e)) } }

  async function handle(m: string, url: string, b: any = {}): Promise<unknown> {
    const parts = url.split('?')[0].split('/').filter(Boolean).slice(1)
    if (m === 'GET' && parts[0] === 'state') return state()
    if (m === 'GET' && parts[0] === 'patch') return patchSummary()
    if (m === 'POST' && parts[0] === 'terms') { store.acceptTerms(); accepted = true; push(); return { ok: true } }
    if (m === 'GET' && parts[0] === 'config' && parts[1] === 'default') {
      return { config: defaultConfig(), removableGears: REMOVABLE_GEARS, stockPedal: STOCK_PEDAL, pedalRange: PEDAL_RANGE, pedalWindows: PEDAL_WINDOWS }
    }
    if (parts[0] === 'profiles') {
      if (m === 'GET' && !parts[1]) return store.profiles().flatMap((p) => { try { return [{ ...p, config: cleanConfig(p.config) }] } catch { return [] } })
      const checked = (p: any) => {
        const name = String(p?.name ?? '').trim().slice(0, 40)
        if (!name) throw new HttpError(400, 'Give the profile a name')
        return { name, config: cleanOr400(p.config) }
      }
      const save = (p: { name: string; config: unknown }) =>
        store.saveProfile(p.name, p.config, store.profiles().find((x) => x.name.toLowerCase() === p.name.toLowerCase())?.id)
      if (m === 'POST' && !parts[1]) return { id: save(checked(b)) }
      if (m === 'POST' && parts[1] === 'import') {
        const list = (Array.isArray(b.profiles) ? b.profiles : []).map(checked)
        return { ids: list.map(save) }
      }
      const pid = Number(parts[1])
      if (m === 'DELETE' && pid) { store.deleteProfile(pid); return { ok: true } }
    }
    if (parts[0] === 'shift-profiles') {
      if (m === 'GET' && !parts[1]) return store.shiftProfiles()
      if (m === 'POST' && !parts[1]) {
        const name = String(b.name ?? '').trim().slice(0, 40)
        if (!name) throw new HttpError(400, 'Give the profile a name')
        let points
        try { points = cleanShift(b.points) } catch (e) { throw new HttpError(400, errorText(e)) }
        return { id: store.saveShiftProfile(name, points) }
      }
      const pid = Number(parts[1])
      if (m === 'DELETE' && pid) { store.deleteShiftProfile(pid); return { ok: true } }
    }
    if (m === 'POST' && parts[0] === 'ble' && (parts[1] === 'hold' || parts[1] === 'connect')) {
      const id = typeof b.bikeId === 'string' ? b.bikeId : null
      const connect = parts[1] === 'connect'
      const prev: Hold | null = hold
      hold = !id ? null : {
        bikeId: id, until: Date.now() + HOLD_SECONDS * 1000,
        connectUntil: connect ? Date.now() + CONNECT_SECONDS * 1000 : prev && prev.bikeId === id ? prev.connectUntil : null,
        lastSeen: prev && prev.bikeId === id ? prev.lastSeen : 0,
      }
      applyScan(); push()
      return { ok: true }
    }
    if (m === 'POST' && parts[0] === 'ble' && parts[1] === 'scan') {
      scan(b.on !== false); return { ok: true }
    }
    if (m === 'POST' && parts[0] === 'vanmoof' && parts[1] === 'import') {
      const email = String(b.email ?? '').trim()
      const password = String(b.password ?? '')
      if (!email || !password) throw new HttpError(400, 'Enter your VanMoof email and password')
      const want = normalizeMac(String(b.bikeId ?? ''))
      const account = await importVanMoofAccount(email, password, o.vanmoof).catch((e) => {
        const msg = errorText(e)
        throw new HttpError(/reach the VanMoof servers|answered with an error/.test(msg) ? 502 : 401, msg)
      })
      for (const a of account) store.saveKeys(a.mac, { userKey: a.userKey, userKeyID: a.userKeyID, mkey: store.keys(a.mac)?.mkey ?? '', mac: a.mac }, 'account')
      push()
      const bikes = account.map((a) => ({ mac: a.mac, name: a.name, frame: a.frame }))
      return { bikes, matched: want ? account.some((a) => a.mac === want) : null }
    }
    if (parts[0] === 'bikes') {
      const id = parts[1] ? normalizeMac(parts[1]) : null
      if (m === 'POST' && !parts[1]) {
        const mac = normalizeMac(String(b.mac ?? ''))
        if (!mac) throw new HttpError(400, 'Enter the bike\'s MAC address (12 hex digits)')
        store.upsert(mac, { name: b.name ? String(b.name).slice(0, 40) : null, manual: true })
        push(); return store.bike(mac)
      }
      if (!id) throw new HttpError(404, 'unknown bike')
      if (m === 'PATCH') { store.rename(id, b.name ? String(b.name).slice(0, 40) : null); push(); return store.bike(id) }
      if (m === 'DELETE' && parts.length === 2) { store.forget(id); const fc = cable.byBike(id); if (fc) fc.logRead = false; push(); return { ok: true } }
      if (m === 'POST' && parts[2] === 'save') {
        const c = cable.byBike(id)
        const i = c?.session.info
        store.upsert(id, { model: i ? publicInfo(i).model : null, serial: i?.serial ?? null })
        if (c) cable.flushLog(c)
        push(); return store.bike(id)
      }
      if (m === 'POST' && parts[2] === 'refresh') { const c = cable.byBike(id); if (c) await cable.refresh(c.path); return { ok: true } }
      if (m === 'GET' && parts[2] === 'installs') return store.installs(id)
      if (parts[2] === 'riding' && (m === 'GET' || m === 'POST')) {
        let set: { region?: RidingRegion; shift?: ShiftPoints; power?: Power } = {}
        if (m === 'POST') {
          if (b.region != null) {
            if (!REGIONS.includes(b.region)) throw new HttpError(400, 'Region is EU, US or JP')
            set.region = b.region
          }
          if (b.shift != null) { try { set.shift = cleanShift(b.shift) } catch (e) { throw new HttpError(400, errorText(e)) } }
          if (b.power != null) { try { set.power = cleanPower(b.power) } catch (e) { throw new HttpError(400, errorText(e)) } }
        }
        return await riding(id, set)
      }
      if (m === 'GET' && parts[2] === 'checkups') return store.checkups(id)
      if (m === 'DELETE' && parts[2] === 'checkups' && parts[3]) { store.deleteCheckup(Number(parts[3])); return { ok: true } }
      if (m === 'POST' && parts[2] === 'checkups') {
        const data = await withCable(id, (c) => readCheckup(c.session))
        const cid = store.addCheckup(id, data)
        return { id: cid, takenAt: Date.now(), data }
      }
      if (m === 'POST' && parts[2] === 'logclr') {
        const r = await withCable(id, async (c) => {
          const saved = store.addLogs(id, (await c.session.pullLog()).flatMap((l) => logEntry(l.line, l.ts) ?? []))
          await c.session.run('logclr 6', ['Log cleared'], 6)
          return { saved }
        })
        push()
        return { ok: true, ...r }
      }
      if (m === 'GET' && parts[2] === 'errors') return { recent: store.recentErrors(id, 5 * 60_000) }
      if (m === 'GET' && parts[2] === 'logs' && parts[3] === 'days') return { days: store.logDays(id), count: store.logCount(id) }
      if (m === 'GET' && parts[2] === 'logs') {
        const qs = new URL(url, 'http://x').searchParams
        const lines = store.logs(id, { day: qs.get('day'), q: qs.get('q'), order: qs.get('order') === 'asc' ? 'asc' : 'desc', errors: qs.get('errors') === '1' })
        return { lines }
      }
      if (m === 'POST' && parts[2] === 'logs') {
        const r = await readStoredLog(id)
        return { ...r, count: store.logCount(id) }
      }
      if (m === 'GET' && parts[2] === 'config') {
        return { config: bikeConfig(id), installed: installedConfig(id) }
      }
      if (m === 'PUT' && parts[2] === 'config') {
        const c = cleanOr400(b.config)
        await needStock(null, c)
        try { mooffastImages(c) } catch (e) { throw new HttpError(400, `This config can't be built: ${errorText(e)}`) }
        store.saveConfig(id, c)
        return { config: c, installed: installedConfig(id) }
      }
      if (m === 'GET' && parts[2] === 'keys') {
        const k = store.keys(id)
        if (!k) throw new HttpError(404, 'No keys saved for this bike')
        return { ukey: k.userKey.toUpperCase(), mkey: k.mkey.toUpperCase() }
      }
      if (m === 'DELETE' && parts[2] === 'keys') { store.deleteKeys(id); push(); return { ok: true } }
      if (m === 'PUT' && parts[2] === 'keys') {
        const clean = (v: unknown): string => String(v ?? '').replace(/[\s:-]/g, '').toLowerCase()
        const ukey = clean(b.ukey), mkey = clean(b.mkey)
        if (!/^[0-9a-f]{32}$/.test(ukey)) throw new HttpError(400, 'UKEY must be 32 hex characters')
        if (mkey && !/^[0-9a-f]{32}$/.test(mkey)) throw new HttpError(400, 'MKEY must be 32 hex characters, or left empty')
        store.saveKeys(id, { userKey: ukey, userKeyID: 1, mkey, mac: id }, 'manual')
        push(); return { ok: true }
      }
    }
    if (parts[0] === 'jobs') {
      if (m === 'POST' && !parts[1]) {
        await needStock(String(b.action ?? ''), bikeConfig(normalizeMac(String(b.bikeId ?? '')) ?? ''))
        await o.ready?.()
        const j = startJob(b)
        return j.snapshot()
      }
      const j = parts[1] ? jobs.get(parts[1]) : undefined
      if (!j) throw new HttpError(404, 'unknown job')
      if (m === 'POST' && parts[2] === 'cancel') { const ok = j.cancel(); push(); if (!ok) throw new HttpError(409, 'too late to cancel'); return { ok } }
      if (m === 'DELETE') { if (j.running) throw new HttpError(409, 'still running'); jobs.delete(j.id); push(); return { ok: true } }
      if (m === 'GET' && parts[2] === 'log') return j.fullLog()
    }
    if (m === 'POST' && parts[0] === 'demo' && demo && parts[1] === 'unplug') {
      const f = fakes!.get(String(b.path)); if (f) { fakes!.delete(f.path); f.unplug() }
      return { ok: true }
    }
    throw new HttpError(404, 'not found')
  }

  return {
    state, handle, getStock,
    watch(f: () => void): () => void { watchers.add(f); return () => { watchers.delete(f) } },
    busy: (): boolean => [...jobs.values()].some((j) => j.running),
    start(): void { cable.start(); void getStock() },
    stop(): void { clearInterval(holdTimer); cable.stop(); ble.stop() },
  }
}
