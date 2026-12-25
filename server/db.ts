import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { BikeKeys } from './core/keys.ts'

export interface BikeRow {
  id: string
  name: string | null
  model: string | null
  serial: string | null
  firmware: string | null
  mainStamp: string | null
  motorware: string | null
  manual: number
  addedAt: number
  lastSeen: number | null
  patchedAt: number | null
  hasKeys: number
  keysHasMkey: number
  keysSource: string | null
  keysRejectedAt: number | null
  keysRejected: string | null
}

export interface InstallRow {
  id: number; bikeId: string; action: string; via: string; startedAt: number; finishedAt: number | null; ok: number | null; summary: string | null
}

export const normalizeMac = (s: string): string | null => {
  const hex = s.replace(/[^0-9a-fA-F]/g, '').toUpperCase()
  return hex.length === 12 ? hex.match(/../g)!.join(':') : null
}

export class Store {
  readonly db: DatabaseSync

  constructor(file: string) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true })
    this.db = new DatabaseSync(file)
    if (file !== ':memory:') try { fs.chmodSync(file, 0o600) } catch {}
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS bikes (
        id TEXT PRIMARY KEY, name TEXT, model TEXT, serial TEXT, firmware TEXT, main_stamp TEXT, motorware TEXT,
        manual INTEGER NOT NULL DEFAULT 0, added_at INTEGER NOT NULL, last_seen INTEGER, patched_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS keys (
        bike_id TEXT PRIMARY KEY REFERENCES bikes(id) ON DELETE CASCADE,
        user_key TEXT NOT NULL, user_key_id INTEGER NOT NULL, mkey TEXT NOT NULL, saved_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS installs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, bike_id TEXT NOT NULL, action TEXT NOT NULL, via TEXT NOT NULL,
        started_at INTEGER NOT NULL, finished_at INTEGER, ok INTEGER, summary TEXT, log TEXT
      );
      CREATE TABLE IF NOT EXISTS profiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, config TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS shift_profiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, points TEXT NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS checkups (
        id INTEGER PRIMARY KEY AUTOINCREMENT, bike_id TEXT NOT NULL, taken_at INTEGER NOT NULL, data TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, bike_id TEXT NOT NULL, line TEXT NOT NULL, ts INTEGER, captured INTEGER NOT NULL,
        UNIQUE (bike_id, line, ts)
      );
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      PRAGMA foreign_keys = ON;
    `)
    this.db.exec(`DELETE FROM logs WHERE ts IS NULL AND id NOT IN (SELECT MIN(id) FROM logs WHERE ts IS NULL GROUP BY bike_id, line);
      CREATE UNIQUE INDEX IF NOT EXISTS logs_dedupe ON logs (bike_id, line, IFNULL(ts, -1));`)
    for (const c of ['at INTEGER', 'day TEXT']) { try { this.db.exec(`ALTER TABLE logs ADD COLUMN ${c}`) } catch {} }
    this.db.exec('CREATE INDEX IF NOT EXISTS logs_day ON logs (bike_id, day)')
    const fix = this.db.prepare('UPDATE logs SET at = ?, day = ? WHERE id = ?')
    for (const r of this.db.prepare('SELECT id, line, ts, captured FROM logs WHERE at IS NULL').all() as any[]) {
      const at = lineTime(r.line, r.ts, r.captured); fix.run(at, localDay(at), r.id)
    }
    for (const c of ['config TEXT', 'installed_config TEXT', 'startup_sound TEXT']) {
      try { this.db.exec(`ALTER TABLE bikes ADD COLUMN ${c}`) } catch {}
    }
    for (const c of ['source TEXT', 'rejected_at INTEGER', 'rejected TEXT']) {
      try { this.db.exec(`ALTER TABLE keys ADD COLUMN ${c}`) } catch {}
    }
    this.db.prepare(`UPDATE installs SET ok = 0, finished_at = started_at, summary = 'Stopped: the station was closed'
      WHERE finished_at IS NULL`).run()
  }

  bikes(): BikeRow[] {
    return this.db.prepare(`
      SELECT b.id, b.name, b.model, b.serial, b.firmware, b.main_stamp AS mainStamp, b.motorware, b.manual,
             b.added_at AS addedAt, b.last_seen AS lastSeen, b.patched_at AS patchedAt,
             (k.bike_id IS NOT NULL) AS hasKeys, (k.mkey IS NOT NULL AND k.mkey <> '') AS keysHasMkey,
             k.source AS keysSource, k.rejected_at AS keysRejectedAt, k.rejected AS keysRejected
      FROM bikes b LEFT JOIN keys k ON k.bike_id = b.id
      ORDER BY COALESCE(b.last_seen, b.added_at) DESC`).all() as unknown as BikeRow[]
  }

  bike(id: string): BikeRow | null { return this.bikes().find((b) => b.id === id) ?? null }

  upsert(id: string, f: Partial<Pick<BikeRow, 'model' | 'serial' | 'firmware' | 'mainStamp' | 'motorware' | 'name' | 'patchedAt'>> & { manual?: boolean } = {}): void {
    const now = Date.now()
    this.db.prepare(`INSERT INTO bikes (id, name, model, serial, firmware, main_stamp, motorware, manual, added_at, last_seen, patched_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = COALESCE(excluded.name, bikes.name), model = COALESCE(excluded.model, bikes.model),
        serial = COALESCE(excluded.serial, bikes.serial), firmware = COALESCE(excluded.firmware, bikes.firmware),
        main_stamp = COALESCE(excluded.main_stamp, bikes.main_stamp), motorware = COALESCE(excluded.motorware, bikes.motorware),
        manual = MAX(bikes.manual, excluded.manual), last_seen = COALESCE(excluded.last_seen, bikes.last_seen),
        patched_at = COALESCE(excluded.patched_at, bikes.patched_at)`)
      .run(id, f.name ?? null, f.model ?? null, f.serial ?? null, f.firmware ?? null, f.mainStamp ?? null, f.motorware ?? null,
        f.manual ? 1 : 0, now, f.manual ? null : now, f.patchedAt ?? null)
  }

  rename(id: string, name: string | null): void { this.db.prepare('UPDATE bikes SET name = ? WHERE id = ?').run(name, id) }

  forget(id: string): void {
    this.db.prepare('DELETE FROM keys WHERE bike_id = ?').run(id)
    this.db.prepare('DELETE FROM checkups WHERE bike_id = ?').run(id)
    this.db.prepare('DELETE FROM logs WHERE bike_id = ?').run(id)
    this.db.prepare('DELETE FROM bikes WHERE id = ?').run(id)
  }

  saveKeys(id: string, k: BikeKeys, source: 'extracted' | 'manual' | 'account' = 'extracted'): void {
    this.upsert(id)
    this.db.prepare(`INSERT INTO keys (bike_id, user_key, user_key_id, mkey, saved_at, source, rejected_at, rejected)
      VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)
      ON CONFLICT(bike_id) DO UPDATE SET user_key = excluded.user_key, user_key_id = excluded.user_key_id,
        mkey = excluded.mkey, saved_at = excluded.saved_at, source = excluded.source, rejected_at = NULL, rejected = NULL`)
      .run(id, k.userKey.toLowerCase(), k.userKeyID, k.mkey.toLowerCase(), Date.now(), source)
  }

  rejectKeys(id: string, what: string): void {
    this.db.prepare('UPDATE keys SET rejected_at = ?, rejected = ? WHERE bike_id = ?').run(Date.now(), what, id)
  }

  deleteKeys(id: string): void { this.db.prepare('DELETE FROM keys WHERE bike_id = ?').run(id) }

  keys(id: string): BikeKeys | null {
    const r = this.db.prepare('SELECT user_key, user_key_id, mkey FROM keys WHERE bike_id = ?').get(id) as
      { user_key: string; user_key_id: number; mkey: string } | undefined
    return r ? { userKey: r.user_key, userKeyID: r.user_key_id, mkey: r.mkey, mac: id } : null
  }

  startInstall(bikeId: string, action: string, via: string): number {
    const r = this.db.prepare('INSERT INTO installs (bike_id, action, via, started_at) VALUES (?, ?, ?, ?)').run(bikeId, action, via, Date.now())
    return Number(r.lastInsertRowid)
  }

  finishInstall(id: number, ok: boolean, summary: string, log: string): void {
    this.db.prepare('UPDATE installs SET finished_at = ?, ok = ?, summary = ?, log = ? WHERE id = ?').run(Date.now(), ok ? 1 : 0, summary, log, id)
  }

  installs(bikeId: string, limit = 10): InstallRow[] {
    return this.db.prepare(`SELECT id, bike_id AS bikeId, action, via, started_at AS startedAt, finished_at AS finishedAt, ok, summary
      FROM installs WHERE bike_id = ? ORDER BY id DESC LIMIT ?`).all(bikeId, limit) as unknown as InstallRow[]
  }

  config(id: string): { draft: unknown | null; installed: unknown | null } {
    const r = this.db.prepare('SELECT config, installed_config FROM bikes WHERE id = ?').get(id) as { config: string | null; installed_config: string | null } | undefined
    const parse = (s: string | null | undefined): unknown | null => { try { return s ? JSON.parse(s) : null } catch { return null } }
    return { draft: parse(r?.config), installed: parse(r?.installed_config) }
  }
  saveConfig(id: string, c: unknown): void { this.upsert(id); this.db.prepare('UPDATE bikes SET config = ? WHERE id = ?').run(JSON.stringify(c), id) }
  lastSoc(bikeId: string, since: number): number | null {
    const r = this.db.prepare("SELECT line FROM logs WHERE bike_id = ? AND at >= ? AND line LIKE '%Set power state%SOC: %' AND line NOT LIKE '%SOC: -%' ORDER BY at DESC LIMIT 1")
      .get(bikeId, since) as { line: string } | undefined
    const m = r ? /SOC: (\d+) %/.exec(r.line) : null
    return m ? Number(m[1]) : null
  }

  startupSound(id: string): string | null {
    return (this.db.prepare('SELECT startup_sound FROM bikes WHERE id = ?').get(id) as { startup_sound: string | null } | undefined)?.startup_sound ?? null
  }
  setStartupSound(id: string, sha: string | null): void { this.db.prepare('UPDATE bikes SET startup_sound = ? WHERE id = ?').run(sha, id) }

  saveInstalledConfig(id: string, c: unknown | null): void {
    this.db.prepare('UPDATE bikes SET installed_config = ? WHERE id = ?').run(c === null ? null : JSON.stringify(c), id)
  }

  termsAccepted(): boolean { return this.db.prepare("SELECT 1 FROM settings WHERE key = 'terms'").get() !== undefined }
  acceptTerms(): void { this.db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('terms', ?)").run(new Date().toISOString()) }

  profiles(): { id: number; name: string; config: unknown; updatedAt: number }[] {
    return (this.db.prepare('SELECT id, name, config, updated_at AS updatedAt FROM profiles ORDER BY name COLLATE NOCASE').all() as any[])
      .map((r) => ({ ...r, config: JSON.parse(r.config) }))
  }
  saveProfile(name: string, c: unknown, id?: number): number {
    const now = Date.now()
    if (id) { this.db.prepare('UPDATE profiles SET name = ?, config = ?, updated_at = ? WHERE id = ?').run(name, JSON.stringify(c), now, id); return id }
    return Number(this.db.prepare('INSERT INTO profiles (name, config, created_at, updated_at) VALUES (?, ?, ?, ?)').run(name, JSON.stringify(c), now, now).lastInsertRowid)
  }
  deleteProfile(id: number): void { this.db.prepare('DELETE FROM profiles WHERE id = ?').run(id) }

  shiftProfiles(): { id: number; name: string; points: unknown; updatedAt: number }[] {
    return (this.db.prepare('SELECT id, name, points, updated_at AS updatedAt FROM shift_profiles ORDER BY name COLLATE NOCASE').all() as any[])
      .map((r) => ({ ...r, points: JSON.parse(r.points) }))
  }
  saveShiftProfile(name: string, points: unknown): number {
    const same = this.shiftProfiles().find((p) => p.name.toLowerCase() === name.toLowerCase())
    if (same) { this.db.prepare('UPDATE shift_profiles SET name = ?, points = ?, updated_at = ? WHERE id = ?').run(name, JSON.stringify(points), Date.now(), same.id); return same.id }
    return Number(this.db.prepare('INSERT INTO shift_profiles (name, points, updated_at) VALUES (?, ?, ?)').run(name, JSON.stringify(points), Date.now()).lastInsertRowid)
  }
  deleteShiftProfile(id: number): void { this.db.prepare('DELETE FROM shift_profiles WHERE id = ?').run(id) }

  addCheckup(bikeId: string, data: unknown): number {
    return Number(this.db.prepare('INSERT INTO checkups (bike_id, taken_at, data) VALUES (?, ?, ?)').run(bikeId, Date.now(), JSON.stringify(data)).lastInsertRowid)
  }
  checkups(bikeId: string): { id: number; takenAt: number; data: any }[] {
    return (this.db.prepare('SELECT id, taken_at AS takenAt, data FROM checkups WHERE bike_id = ? ORDER BY id DESC').all(bikeId) as any[])
      .map((r) => ({ ...r, data: JSON.parse(r.data) }))
  }
  updateCheckup(id: number, data: unknown): void { this.db.prepare('UPDATE checkups SET data = ? WHERE id = ?').run(JSON.stringify(data), id) }
  deleteCheckup(id: number): void { this.db.prepare('DELETE FROM checkups WHERE id = ?').run(id) }

  addLogs(bikeId: string, lines: { line: string; ts: number | null }[]): number {
    const st = this.db.prepare('INSERT OR IGNORE INTO logs (bike_id, line, ts, captured, at, day) VALUES (?, ?, ?, ?, ?, ?)')
    const now = Date.now()
    let n = 0
    for (const l of lines) { const at = lineTime(l.line, l.ts, now); n += Number(st.run(bikeId, l.line, l.ts, now, at, localDay(at)).changes) }
    return n
  }
  logDays(bikeId: string): { day: string; count: number; errors: number }[] {
    const rows = this.db.prepare('SELECT day, line FROM logs WHERE bike_id = ?').all(bikeId) as { day: string; line: string }[]
    const m = new Map<string, { day: string; count: number; errors: number }>()
    for (const r of rows) {
      const d = m.get(r.day) ?? { day: r.day, count: 0, errors: 0 }
      d.count++; if (isErrorLine(r.line)) d.errors++
      m.set(r.day, d)
    }
    return [...m.values()].sort((a, b) => b.day.localeCompare(a.day))
  }
  logs(bikeId: string, o: { day?: string | null; q?: string | null; order?: 'asc' | 'desc'; errors?: boolean; limit?: number } = {}): { id: number; at: number; text: string; bad: boolean }[] {
    const dir = o.order === 'asc' ? 'ASC' : 'DESC'
    const rows = this.db.prepare(`SELECT id, line, at FROM logs WHERE bike_id = ? AND (? IS NULL OR day = ?) AND (? IS NULL OR instr(lower(line), lower(?)) > 0)
      ORDER BY at ${dir}, id ${dir} LIMIT ?`).all(bikeId, o.day ?? null, o.day ?? null, o.q || null, o.q || null, o.limit ?? 20000) as any[]
    const out = rows.map((r) => ({ id: r.id, at: r.at, text: lineText(r.line), bad: isErrorLine(r.line) }))
    return o.errors ? out.filter((l) => l.bad) : out
  }
  recentErrors(bikeId: string, ms: number): number {
    const since = Date.now() - ms
    const rows = this.db.prepare('SELECT line FROM logs WHERE bike_id = ? AND (at >= ? OR captured >= ?)').all(bikeId, since, since) as { line: string }[]
    return rows.filter((r) => isErrorLine(r.line)).length
  }
  logCount(bikeId: string): number { return (this.db.prepare('SELECT COUNT(*) AS n FROM logs WHERE bike_id = ?').get(bikeId) as { n: number }).n }

  installLog(id: number): string | null {
    const r = this.db.prepare('SELECT log FROM installs WHERE id = ?').get(id) as { log: string | null } | undefined
    return r?.log ?? null
  }
}

export function isErrorLine(line: string): boolean {
  return /\berr(or)?\b|fail|fault/i.test(line) && !NORMAL.some((r) => r.test(line))
}

const NORMAL = [
  /SSP MOTOR msg not confirmed/i,
  /ERR Modbus Bat/i,
  /ERR dsp freeze/i,
  /error 0x0000|Motor error 0000|warning 0x0000|Error Flags: None/i,
]

export function lineTime(line: string, ts: number | null, captured: number): number {
  if (ts !== null) return ts * 1000
  const m = line.trim().match(/^(\d{2})\/(\d{2}):(\d{2}):(\d{2})\s/)
  if (!m) return captured
  const c = new Date(captured)
  const [dd, hh, mi, ss] = m.slice(1).map(Number)
  for (let back = 0; back < 3; back++) {
    const d = new Date(c.getFullYear(), c.getMonth() - back, dd, hh, mi, ss)
    if (d.getDate() === dd && d.getTime() <= captured + 120_000) return d.getTime()
  }
  return captured
}
const localDay = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const lineText = (line: string): string => line.trim().replace(/^\d{9,11}\s+/, '').replace(/^\d{2}\/\d{2}:\d{2}:\d{2}\s+/, '')
