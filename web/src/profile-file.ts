import type { Config } from './ConfigCard.tsx'

type Item = { name: string; config: Config }

export const writeProfiles = (list: Item[]): string =>
  JSON.stringify({ type: 'mooffast-profiles', version: 1, profiles: list.map(({ name, config }) => ({ name, config })) }, null, 2) + '\n'

export function readProfiles(text: string): Item[] {
  let j: any
  try { j = JSON.parse(text) } catch { return [] }
  if (j?.type !== 'mooffast-profiles' || !Array.isArray(j.profiles)) return []
  const out = new Map<string, Item>()
  for (const p of j.profiles) {
    const name = typeof p?.name === 'string' ? p.name.trim().slice(0, 40) : ''
    if (name && p.config?.regions && typeof p.config.regions === 'object') out.set(name.toLowerCase(), { name, config: p.config })
  }
  return [...out.values()]
}
