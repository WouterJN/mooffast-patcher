import fs from 'node:fs'
import path from 'node:path'
import { attempt } from './async.ts'
import { sha256 } from './bytes.ts'
import { STOCK, stockDir } from './paths.ts'

export const STOCK_URL = 'https://archive.org/download/vmstockfw'
const TIMEOUT_MS = 30_000

const packs = Object.values(STOCK)
const good = (dir: string, p: (typeof packs)[number]): boolean => {
  try { return sha256(fs.readFileSync(path.join(dir, p.pack))) === p.packSha256 } catch { return false }
}

export const missingStock = (dir = stockDir): string[] => packs.filter((p) => !good(dir, p)).map((p) => p.pack)

let ready = false
export const stockReady = (): boolean => ready ||= missingStock().length === 0

async function download(url: string, dir: string, p: (typeof packs)[number]): Promise<void> {
  const r = await fetch(`${url}/${p.pack}`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!r.ok) throw new Error(`${p.pack}: HTTP ${r.status}`)
  const d = Buffer.from(await r.arrayBuffer())
  if (sha256(d) !== p.packSha256) throw new Error(`${p.pack}: the download doesn't match its SHA-256`)
  const to = path.join(dir, p.pack), part = `${to}.${process.pid}.part`
  fs.writeFileSync(part, d)
  fs.renameSync(part, to)
}

let running: Promise<string[]> | null = null
export function fetchStock(url = STOCK_URL, dir = stockDir): Promise<string[]> {
  if (dir !== stockDir) return fetchMissing(url, dir)
  return running ??= fetchMissing(url, dir).finally(() => { running = null })
}

async function fetchMissing(url: string, dir: string): Promise<string[]> {
  const want = packs.filter((p) => !good(dir, p))
  if (!want.length) return []
  fs.mkdirSync(dir, { recursive: true })
  await Promise.all(want.map((p) => attempt(download(url, dir, p))))
  return missingStock(dir)
}
