import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { api } from './api.ts'
import { Toggle } from './ConfigCard.tsx'
import { Button, Icon, Sheet, Spinner, spring } from './ui.tsx'
import { t } from './i18n.ts'

type Region = 'EU' | 'US' | 'JP'
const REGIONS: Region[] = ['EU', 'US', 'JP']
interface Shift { up: number[]; down: number[] }
interface Power { level: number; rideChange: boolean }
interface Riding { region: Region | 'OFFROAD' | null; shift: Shift | null; power: Power | null; via: 'cable' | 'bluetooth' }
const LEVELS = [0, 1, 2, 3, 4]
interface ShiftProfile { id: number; name: string; points: Shift; updatedAt: number }

const MIN = 1, MAX = 45
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

function problem(s: Shift): string | null {
  for (let i = 0; i < 3; i++) if (s.down[i] >= s.up[i]) return t('Gear {v0} ↓ {v1} must be below gear {v2} ↑ {v3}.', { v0: i + 2, v1: i + 1, v2: i + 1, v3: i + 2 })
  if (!(s.up[0] < s.up[1] && s.up[1] < s.up[2])) return t('Shifting up must rise from gear to gear.')
  if (!(s.down[0] < s.down[1] && s.down[1] < s.down[2])) return t('Shifting down must rise from gear to gear.')
  return null
}

export type Link = 'cable' | 'bluetooth' | 'install' | null

export function RidingSection({ bikeId, link }: { bikeId: string; link: Link }) {
  const [bike, setBike] = useState<Riding | null>(null)
  const [shift, setShift] = useState<Shift | null>(null)
  const [busy, setBusy] = useState<'read' | 'region' | 'shift' | 'power' | null>('read')
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [profiles, setProfiles] = useState<ShiftProfile[]>([])
  const [naming, setNaming] = useState(false)

  const latest = useRef(0)
  const before = useRef<Link>(null)

  const read = async (): Promise<void> => {
    const n = ++latest.current
    setBusy('read'); setErr(null); setDone(null)
    try {
      const r = await api<Riding>('GET', `/api/bikes/${bikeId}/riding`)
      if (n === latest.current) { setBike(r); setShift(r.shift) }
    } catch (e) { if (n === latest.current) setErr((e as Error).message) } finally { if (n === latest.current) setBusy(null) }
  }
  const apply = async (body: { region?: Region; shift?: Shift; power?: Power }, what: 'region' | 'shift' | 'power'): Promise<void> => {
    setBusy(what); setErr(null); setDone(null)
    try {
      const r = await api<Riding>('POST', `/api/bikes/${bikeId}/riding`, body)
      setBike(r); setShift(r.shift)
      if (what === 'shift') setDone(t('The new shift points are active.'))
    } catch (e) { setErr((e as Error).message) } finally { setBusy(null) }
  }

  useEffect(() => {
    if (!done) return
    const t = window.setTimeout(() => setDone(null), 5000)
    return () => window.clearTimeout(t)
  }, [done])

  useEffect(() => {
    void api<ShiftProfile[]>('GET', '/api/shift-profiles').then(setProfiles).catch(() => {})
  }, [bikeId])

  useEffect(() => {
    const installed = before.current === 'install'
    before.current = link
    if (link === 'install') return
    if (!bike || installed || (link === 'cable' && bike.via !== 'cable')) void read()
  }, [link])

  const changed = !!shift && !!bike?.shift && !same(shift, bike.shift)
  const bad = shift ? problem(shift) : null
  const active = shift ? String(profiles.find((p) => same(p.points, shift))?.id ?? '') : ''
  const set = (k: 'up' | 'down', i: number, v: number): void => {
    if (!shift) return
    const n = { up: [...shift.up], down: [...shift.down] }; n[k][i] = v; setShift(n); setDone(null)
  }

  return (
    <>
      <div className="misc">
        <div className="feature">
          <Icon.Globe />
          <h4>{t('Region')}</h4>
          <p>{t('Switches the bike\'s region straight away.')}</p>
        </div>
        <div className="misc-in">
          <div className="seg small plain region-seg">
            {REGIONS.map((r) => (
              <button key={r} className={bike?.region === r ? 'on' : ''} disabled={!bike || busy !== null}
                onClick={() => { if (bike?.region !== r) void apply({ region: r }, 'region') }}>
                {bike?.region === r && <motion.span layoutId="region-seg" className="seg-bg" transition={spring} />}<span>{r}</span>
              </button>
            ))}
          </div>
          {busy === 'region' && <span className="faint riding-busy"><Spinner size={14} /> {t('Switching…')}</span>}
        </div>
      </div>

      <div className="misc">
        <div className="feature">
          <Icon.Bolt />
          <h4>{t('Assist level')}</h4>
          <p>{t('Switches the bike\'s assist level straight away.')}</p>
        </div>
        <div className="misc-in">
          {bike && !bike.power ? (
            <p className="faint">{t('Install the latest Mooffast Patch to change this over the debug port, or connect over Bluetooth.')}</p>
          ) : (
            <>
              <div className="seg small plain region-seg">
                {LEVELS.map((lv) => (
                  <button key={lv} className={bike?.power?.level === lv ? 'on' : ''} disabled={!bike?.power || busy !== null}
                    onClick={() => { const p = bike?.power; if (p && p.level !== lv) void apply({ power: { ...p, level: lv } }, 'power') }}>
                    {bike?.power?.level === lv && <motion.span layoutId="power-seg" className="seg-bg" transition={spring} />}<span>{lv === 0 ? t('Off') : lv}</span>
                  </button>
                ))}
              </div>
              <div className="ride-change">
                <span>{t('Change assist while riding')}</span>
                <Toggle on={!!bike?.power?.rideChange} label={t('Change assist while riding')} disabled={!bike?.power || busy !== null}
                  onChange={(v) => { const p = bike?.power; if (p) void apply({ power: { ...p, rideChange: v } }, 'power') }} />
              </div>
              {busy === 'power' && <span className="faint riding-busy"><Spinner size={14} /> {t('Switching…')}</span>}
            </>
          )}
        </div>
      </div>

      <div className="misc">
        <div className="feature">
          <Icon.Gear />
          <h4>{t('Shift points')}</h4>
          <p>{t('When the bike shifts up and down, for the current region. Applied straight away.')}</p>
        </div>
        <div className="misc-in">
          {!shift ? (
            <p className="faint">{busy === 'read' ? t('Reading the bike…') : t('Not read yet.')}</p>
          ) : (
            <>
              <div className="profile-bar riding-bar">
                <label className="select">
                  <span className="faint">{t('Profile')}</span>
                  <select value={active} onChange={(e) => {
                    const p = profiles.find((x) => String(x.id) === e.target.value)
                    if (p) { setShift({ up: [...p.points.up], down: [...p.points.down] }); setDone(null) }
                  }}>
                    <option value="">{changed ? t('Changed') : t('On the bike')}</option>
                    {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  <Icon.Chevron size={14} className="select-chev" />
                </label>
                {active && (
                  <button className="icon-btn" title={t('Delete this profile')} onClick={() => {
                    void api('DELETE', `/api/shift-profiles/${active}`).then(() => setProfiles((ps) => ps.filter((p) => String(p.id) !== active)))
                  }}><Icon.Trash size={16} /></button>
                )}
                <div className="grow" />
                <Button kind="ghost" small disabled={!!bad} onClick={() => setNaming(true)}>{t('Save as profile')}</Button>
              </div>

              <h5 className="shift-head">{t('Shifting up')}</h5>
              {[0, 1, 2].map((i) => <ShiftSlider key={`u${i}`} label={<>{t('Gear')}{' '}{i + 1} <span className="arrow">↑</span> {i + 2}</>} value={shift.up[i]} onChange={(v) => set('up', i, v)} />)}
              <h5 className="shift-head">{t('Shifting down')}</h5>
              {[0, 1, 2].map((i) => <ShiftSlider key={`d${i}`} label={<>{t('Gear')}{' '}{i + 2} <span className="arrow">↓</span> {i + 1}</>} value={shift.down[i]} onChange={(v) => set('down', i, v)} />)}

              {bad && <p className="note bad">{bad}</p>}
              <div className="settings-foot">
                <span />
                <div className="riding-actions">
                  {changed && <Button kind="ghost" small disabled={busy !== null} onClick={() => { setShift(bike!.shift); setDone(null) }}>{t('Undo')}</Button>}
                  <Button kind="ghost" small disabled={busy !== null} icon={busy === 'read' ? <Spinner size={14} /> : <Icon.Reset size={15} />} onClick={() => void read()}>{t('Read again')}</Button>
                  <Button small disabled={!changed || !!bad || busy !== null} icon={busy === 'shift' ? <Spinner size={14} /> : undefined}
                    onClick={() => void apply({ shift: shift! }, 'shift')}>{busy === 'shift' ? t('Applying…') : t('Apply')}</Button>
                </div>
              </div>
            </>
          )}
          {err && <p className="note bad">{err}</p>}
          <AnimatePresence>
            {done && (
              <motion.p className="ok-line" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.4 }}>
                <Icon.Check size={16} /><span>{done}</span>
              </motion.p>
            )}
          </AnimatePresence>
          {!shift && busy === null && <div className="settings-foot"><span /><Button kind="ghost" small icon={<Icon.Reset size={15} />} onClick={() => void read()}>{t('Read the bike')}</Button></div>}
        </div>
      </div>

      <NameSheet open={naming} onClose={() => setNaming(false)} names={profiles.map((p) => p.name)} onSave={async (name) => {
        await api('POST', '/api/shift-profiles', { name, points: shift })
        setProfiles(await api<ShiftProfile[]>('GET', '/api/shift-profiles'))
      }} />
    </>
  )
}

function ShiftSlider({ label, value, onChange }: { label: React.ReactNode; value: number; onChange: (v: number) => void }) {
  return (
    <div className="shift-row">
      <div className="shift-top"><span>{label}</span><b>{value} km/h</b></div>
      <input type="range" min={MIN} max={MAX} step={1} value={value} aria-label="km/h" onChange={(e) => onChange(+e.target.value)} />
    </div>
  )
}

function NameSheet({ open, onClose, names, onSave }: { open: boolean; onClose: () => void; names: string[]; onSave: (name: string) => Promise<void> }) {
  const [name, setName] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setName(''); setErr(null) } }, [open])
  const exists = names.some((n) => n.toLowerCase() === name.trim().toLowerCase())
  const save = async (): Promise<void> => {
    setBusy(true); setErr(null)
    try { await onSave(name.trim()); onClose() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Sheet open={open} onClose={onClose}>
      <span className="eyebrow">{t('Shift points')}</span>
      <h2>{t('Save as profile')}</h2>
      <p className="muted">{t('Saves these six shift points. Profiles can be used for any bike on this computer.')}</p>
      <input className="text-input" autoFocus placeholder={t('Name, e.g. Track')} value={name} maxLength={40}
        onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) void save() }} />
      {exists && <p className="faint small-note">{t('A profile with this name exists; saving replaces it.')}</p>}
      {err && <p className="note bad">{err}</p>}
      <div className="sheet-actions">
        <Button kind="ghost" onClick={onClose}>{t('Cancel')}</Button>
        <Button disabled={!name.trim() || busy} onClick={() => void save()}>{exists ? t('Replace') : t('Save')}</Button>
      </div>
    </Sheet>
  )
}
