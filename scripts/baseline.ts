import fs from 'node:fs'
import path from 'node:path'
import { buildKeydump } from '../server/core/bleware.ts'
import { sha256 } from '../server/core/bytes.ts'
import { BASELINE, mooffastDir } from '../server/core/paths.ts'
import { fetchStock } from '../server/core/stock.ts'
import { Ware } from '../server/core/ware.ts'
import { buildImages, combinedPack } from '../server/mooffast.ts'

export const baseline = () => ({
  patch: combinedPack(buildImages(), true),
  keyreader: Ware.pack([{ name: 'bleware_2.4.01.bin', data: buildKeydump() }]),
})

if (import.meta.main ?? process.argv[1]?.endsWith('baseline.ts')) {
  const missing = await fetchStock()
  if (missing.length) throw new Error(`stock firmware missing: ${missing.join(', ')}`)
  fs.mkdirSync(mooffastDir, { recursive: true })
  for (const [k, d] of Object.entries(baseline())) {
    const f = BASELINE[k as keyof typeof BASELINE]
    fs.writeFileSync(path.join(mooffastDir, f.pack), d)
    console.log(`${f.pack} ${sha256(d)}${sha256(d) === f.sha256 ? '' : ' (update server/core/paths.ts)'}`)
  }
}
