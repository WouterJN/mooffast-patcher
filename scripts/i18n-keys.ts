import fs from 'node:fs'
import path from 'node:path'
export function uiKeys(root = '.'): Set<string> {
  const dir = path.join(root, 'web/src')
  const keys = new Set<string>()
  for (const f of fs.readdirSync(dir)) {
    if (!/\.tsx?$/.test(f) || f === 'i18n.ts') continue
    const src = fs.readFileSync(path.join(dir, f), 'utf8')
    for (const m of src.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)) keys.add(m[1].replace(/\\'/g, "'").replace(/\\n/g, '\n').replace(/\\\\/g, '\\'))
    for (const m of src.matchAll(/\bt\([^'()]*\?\s*'((?:[^'\\]|\\.)*)'\s*:\s*'((?:[^'\\]|\\.)*)'/g)) {
      keys.add(m[1].replace(/\\'/g, "'")); keys.add(m[2].replace(/\\'/g, "'"))
    }
  }
  return keys
}
if (process.argv[1] && process.argv[1].endsWith('i18n-keys.ts')) for (const k of uiKeys()) console.log(JSON.stringify(k))
