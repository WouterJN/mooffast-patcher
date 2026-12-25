import { AnimatePresence, motion } from 'motion/react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { type FirmwareState, type Patch, api } from './api.ts'
import { ProfileFiles } from './ProfileFiles.tsx'
import { type Link, RidingSection } from './RidingSection.tsx'
import { Button, Help, Icon, Sheet, ease, spring } from './ui.tsx'
import { t, tx } from './i18n.ts'

export interface Pt { kmh: number; pct: number }
type Region = 'EU' | 'US'
type Press = 'boost' | 'horn'
type PressAction = 'off' | 'bell' | 'flash'
export interface Config {
  regions: Record<Region, { pct: number[]; curves: (Pt[] | null)[] }>
  motor: { startPulses: number; startPulsesFull: number; pedalWindowMs: number }
  lights: { on: boolean; walkPct: number; walkBelowKmh: number; midPct: number; midBelowKmh: number; highPct: number; lowBatteryPct: number }
  gears: { off: number[] }
  restrict: boolean
  drive: 'off' | 'walk' | 'throttle'
  shortcuts: { boostDouble: PressAction; hornDouble: PressAction; boostTriple: PressAction; hornTriple: PressAction; limit: 'off' | 'boost' | 'horn' | 'sequence'; limitOn: Press; sequence: Press[]; swap: boolean }
}
interface Defaults { config: Config; removableGears: number[]; stockPedal: Config['motor']; pedalRange: { start: [number, number]; full: [number, number] }; pedalWindows: number[] }
export interface Profile { id: number; name: string; config: Config; updatedAt: number }

type Tab = 'EU' | 'US' | 'MOTOR' | 'SHORTCUTS' | 'MISC'
const TABS: Tab[] = ['EU', 'US', 'MOTOR', 'SHORTCUTS', 'MISC']
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const clone = <T,>(v: T): T => structuredClone(v)
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const r1 = (v: number): number => Math.round(v * 10) / 10
const STOCK_TOP: Record<Region, number> = { EU: 25, US: 32 }
const curveEnd = (cfg: Config, region: Region, i: number): number => (cfg.restrict ? STOCK_TOP[region] : i === 0 ? 26 : 50)

function cutCurve(pts: Pt[], end: number): Pt[] {
  const k = pts.findIndex((p) => p.kmh > end)
  if (k < 1) return pts
  const a = pts[k - 1], b = pts[k]
  if (a.kmh === end) return pts.slice(0, k)
  return [...pts.slice(0, k), { kmh: end, pct: Math.round(a.pct + ((b.pct - a.pct) * (end - a.kmh)) / (b.kmh - a.kmh)) }]
}

export function ConfigCard({ bikeId, patch, firmware, link }: { bikeId: string; patch: Patch; firmware: FirmwareState | null; link: Link }) {
  const [tab, setTab] = useState<Tab>('EU')
  const [cfg, setCfg] = useState<Config | null>(null)
  const [installed, setInstalled] = useState<Config | null>(null)
  const [defs, setDefs] = useState<Defaults | null>(null)
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [naming, setNaming] = useState(false)
  const [files, setFiles] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    void api<{ config: Config; installed: Config | null }>('GET', `/api/bikes/${bikeId}/config`).then((r) => { setCfg(r.config); setInstalled(r.installed) }).catch((e) => setErr(e.message))
    void api<Defaults>('GET', '/api/config/default').then(setDefs).catch(() => {})
    void api<Profile[]>('GET', '/api/profiles').then(setProfiles).catch(() => {})
  }, [bikeId])

  const commit = (next: Config): void => {
    setCfg(next); setErr(null)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      setSaving(true)
      api<{ config: Config }>('PUT', `/api/bikes/${bikeId}/config`, { config: next })
        .then(() => setErr(null)).catch((e) => setErr((e as Error).message)).finally(() => setSaving(false))
    }, 350)
  }
  const edit = (f: (c: Config) => void): void => { if (!cfg) return; const n = clone(cfg); f(n); commit(n) }

  if (!cfg || !defs) return <section className="card patch"><span className="eyebrow">{t('Your Mooffast config')}</span><h2 className="patch-title">{t('Mooffast Patcher')}</h2></section>

  const active = same(cfg, defs.config) ? 'default' : String(profiles.find((p) => same(p.config, cfg))?.id ?? 'custom')
  const pending = firmware === 'mooffast' && !same(cfg, installed ?? defs.config)

  return (
    <section className="card patch">
      <div className="patch-head">
        <div>
          <span className="eyebrow">{t('Your Mooffast config')}</span>
          <h2>{t('Mooffast Patcher')}</h2>
        </div>
        <div className="seg">
          {TABS.map((t) => (
            <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
              {tab === t && <motion.span layoutId="seg" className="seg-bg" transition={spring} />}<span>{t}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="profile-bar">
        <label className="select">
          <span className="faint">{t('Profile')}</span>
          <select value={active} onChange={(e) => {
            const v = e.target.value
            if (v === 'files') setFiles(true)
            else if (v === 'default') commit(clone(defs.config))
            else { const p = profiles.find((x) => String(x.id) === v); if (p) commit(clone(p.config)) }
          }}>
            <option value="default">{t('Mooffast default')}</option>
            {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            {active === 'custom' && <option value="custom">{t('Custom (not saved as a profile)')}</option>}
            <hr />
            <option value="files">{t('Import / Export')}</option>
          </select>
          <Icon.Chevron size={14} className="select-chev" />
        </label>
        {active !== 'default' && active !== 'custom' && (
          <button className="icon-btn" title={t('Delete this profile')} onClick={() => {
            void api('DELETE', `/api/profiles/${active}`).then(() => setProfiles((ps) => ps.filter((p) => String(p.id) !== active)))
          }}><Icon.Trash size={16} /></button>
        )}
        <div className="grow" />
        <span className="profile-state faint">{err ? '' : saving ? t('Saving…') : pending ? t('Changed since the last install') : ''}</span>
        <Button kind="ghost" small onClick={() => setNaming(true)}>{t('Save as profile')}</Button>
        <Button kind="ghost" small disabled={active === 'default'} onClick={() => commit(clone(defs.config))} icon={<Icon.Reset size={15} />}>{t('Reset to default')}</Button>
      </div>
      {err && <p className="note bad">{err}</p>}

      <AnimatePresence mode="wait">
        <motion.div key={tab} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.25, ease }}>
          {(tab === 'EU' || tab === 'US') && <RegionTab region={tab} cfg={cfg} edit={edit} patch={patch} />}
          {tab === 'MOTOR' && <MotorTab cfg={cfg} edit={edit} defs={defs} />}
          {tab === 'SHORTCUTS' && <ShortcutsTab cfg={cfg} edit={edit} />}
          {tab === 'MISC' && <MiscTab cfg={cfg} edit={edit} defs={defs} bikeId={bikeId} link={link} />}
        </motion.div>
      </AnimatePresence>

      <ProfileSheet open={naming} onClose={() => setNaming(false)} profiles={profiles} onSave={async (name) => {
        const r = await api<{ id: number }>('POST', '/api/profiles', { name, config: cfg })
        setProfiles(await api<Profile[]>('GET', '/api/profiles'))
        return r.id
      }} />
      <ProfileFiles open={files} onClose={() => setFiles(false)} profiles={profiles}
        onImported={async () => setProfiles(await api<Profile[]>('GET', '/api/profiles'))} />
    </section>
  )
}

function RegionTab({ region, cfg, edit, patch }: { region: Region; cfg: Config; edit: (f: (c: Config) => void) => void; patch: Patch }) {
  const [open, setOpen] = useState<number | null>(null)
  const r = cfg.regions[region]
  useEffect(() => setOpen(null), [region])
  return (
    <>
      <div className="levels">
        {r.pct.map((pct, i) => {
          const curve = r.curves[i]
          return (
            <div className={`level${open === i ? ' editing' : ''}`} key={i}>
              <div className="level-top"><span className="level-n">{t('Level')}{' '}{i + 1}</span>
                <span className="level-speed">{cfg.restrict ? STOCK_TOP[region] : i === 0 ? 26 : '~45'}<small> km/h</small></span></div>
              {curve ? (
                <>
                  <CurveMini points={curve} caption={false} />
                  <div className="level-sub"><span>{t('Speed curve')}</span></div>
                </>
              ) : (
                <>
                  <AssistBar value={pct} onChange={(v) => edit((c) => { c.regions[region].pct[i] = v })} />
                  <div className="level-sub step-row">
                    <span>{pct} {t('% assist')}</span>
                    <span className="stepper">
                      <button disabled={pct <= 0} onClick={() => edit((c) => { c.regions[region].pct[i] = clamp(pct - 5, 0, 100) })}>−</button>
                      <button disabled={pct >= 100} onClick={() => edit((c) => { c.regions[region].pct[i] = clamp(pct + 5, 0, 100) })}>+</button>
                    </span>
                  </div>
                </>
              )}
              <button className="text-link level-curve" onClick={() => {
                if (!curve) edit((c) => { c.regions[region].curves[i] = [{ kmh: 0, pct }, { kmh: 15, pct }] })
                setOpen(open === i ? null : i)
              }}>{open === i ? t('Done') : curve ? t('Edit curve') : t('Add curve')}</button>
            </div>
          )
        })}
      </div>

      <AnimatePresence initial={false}>
        {open !== null && r.curves[open] && (
          <motion.div key={`${region}${open}`} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.3, ease }} style={{ overflow: 'hidden' }}>
            <CurveEditor level={open + 1} cap={curveEnd(cfg, region, open)} points={r.curves[open]!}
              onChange={(pts) => edit((c) => { c.regions[region].curves[open] = pts })}
              onRemove={() => { edit((c) => { c.regions[region].curves[open] = null }); setOpen(null) }} />
          </motion.div>
        )}
      </AnimatePresence>

      <div className="features">
        {patch.features.filter((f) => f.icon !== 'light' && !(cfg.restrict && f.icon !== 'curve')).map((f, i) => (
          <motion.div className="feature" key={f.title} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.04 * i, duration: 0.4, ease }}>
            {f.icon === 'gauge' ? <Icon.Gauge /> : f.icon === 'curve' ? <Icon.Curve /> : <Icon.Motor />}
            <h4>{tx(f.title)}</h4>
            <p>{tx(f.text)}</p>
          </motion.div>
        ))}
      </div>
    </>
  )
}

function AssistBar({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <div className="bar edit">
      <motion.i animate={{ width: `${value}%` }} transition={spring} />
      <input type="range" min={0} max={100} step={1} value={value} aria-label={t('Assist')} onChange={(e) => onChange(+e.target.value)} />
    </div>
  )
}

export function CurveMini({ points, caption = true }: { points: Pt[]; caption?: boolean }) {
  const W = 220, H = 54, MAX = 30, x = (k: number) => (Math.min(k, MAX) / MAX) * W, y = (p: number) => H - (p / 100) * H
  const pts = [...points, { kmh: MAX, pct: points[points.length - 1].pct }]
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.kmh).toFixed(1)},${y(p.pct).toFixed(1)}`).join(' ')
  const clip = useRef(`cm${Math.random().toString(36).slice(2)}`).current
  return (
    <div className="curve">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <defs><clipPath id={clip}><motion.rect x={-2} y={-2} height={H + 4} initial={{ width: 0 }} animate={{ width: W + 4 }} transition={{ duration: 0.7, ease }} /></clipPath></defs>
        <path d={`${d} L${W},${H} L0,${H} Z`} className="curve-fill" />
        <path d={d} className="curve-line" clipPath={`url(#${clip})`} />
      </svg>
      {caption && <div className="curve-cap"><span>{t('{pct} % at 0', { pct: points[0].pct })}</span><span>{t('{pct} % from {kmh} km/h', { pct: points[points.length - 1].pct, kmh: points[points.length - 1].kmh })}</span></div>}
    </div>
  )
}

function CurveEditor({ level, cap, points, onChange, onRemove }: { level: number; cap: number; points: Pt[]; onChange: (p: Pt[]) => void; onRemove: () => void }) {
  const W = 1000, H = 250, L = 44, R = 16, T = 14, B = 30, MAX = Math.min(cap, 50)
  const x = (k: number) => L + (k / MAX) * (W - L - R), y = (p: number) => T + (1 - p / 100) * (H - T - B)
  const svg = useRef<SVGSVGElement>(null)
  const [drag, setDrag] = useState<number | null>(null)
  const set = (i: number, p: Partial<Pt>): void => {
    const n = points.map((q) => ({ ...q }))
    const lo = i === 0 ? 0 : n[i - 1].kmh + 0.5, hi = i === n.length - 1 ? MAX : n[i + 1].kmh - 0.5
    if (p.kmh !== undefined) n[i].kmh = i === 0 ? 0 : r1(clamp(p.kmh, lo, hi))
    if (p.pct !== undefined) n[i].pct = Math.round(clamp(p.pct, 0, 100))
    onChange(n)
  }
  const move = (e: React.PointerEvent): void => {
    if (drag === null || !svg.current) return
    const b = svg.current.getBoundingClientRect()
    const sx = ((e.clientX - b.left) / b.width) * W, sy = ((e.clientY - b.top) / b.height) * H
    set(drag, { kmh: ((sx - L) / (W - L - R)) * MAX, pct: (1 - (sy - T) / (H - T - B)) * 100 })
  }
  const line = [...points, { kmh: MAX, pct: points[points.length - 1].pct }]
  const d = line.map((p, i) => `${i ? 'L' : 'M'}${x(p.kmh)},${y(p.pct)}`).join(' ')
  return (
    <div className="curve-editor">
      <div className="ce-head">
        <h4>{t('Level {n} curve', { n: level })}</h4>
      </div>
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="ce-chart" onPointerMove={move} onPointerUp={() => setDrag(null)} onPointerLeave={() => setDrag(null)}>
        {[0, 25, 50, 75, 100].map((p) => <g key={p}><line x1={L} x2={W - R} y1={y(p)} y2={y(p)} className="ce-grid" /><text x={L - 12} y={y(p) + 4} className="ce-ax" textAnchor="end">{p}</text></g>)}
        {Array.from({ length: Math.floor(MAX / 5) + 1 }, (_, k) => k * 5).map((k) => <text key={k} x={x(k)} y={H - 6} className="ce-ax" textAnchor="middle">{k}</text>)}
        <path d={`${d} L${x(MAX)},${y(0)} L${x(0)},${y(0)} Z`} className="curve-fill" />
        <path d={d} className="curve-line" />
        {points.map((p, i) => (
          <circle key={i} cx={x(p.kmh)} cy={y(p.pct)} r={drag === i ? 9 : 7} className="ce-pt"
            onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); setDrag(i) }} />
        ))}
      </svg>
      <div className="ce-points">
        {points.map((p, i) => (
          <div key={i} className="ce-row">
            <span className="faint">{t('Point')}{' '}{i + 1}</span>
            <label><input type="number" step={0.5} min={0} max={MAX} value={p.kmh} disabled={i === 0} onChange={(e) => set(i, { kmh: +e.target.value })} /> km/h</label>
            <label><input type="number" step={1} min={0} max={100} value={p.pct} onChange={(e) => set(i, { pct: +e.target.value })} /> %</label>
            {i > 0 && points.length > 2 && <button className="icon-btn" title={t('Remove point')} onClick={() => onChange(points.filter((_, k) => k !== i))}><Icon.X size={15} /></button>}
          </div>
        ))}
      </div>
      <div className="ce-actions">
        <Button kind="outline" small disabled={points.length >= 5 || points[points.length - 1].kmh >= MAX - 1}
          onClick={() => { const l = points[points.length - 1]; onChange([...points, { kmh: r1(Math.min(MAX, l.kmh + 5)), pct: l.pct }]) }}>{t('Add point')}</Button>
        <Button kind="ghost" small onClick={onRemove}>{t('Remove curve')}</Button>
      </div>
    </div>
  )
}

const rpm = (ms: number): string => String(Math.round((60_000 / (16 * ms)) * 2) / 2)

function MotorTab({ cfg, edit, defs }: { cfg: Config; edit: (f: (c: Config) => void) => void; defs: Defaults }) {
  const m = cfg.motor
  const stock = defs.stockPedal
  const { start, full } = defs.pedalRange
  const wins = [...defs.pedalWindows].sort((a, b) => b - a)
  const wi = Math.max(0, wins.indexOf(m.pedalWindowMs))
  const turn = (n: number): string => (n === 8 ? t('half a turn') : n === 4 ? t('a quarter turn') : n === 2 ? t('an eighth of a turn') : t('{n}/16 of a turn', { n }))
  return (
    <div className="settings">
      <SettingRow title={t('Pedal start')} sub={t('Assist starts after {v0} of the cranks', { v0: turn(m.startPulses) })}
        help={t('The motor counts pedal pulses, 16 per crank turn. Fewer pulses: assist starts sooner after you push off. More: it waits a little longer, which avoids a surprise push when you rest a foot on the pedal.')}>
        <Stepper value={m.startPulses} min={start[0]} max={start[1]} stock={stock.startPulses} onChange={(v) => edit((c) => { c.motor.startPulses = v })} />
      </SettingRow>
      <SettingRow title={t('Pedal start at full assist')} sub={t('At 100 % assist: after {v0}', { v0: turn(m.startPulsesFull) })}
        help={t('The same, for levels at 100 % assist and Boost.')}>
        <Stepper value={m.startPulsesFull} min={full[0]} max={full[1]} stock={stock.startPulsesFull} onChange={(v) => edit((c) => { c.motor.startPulsesFull = v })} />
      </SettingRow>
      <SettingRow title={t('Pedal detection')} sub={t('Counts as pedalling from {v0} rpm', { v0: rpm(m.pedalWindowMs) })}
        help={t('Each pedal pulse has to follow the previous one within a time window, or the motor starts counting again. A longer window lets assist start from a slower crank, and keeps assist on that much longer after you stop pedalling.')}>
        <span className="stepper big">
          <button disabled={wi <= 0} onClick={() => edit((c) => { c.motor.pedalWindowMs = wins[wi - 1] })}>−</button>
          <span className="stepper-v">{t('{n} rpm', { n: rpm(m.pedalWindowMs) })}{m.pedalWindowMs === stock.pedalWindowMs && <small> {t('stock')}</small>}</span>
          <button disabled={wi >= wins.length - 1} onClick={() => edit((c) => { c.motor.pedalWindowMs = wins[wi + 1] })}>+</button>
        </span>
      </SettingRow>
      <SettingRow title={t('Start kick')} sub={t('28 A, the stock amount')} locked><span className="locked"><Icon.Lock size={14} /> {t('Stock')}</span></SettingRow>
      <SettingRow title={t('Start kick time')} sub={t('At most 1.0 s, the stock time')} locked><span className="locked"><Icon.Lock size={14} /> {t('Stock')}</span></SettingRow>
      {(m.startPulses !== stock.startPulses || m.startPulsesFull !== stock.startPulsesFull || m.pedalWindowMs !== stock.pedalWindowMs) && (
        <div className="settings-foot"><Button kind="ghost" small icon={<Icon.Reset size={15} />} onClick={() => edit((c) => { c.motor = { ...stock } })}>{t('Reset to stock')}</Button></div>
      )}
    </div>
  )
}

function SettingRow({ title, sub, help, locked, children }: { title: string; sub?: string; help?: string; locked?: boolean; children: ReactNode }) {
  return (
    <div className={`setting${locked ? ' is-locked' : ''}`}>
      <div className="setting-text">
        <h4>{title}{help && <Help title={title}><p className="muted">{help}</p></Help>}</h4>
        {sub && <p>{sub}</p>}
      </div>
      <div className="setting-ctl">{children}</div>
    </div>
  )
}

function Stepper({ value, min, max, stock, onChange, unit = '' }: { value: number; min: number; max: number; stock?: number; onChange: (v: number) => void; unit?: string }) {
  return (
    <span className="stepper big">
      <button disabled={value <= min} onClick={() => onChange(value - 1)}>−</button>
      <span className="stepper-v">{value}{unit}{stock !== undefined && value === stock && <small> {t('stock')}</small>}</span>
      <button disabled={value >= max} onClick={() => onChange(value + 1)}>+</button>
    </span>
  )
}

export function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button className={`toggle${on ? ' on' : ''}`} role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}>
      <motion.span layout transition={spring} />
    </button>
  )
}

function Choice<T extends string>({ value, options, label, disabled, onChange }: { value: T; options: [T, string][]; label: string; disabled?: boolean; onChange: (v: T) => void }) {
  return (
    <div className="seg small plain" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} className={value === v ? 'on' : ''} aria-pressed={value === v} disabled={disabled} onClick={() => onChange(v)}><span>{text}</span></button>
      ))}
    </div>
  )
}

const SEQUENCE_MIN = 4, SEQUENCE_MAX = 8

/* Only a complete sequence is saved: while it is too short, the last complete one stays. */
function SequenceEditor({ value, onChange }: { value: Press[]; onChange: (v: Press[]) => void }) {
  const [seq, setSeq] = useState(value)
  const saved = value.join()
  useEffect(() => setSeq(saved.split(',') as Press[]), [saved])
  const set = (v: Press[]): void => { setSeq(v); if (v.length >= SEQUENCE_MIN) onChange(v) }
  const name = (p: Press): string => p === 'boost' ? t('Boost') : t('Horn')
  return (
    <div className="sequence">
      <div className="sequence-presses" role="group" aria-label={t('Limit off: your sequence')}>
        {seq.map((p, i) => <span key={i} className="press"><small>{i + 1}</small>{name(p)}</span>)}
        {Array.from({ length: Math.max(0, SEQUENCE_MIN - seq.length) }, (_, i) => <span key={`e${i}`} className="press empty">?</span>)}
      </div>
      <div className="sequence-edit">
        {(['boost', 'horn'] as const).map((p) => (
          <Button key={p} kind="ghost" small disabled={seq.length >= SEQUENCE_MAX} onClick={() => set([...seq, p])}>+ {name(p)}</Button>
        ))}
        <Button kind="ghost" small disabled={!seq.length} onClick={() => set(seq.slice(0, -1))}>{t('Remove last')}</Button>
        <Button kind="ghost" small disabled={!seq.length} onClick={() => set([])}>{t('Clear')}</Button>
      </div>
      {seq.length < SEQUENCE_MIN && <p className="bad-text">{t('Not saved yet: a sequence needs at least 4 presses.')}</p>}
    </div>
  )
}

function ShortcutsTab({ cfg, edit }: { cfg: Config; edit: (f: (c: Config) => void) => void }) {
  const s = cfg.shortcuts
  const actions: [PressAction, string][] = [['off', t('Off')], ['bell', t('Ring bell')], ['flash', t('Flash lights')]]
  return (
    <div className="settings">
      <SettingRow title={t('Double press boost')} sub={t('Off is the stock behaviour.')}
        help={t('Works while the bike shifts automatically. With manual shifting, boost keeps changing gear.')}>
        <Choice label={t('Double press boost')} value={s.boostDouble} options={actions} onChange={(v) => edit((c) => { c.shortcuts.boostDouble = v })} />
      </SettingRow>
      <SettingRow title={t('Double press horn')} sub={t('The first press still rings the bell.')}
        help={t('Flash lights replaces the bell of the second press. Ring bell rings on both presses, the same as stock.')}>
        <Choice label={t('Double press horn')} value={s.hornDouble} options={actions} onChange={(v) => edit((c) => { c.shortcuts.hornDouble = v })} />
      </SettingRow>
      <SettingRow title={t('Triple press boost')} sub={t('Off is the stock behaviour.')}
        help={t('Works while the bike shifts automatically. While this is on, a double press on boost reacts a moment later.')}>
        <Choice label={t('Triple press boost')} value={s.boostTriple} options={actions} onChange={(v) => edit((c) => { c.shortcuts.boostTriple = v })} />
      </SettingRow>
      <SettingRow title={t('Triple press horn')} sub={s.hornDouble === 'off' ? t('The first two presses still ring the bell.') : t('The first press still rings the bell.')}
        help={t('Flash lights replaces the bell of the third press. While this is on, a double press on the horn reacts a moment later.')}>
        <Choice label={t('Triple press horn')} value={s.hornTriple} options={actions} onChange={(v) => edit((c) => { c.shortcuts.hornTriple = v })} />
      </SettingRow>
      <SettingRow title={t('Speed limit switch')}
        sub={cfg.restrict ? t('Not needed: Restrict speed is on in the MISC tab.') : t('Quick restrict/derestrict top speeds: four presses for both, or four presses on and your own sequence off.')}
        help={t('Restricted keeps the stock top speed at every assist level and curve, also with boost. A beep confirms each switch. The bike remembers it while it sleeps, and starts restricted if a reset clears its memory. A double or triple press on the same button reacts a moment later.')}>
        <Choice label={t('Speed limit switch')} value={cfg.restrict ? 'off' : s.limit} disabled={cfg.restrict}
          options={[['off', t('Off')], ['boost', t('Boost ×4')], ['horn', t('Horn ×4')], ['sequence', t('Sequence')]]} onChange={(v) => edit((c) => { c.shortcuts.limit = v })} />
      </SettingRow>
      {s.limit === 'sequence' && !cfg.restrict && (
        <SettingRow title={t('Limit on: four presses')} sub={t('Four quick presses always turn the limit on, never off. Boost only works for this while the bike shifts automatically.')}>
          <Choice label={t('Limit on: four presses')} value={s.limitOn} options={[['horn', t('Horn ×4')], ['boost', t('Boost ×4')]]} onChange={(v) => edit((c) => { c.shortcuts.limitOn = v })} />
        </SettingRow>
      )}
      {s.limit === 'sequence' && !cfg.restrict && (
        <SettingRow title={t('Limit off: your sequence')} sub={t('4 to 8 short presses, each within 0.7 seconds of the last. Only this sequence turns the limit off.')}
          help={t('Start after a short pause: a wrong or extra press means starting again. Boost only counts while the bike shifts automatically. Boost and the bell still work during the sequence, except for the bell of a last horn press.')}>
          <SequenceEditor value={s.sequence} onChange={(v) => edit((c) => { c.shortcuts.sequence = v })} />
        </SettingRow>
      )}
      <SettingRow title={t('Swap horn and boost')} sub={t('For bikes with the button cables connected the wrong way round.')}>
        <Toggle on={s.swap} label={t('Swap horn and boost')} onChange={(v) => edit((c) => { c.shortcuts.swap = v })} />
      </SettingRow>
    </div>
  )
}

function MiscRow({ icon, title, text, on, onToggle, children }: { icon: ReactNode; title: string; text: string; on: boolean; onToggle: (v: boolean) => void; children?: ReactNode }) {
  return (
    <div className="misc">
      <div className="feature misc-head">
        {icon}
        <h4>{title}</h4>
        <p>{text}</p>
        <Toggle on={on} onChange={onToggle} label={title} />
      </div>
      <AnimatePresence initial={false}>
        {on && children && (
          <motion.div className="misc-body" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.3, ease }}>
            <div className="misc-in">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function MiscTab({ cfg, edit, defs, bikeId, link }: { cfg: Config; edit: (f: (c: Config) => void) => void; defs: Defaults; bikeId: string; link: Link }) {
  const l = cfg.lights
  const [gearsOpen, setGearsOpen] = useState(cfg.gears.off.length > 0)
  const dl = defs.config.lights
  return (
    <div className="features misc-list">
      <RidingSection key={bikeId} bikeId={bikeId} link={link} />

      <MiscRow icon={<Icon.Gauge />} title={t('Restrict speed')} text={t('Stock top speeds: 25 km/h in the EU, 32 km/h in the US.')}
        on={cfg.restrict} onToggle={(v) => edit((c) => {
          c.restrict = v
          for (const r of ['EU', 'US'] as const) c.regions[r].curves = c.regions[r].curves.map((p, i) => p && cutCurve(p, curveEnd(c, r, i)))
        })} />

      <MiscRow icon={<Icon.Pulse />} title={t('Walk assist')} text={t('Hold boost for a light 10 % push while you walk the bike, up to 6 km/h.')}
        on={cfg.drive === 'walk'} onToggle={(v) => edit((c) => { c.drive = v ? 'walk' : 'off' })}>
        <DriveNote />
      </MiscRow>

      <MiscRow icon={<Icon.Bolt />} title={t('Thumb throttle')} text={t('Hold boost to ride without pedalling, at your assist level and curve. Replaces walk assist.')}
        on={cfg.drive === 'throttle'} onToggle={(v) => edit((c) => { c.drive = v ? 'throttle' : 'off' })}>
        <DriveNote />
      </MiscRow>

      <MiscRow icon={<Icon.Light />} title={t('Lights that follow your speed')} text={t('Dimmed when walking, brighter as you ride faster.')}
        on={l.on} onToggle={(v) => edit((c) => { c.lights.on = v })}>
        <div className="bands">
          <Band label={t('Walking')} sub={t('below {walkBelowKmh} km/h', { walkBelowKmh: l.walkBelowKmh })} pct={l.walkPct}
            kmh={l.walkBelowKmh} kmhMin={1} kmhMax={l.midBelowKmh - 1}
            onPct={(v) => edit((c) => { c.lights.walkPct = v })} onKmh={(v) => edit((c) => { c.lights.walkBelowKmh = v })} />
          <Band label={t('Riding')} sub={t('{walkBelowKmh} to {midBelowKmh} km/h', { walkBelowKmh: l.walkBelowKmh, midBelowKmh: l.midBelowKmh })} pct={l.midPct} pctMin={35}
            kmh={l.midBelowKmh} kmhMin={l.walkBelowKmh + 1} kmhMax={30}
            onPct={(v) => edit((c) => { c.lights.midPct = v })} onKmh={(v) => edit((c) => { c.lights.midBelowKmh = v })} />
          <Band label={t('Fast')} sub={t('from {midBelowKmh} km/h', { midBelowKmh: l.midBelowKmh })} pct={l.highPct} onPct={(v) => edit((c) => { c.lights.highPct = v })} />
          <Band label={t('Low battery')} sub={t('any speed')} pct={l.lowBatteryPct} onPct={(v) => edit((c) => { c.lights.lowBatteryPct = v })} />
        </div>
        {!same({ ...l, on: true }, { ...dl, on: true }) && (
          <div className="settings-foot"><Button kind="ghost" small icon={<Icon.Reset size={15} />} onClick={() => edit((c) => { c.lights = { ...dl, on: true } })}>{t('Reset to default')}</Button></div>
        )}
      </MiscRow>

      <MiscRow icon={<Icon.Gear />} title={t('Disable gears')} text={t('Leave gears out of the automatic and manual shifting.')}
        on={gearsOpen || cfg.gears.off.length > 0} onToggle={(v) => { setGearsOpen(v); if (!v) edit((c) => { c.gears.off = [] }) }}>
        <p className="faint gears-hint">{t('Click a gear to switch it off.')}</p>
        <div className="gears">
          {[1, 2, 3, 4].map((g) => {
            const off = cfg.gears.off.includes(g)
            const can = defs.removableGears.includes(g) && (off || cfg.gears.off.length < 3)
            return (
              <button key={g} className={`gear${off ? ' off' : ''}`} disabled={!can}
                title={can ? undefined : t('At least one gear stays on')}
                onClick={() => edit((c) => { c.gears.off = off ? c.gears.off.filter((x) => x !== g) : [...c.gears.off, g].sort() })}>
                <span className="gear-box">{off ? <Icon.X size={14} /> : <Icon.Check size={14} />}</span>
                {t('Gear')}{' '}{g}
              </button>
            )
          })}
        </div>
        <p className="muted gears-note">{gearNote(cfg.gears.off)}</p>
      </MiscRow>

    </div>
  )
}

function DriveNote() {
  return (
    <>
      <p className="muted drive-note">{t('Starts after holding boost for half a second and stops when you let go. While you pedal, boost works as usual. Holding boost at a standstill no longer changes the assist level or switches the bike off: use the app, or hold the horn. Does not work in region JP.')}</p>
      <p className="note drive-note">{t('Assist without pedalling may not be legal on public roads in some countries, including the EU.')}</p>
    </>
  )
}

function gearNote(off: number[]): string {
  const on = [1, 2, 3, 4].filter((g) => !off.includes(g))
  if (off.length === 0) return t('All four gears in use.')
  if (on.length === 1) return t('Stays in gear {v0}.', { v0: on[0] })
  const list = t('{a} and {b}', { a: on.slice(0, -1).join(', '), b: on[on.length - 1] })
  const skip = on.some((g, i) => i > 0 && g - on[i - 1] > 1)
  return t(skip ? 'Shifts between gears {list}, skipping the gears in between at the speed it would normally reach the next one.' : 'Shifts between gears {list}.', { list }) +
    ' ' + t('At a stop it goes back to gear {n}.', { n: on[0] })
}

function Band({ label, sub, pct, pctMin = 0, onPct, kmh, kmhMin, kmhMax, onKmh }: {
  label: string; sub: string; pct: number; pctMin?: number; onPct: (v: number) => void; kmh?: number; kmhMin?: number; kmhMax?: number; onKmh?: (v: number) => void
}) {
  return (
    <div className="band">
      <div className="band-top"><h4>{label}</h4><span className="faint">{sub}</span></div>
      <div className="band-ctl">
        <span className="faint">{t('Brightness')}</span>
        <span className="stepper">
          <button disabled={pct <= pctMin} onClick={() => onPct(clamp(pct - 1, pctMin, 100))}>−</button>
          <span className="stepper-v">{pct} %</span>
          <button disabled={pct >= 100} onClick={() => onPct(clamp(pct + 1, pctMin, 100))}>+</button>
        </span>
      </div>
      {kmh !== undefined && onKmh && (
        <div className="band-ctl">
          <span className="faint">{t('Until')}</span>
          <span className="stepper">
            <button disabled={kmh <= (kmhMin ?? 0)} onClick={() => onKmh(r1(clamp(kmh - 1, kmhMin ?? 0, kmhMax ?? 25.5)))}>−</button>
            <span className="stepper-v">{kmh} km/h</span>
            <button disabled={kmh >= (kmhMax ?? 25.5)} onClick={() => onKmh(r1(clamp(kmh + 1, kmhMin ?? 0, kmhMax ?? 25.5)))}>+</button>
          </span>
        </div>
      )}
    </div>
  )
}

function ProfileSheet({ open, onClose, profiles, onSave }: { open: boolean; onClose: () => void; profiles: Profile[]; onSave: (name: string) => Promise<number> }) {
  const [name, setName] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setName(''); setErr(null) } }, [open])
  const exists = profiles.some((p) => p.name.toLowerCase() === name.trim().toLowerCase())
  const save = async (): Promise<void> => {
    setBusy(true); setErr(null)
    try { await onSave(name.trim()); onClose() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Sheet open={open} onClose={onClose}>
      <span className="eyebrow">{t('Profile')}</span>
      <h2>{t('Save as profile')}</h2>
      <p className="muted">{t('Profiles can be used for any bike on this computer.')}</p>
      <input className="text-input" autoFocus placeholder={t('Name, e.g. Track day')} value={name} maxLength={40}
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
