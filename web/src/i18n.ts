import { de } from './locales/de.ts'
import { es } from './locales/es.ts'
import { fr } from './locales/fr.ts'
import { nl } from './locales/nl.ts'

export type Lang = 'en' | 'nl' | 'de' | 'es' | 'fr'
export const LANGS: { id: Lang; short: string; name: string }[] = [
  { id: 'en', short: 'ENG', name: 'English' },
  { id: 'nl', short: 'NL', name: 'Nederlands' },
  { id: 'de', short: 'DE', name: 'Deutsch' },
  { id: 'es', short: 'ES', name: 'Español' },
  { id: 'fr', short: 'FR', name: 'Français' },
]
const DICTS: Record<Lang, Record<string, string>> = { en: {}, nl, de, es, fr }
const KEY = 'mooffast.lang'

const saved = ((): Lang => {
  try { const v = localStorage.getItem(KEY); return LANGS.some((l) => l.id === v) ? v as Lang : 'en' } catch { return 'en' }
})()
export const lang: Lang = saved
if (typeof document !== 'undefined') document.documentElement.lang = saved
export const locale = ({ en: 'en-GB', nl: 'nl-NL', de: 'de-DE', es: 'es-ES', fr: 'fr-FR' } as const)[saved]

export function setLang(l: Lang): void {
  if (l === lang) return
  try { localStorage.setItem(KEY, l) } catch {}
  location.reload()
}

const fill = (s: string, vars?: Record<string, unknown>): string =>
  vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s

export function t(s: string, vars?: Record<string, unknown>): string {
  return fill(DICTS[lang][s] ?? s, vars)
}

const PATTERNS: RegExp[] = [
  /^The VanMoof servers answered with an error \((.+)\)\.$/,
  /^The bike stayed in region (.+)$/,
  /^The bike refused the region \((.+)\)$/,
  /^The bike refused the shift points \((.+)\)$/,
  /^The bike refused the assist setting \((.+)\)$/,
  /^Can't open the UART adapter: (.+)$/,
  /^Bluetooth stopped \((.+)\)$/,
]
export function tx(s: string | null | undefined): string {
  if (s == null) return ''
  const d = DICTS[lang]
  if (d[s]) return d[s]
  for (const re of PATTERNS) {
    const m = re.exec(s)
    if (!m) continue
    const key = re.source.slice(1, -1).replace(/\\\(/g, '(').replace(/\\\)/g, ')').replace(/\\/g, '').replace('(.+)', '{0}')
    if (d[key]) return fill(d[key], { 0: m[1] })
  }
  return s
}
