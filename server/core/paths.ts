import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sha256 } from './bytes.ts'
import { Ware } from './ware.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
export const repoRoot = path.resolve(here, '..', '..')
export const featuresPath = path.join(repoRoot, 'firmware', 'features.json')
export const keydumpDir = path.join(repoRoot, 'firmware', 'keydump')
export const mooffastDir = path.join(repoRoot, 'firmware', 'mooffast')

export const stockDir = path.join(repoRoot, 'firmware', 'stock')

export const STOCK: Record<'mainware' | 'motorware' | 'bleware', { pack: string; packSha256: string; sha256: string }> = {
  mainware: { pack: 'mainware_1.9.3_stock.pck', packSha256: 'bfebcb4c68f35bb09bb4548d4642a287fe10acaa75c431eb3dca3c35f2cce0c6', sha256: 'c6fc600f0bd30269c0e87813fbd9f0a12a99e6d2b4510bdccf96fab584aa5dcc' },
  motorware: { pack: 'motorware_S.0.00.22_stock.pck', packSha256: '1b396496bd07b874ebcff5b5f765c8fe6617c4d59ab693101c17e51c251c640f', sha256: 'f67d8f7285b4b10e9b189795584d67128d8a1619920c31c14d0267c0ca24dc24' },
  bleware: { pack: 'bleware_2.4.01_stock.pck', packSha256: 'a32dd5fa64fd44e00384a30a8447d5d810d0af79eb49f1fc1fa00827c8eaa935', sha256: '89ad38f4213b375f59dd002c7e1174ac1de1086680262d91c6cbf14691ff20a2' },
}

export const BASELINE = {
  patch: { pack: 'mooffast_1.0.pck', sha256: '84b84ba8afae663e20adaec6870979467d7db1c6b8a14e5eda35f1dfae2363c2' },
  keyreader: { pack: 'keyreader_2.4.01.pck', sha256: '70691f85b368e99aa5c745016963e8097f125da0a8920023a843e30445f1aa95' },
}

export function baselinePack(kind: keyof typeof BASELINE): Buffer {
  const b = BASELINE[kind]
  const d = fs.readFileSync(path.join(mooffastDir, b.pack))
  if (sha256(d) !== b.sha256) throw new Error(`${b.pack}: doesn't match its SHA-256`)
  return d
}

const SOUNDS = {
  mooffast: { file: 'startup-mooffast.vmsound', sha256: '8e13ebfdec03a9035aebfbda09c24139fe2493899fcafe7cc0cca9229a2f0ffe' },
  stock: { file: 'startup-stock.vmsound', sha256: '0822233be159950ad2e075d23bc7cb3ebbccd919f862d8c950b02ba1f3534567' },
}

export function startupSound(kind: keyof typeof SOUNDS): Buffer {
  const s = SOUNDS[kind]
  const p = path.join(repoRoot, 'firmware', 'sounds', s.file)
  if (!fs.existsSync(p)) throw new Error(`missing ${path.relative(repoRoot, p)}`)
  const d = fs.readFileSync(p)
  if (sha256(d) !== s.sha256) throw new Error(`${s.file}: doesn't match its SHA-256`)
  return d
}

export function stockImage(kind: keyof typeof STOCK): Buffer {
  const s = STOCK[kind]
  const p = path.join(stockDir, s.pack)
  if (!fs.existsSync(p)) throw new Error(`missing ${path.relative(repoRoot, p)}`)
  const entries = Ware.unpack(fs.readFileSync(p))
  if (!entries || entries.length !== 1) throw new Error(`${s.pack}: not a single-entry PACK`)
  const d = entries[0].data
  if (sha256(d) !== s.sha256) throw new Error(`${s.pack}: the image doesn't match the stock SHA-256`)
  return d
}
