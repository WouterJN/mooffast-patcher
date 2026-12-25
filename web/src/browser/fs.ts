import { save } from './idb.ts'

const files = new Map<string, Uint8Array>()
const KEEP = '/firmware/stock/'

const missing = (p: string): Error => Object.assign(new Error(`ENOENT: no such file, open '${p}'`), { code: 'ENOENT' })
const keep = (p: string, d: Uint8Array): void => { if (p.startsWith(KEEP) && p.endsWith('.pck')) void save(p, d).catch(console.warn) }

export const put = (p: string, d: Uint8Array): void => { files.set(p, d) }

export default {
  existsSync: (p: string): boolean => files.has(p),
  readFileSync(p: string, enc?: 'utf8'): Buffer | string {
    const d = files.get(p)
    if (!d) throw missing(p)
    return enc ? new TextDecoder().decode(d) : Buffer.from(d)
  },
  writeFileSync(p: string, d: Uint8Array): void { files.set(p, d); keep(p, d) },
  renameSync(from: string, to: string): void {
    const d = files.get(from)
    if (!d) throw missing(from)
    files.delete(from); files.set(to, d); keep(to, d)
  },
  mkdirSync(): void {},
  chmodSync(): void {},
}
