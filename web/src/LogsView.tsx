import { motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { type BikeEntry, type State, api, bikeEntries, saveText } from './api.ts'
import { dayLabel } from './DebugView.tsx'
import { Button, Icon, Spinner, ease } from './ui.tsx'
import { locale, t } from './i18n.ts'

interface Day { day: string; count: number; errors: number }
interface Line { id: number; at: number; text: string; bad: boolean }

const clock = (t: number): string => new Date(t).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
const weekday = (d: string): string => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { weekday: 'short' })

export function LogsView({ state, id, onBack }: { state: State; id: string; onBack: () => void }) {
  const b: BikeEntry | undefined = bikeEntries(state).find((x) => x.id === id)
  const [days, setDays] = useState<Day[]>([])
  const [count, setCount] = useState(0)
  const [sel, setSel] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [order, setOrder] = useState<'desc' | 'asc'>('desc')
  const [errorsOnly, setErrorsOnly] = useState(false)
  const [lines, setLines] = useState<Line[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const ready = (b?.cable?.status === 'ready' || (!!b?.ble && !!b?.saved?.hasKeys)) && !b?.job?.running

  const loadDays = async (): Promise<void> => {
    const r = await api<{ days: Day[]; count: number }>('GET', `/api/bikes/${id}/logs/days`)
    setDays(r.days); setCount(r.count)
    setSel((s) => (s && r.days.some((d) => d.day === s) ? s : r.days[0]?.day ?? null))
  }
  useEffect(() => { void loadDays().catch(() => {}) }, [id])

  useEffect(() => {
    let live = true
    const get = (): void => {
      const qs = new URLSearchParams({ order })
      if (sel) qs.set('day', sel)
      if (q.trim()) qs.set('q', q.trim())
      if (errorsOnly) qs.set('errors', '1')
      api<{ lines: Line[] }>('GET', `/api/bikes/${id}/logs?${qs}`).then((r) => { if (live) setLines(r.lines) }, () => {})
    }
    const t0 = setTimeout(get, q ? 200 : 0)
    const t = setInterval(() => { get(); void loadDays().catch(() => {}) }, 10_000)
    return () => { live = false; clearTimeout(t0); clearInterval(t) }
  }, [id, sel, q, order, errorsOnly])

  const read = async (): Promise<void> => {
    setBusy(true); setErr(null)
    try { await api('POST', `/api/bikes/${id}/logs`); await loadDays() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const download = (): void => {
    if (!lines) return
    const text = [...lines].sort((a, z) => a.at - z.at).map((l) => `${new Date(l.at).toISOString()}\t${l.text}`).join('\n')
    saveText(`${(b?.name ?? id).replace(/[^\w.-]+/g, '_')}-log-${sel ?? 'all'}.txt`, text)
  }

  return (
    <motion.div className="page debug logs-page" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: 0.4, ease }}>
      <button className="back" onClick={onBack}><Icon.Back size={18} /> {t('Debug')}</button>

      <header className="debug-head">
        <div>
          <span className="eyebrow">{t('Logs')}</span>
          <h1>{b?.name ?? id}</h1>
          <p className="muted">{t(count === 1 ? '1 line' : '{n} lines', { n: count.toLocaleString(locale) })} · {t(days.length === 1 ? '1 day' : '{n} days', { n: days.length })}</p>
        </div>
        <div className="logs-tools">
          <Button kind="outline" small disabled={!ready || busy} onClick={() => void read()} icon={busy ? <Spinner size={14} /> : undefined}>{busy ? t('Reading…') : t('Read from the bike')}</Button>
          <Button kind="ghost" small disabled={!lines?.length} onClick={download} icon={<Icon.Download size={15} />}>{t('Download')}</Button>
        </div>
      </header>
      {err && <p className="note bad">{err}</p>}

      {days.length === 0 ? (
        <div className="card empty-card"><h2>{t('No log lines yet')}</h2><p className="muted">{t('Lines are saved as the bike logs them over the debug port, or when you read the log over Bluetooth.')}</p></div>
      ) : (
        <>
          <div className="day-cards">
            {days.map((d) => (
              <button key={d.day} className={`day-card${sel === d.day ? ' on' : ''}`} onClick={() => setSel(d.day)}>
                <span className="faint">{weekday(d.day)}</span>
                <b>{dayLabel(d.day)}</b>
                <span className="day-n">{t(d.count === 1 ? '1 line' : '{n} lines', { n: d.count.toLocaleString(locale) })}{d.errors > 0 && <em><Icon.Warning size={12} /> {d.errors}</em>}</span>
              </button>
            ))}
          </div>

          <section className="card logs">
            <div className="logs-bar">
              <input className="text-input search" placeholder={sel ? `Search ${dayLabel(sel)}` : t('Search every day')} value={q} onChange={(e) => setQ(e.target.value)} />
              <div className="seg small plain">
                <button className={sel ? 'on' : ''} disabled={!days.length} onClick={() => setSel(sel ?? days[0].day)}>{t('This day')}</button>
                <button className={!sel ? 'on' : ''} onClick={() => setSel(null)}>{t('Every day')}</button>
              </div>
              <div className="seg small plain">
                <button className={order === 'desc' ? 'on' : ''} onClick={() => setOrder('desc')}>{t('Newest first')}</button>
                <button className={order === 'asc' ? 'on' : ''} onClick={() => setOrder('asc')}>{t('Oldest first')}</button>
              </div>
              <div className="seg small plain">
                <button className={!errorsOnly ? 'on' : ''} onClick={() => setErrorsOnly(false)}>{t('All lines')}</button>
                <button className={errorsOnly ? 'on' : ''} onClick={() => setErrorsOnly(true)}>{t('Errors only')}</button>
              </div>
            </div>
            <div className="log-list">
              {lines === null ? <p className="faint">{t('Loading…')}</p> : lines.length === 0 ? <p className="faint">{errorsOnly ? t('No errors here.') : t('No lines match.')}</p> : lines.slice(0, 3000).map((l) => (
                <div key={l.id} className={`log-line${l.bad ? ' bad' : ''}`}>
                  <span className="log-t">{sel ? clock(l.at) : `${new Date(l.at).toLocaleDateString(locale, { day: 'numeric', month: 'short' })} ${clock(l.at)}`}</span>
                  <span className="log-x">{l.text}</span>
                </div>
              ))}
            </div>
            {lines && lines.length > 3000 && <p className="faint logs-more">{t('Showing 3,000 of {n} lines. Narrow it down with a search, or download them all.', { n: lines.length.toLocaleString(locale) })}</p>}
          </section>
        </>
      )}
    </motion.div>
  )
}
