import { motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { api, saveText } from './api.ts'
import type { Config, Profile } from './ConfigCard.tsx'
import { readProfiles, writeProfiles } from './profile-file.ts'
import { Button, Icon, Sheet, spring } from './ui.tsx'
import { t } from './i18n.ts'

type Item = { name: string; config: Config }
const lower = (s: string): string => s.toLowerCase()

export function ProfileFiles({ open, onClose, profiles, onImported }: { open: boolean; onClose: () => void; profiles: Profile[]; onImported: () => Promise<void> }) {
  const [mode, setMode] = useState<'export' | 'import'>('export')
  const [picked, setPicked] = useState<string[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [file, setFile] = useState<string | null>(null)
  const [done, setDone] = useState<number | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const show = (m: 'export' | 'import'): void => {
    setMode(m); setItems([]); setFile(null); setDone(null); setErr(null)
    setPicked(m === 'export' ? profiles.map((p) => p.name) : [])
  }
  useEffect(() => { if (open) show(profiles.length ? 'export' : 'import') }, [open])

  const list: Item[] = mode === 'export' ? profiles : items
  const chosen = list.filter((p) => picked.includes(p.name))
  const toggle = (name: string): void => setPicked((l) => (l.includes(name) ? l.filter((n) => n !== name) : [...l, name]))

  const read = async (f: File): Promise<void> => {
    setErr(null); setDone(null); setItems([]); setPicked([]); setFile(f.name)
    const found = f.size > 1_000_000 ? [] : readProfiles(await f.text())
    if (!found.length) { setErr(t('This file has no Mooffast profiles.')); return }
    setItems(found); setPicked(found.map((p) => p.name))
  }
  const run = async (): Promise<void> => {
    if (mode === 'export') { saveText('mooffast-profiles.json', writeProfiles(chosen), 'application/json'); onClose(); return }
    setBusy(true); setErr(null)
    try {
      await api('POST', '/api/profiles/import', { profiles: chosen })
      await onImported()
      setDone(chosen.length); setItems([]); setFile(null)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <Sheet open={open} onClose={onClose}>
      <span className="eyebrow">{t('Profile')}</span>
      <h2>{t('Import / Export')}</h2>
      <div className="seg small file-tabs">
        {(['export', 'import'] as const).map((m) => (
          <button key={m} className={mode === m ? 'on' : ''} onClick={() => show(m)}>
            {mode === m && <motion.span layoutId="seg-files" className="seg-bg" transition={spring} />}
            <span>{m === 'export' ? t('Export') : t('Import')}</span>
          </button>
        ))}
      </div>
      <p className="muted">{mode === 'export'
        ? (profiles.length ? t('Save your profiles to a file, to share them or use them on another computer.') : t('No saved profiles yet. Use Save as profile first.'))
        : t('Choose a profile file that was exported from Mooffast Patcher.')}</p>
      {mode === 'import' && (
        <div className="file-pick">
          <input ref={input} type="file" accept=".json,application/json" hidden
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void read(f) }} />
          <Button kind="outline" small onClick={() => input.current?.click()}>{t('Choose file')}</Button>
          {file && <span className="faint">{file}</span>}
        </div>
      )}
      {list.length > 0 && (
        <div className="file-list">
          {list.map((p) => (
            <label key={p.name}>
              <input type="checkbox" checked={picked.includes(p.name)} onChange={() => toggle(p.name)} />
              <span>{p.name}</span>
              {mode === 'import' && profiles.some((x) => lower(x.name) === lower(p.name)) && <small className="faint">{t('Replaces yours')}</small>}
            </label>
          ))}
        </div>
      )}
      {done !== null && <p className="note ok"><Icon.Check size={16} />{done === 1 ? t('1 profile imported') : t('{n} profiles imported', { n: done })}</p>}
      {err && <p className="note bad">{err}</p>}
      <div className="sheet-actions">
        <Button kind="ghost" onClick={onClose}>{done !== null ? t('Done') : t('Cancel')}</Button>
        {done === null && <Button disabled={!chosen.length || busy} onClick={() => void run()}>{mode === 'export' ? t('Export') : t('Import')}</Button>}
      </div>
    </Sheet>
  )
}
