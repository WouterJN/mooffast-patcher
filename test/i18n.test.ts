import assert from 'node:assert/strict'
import { test } from 'node:test'
import { uiKeys } from '../scripts/i18n-keys.ts'
import { de } from '../web/src/locales/de.ts'
import { es } from '../web/src/locales/es.ts'
import { fr } from '../web/src/locales/fr.ts'
import { nl } from '../web/src/locales/nl.ts'
import { SERVER_TEXTS } from '../web/src/locales/server-texts.ts'

const SAME = new Set(['Mooffast', 'Mooffast Patcher', 'VanMoof S3 & X3', 'Debug', 'Bluetooth', 'Mainware', 'Motorware', 'UART adapter', 'USB UART adapter'])
const holes = (s: string): string => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',')

test('every language translates every text, with the same placeholders', () => {
  const keys = [...new Set([...uiKeys() as Set<string>, ...SERVER_TEXTS])]
  for (const [name, d] of Object.entries({ nl, de, es, fr })) {
    const missing = keys.filter((k) => !SAME.has(k) && !(k in d))
    assert.deepEqual(missing, [], `${name} is missing ${missing.length} texts`)
    for (const k of keys) if (d[k] != null) assert.equal(holes(d[k]), holes(k), `${name}: placeholders differ in "${k}"`)
    const extra = Object.keys(d).filter((k) => !keys.includes(k))
    assert.deepEqual(extra, [], `${name} has texts the UI no longer uses`)
  }
})
