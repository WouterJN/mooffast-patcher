import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { api, bikeEntries, usePatch, useStation } from './api.ts'
import { BikeView } from './BikeView.tsx'
import { ConnectView } from './ConnectView.tsx'
import { DebugView } from './DebugView.tsx'
import { HelpView } from './HelpView.tsx'
import { JobView } from './JobView.tsx'
import { LogsView } from './LogsView.tsx'
import { StartView } from './StartView.tsx'
import { StockWarning } from './StockWarning.tsx'
import { TermsView } from './TermsView.tsx'
import { Badge, Logo, Spinner, spring } from './ui.tsx'
import { LANGS, lang, setLang, t } from './i18n.ts'

type Route = { page: 'start' } | { page: 'bikes' } | { page: 'help' } | { page: 'terms' } | { page: 'bike'; id: string } | { page: 'debug'; id: string } | { page: 'logs'; id: string }
const parse = (): Route => {
  const h = decodeURIComponent(location.hash.slice(2))
  if (!h) return { page: 'start' }
  if (h === 'bikes') return { page: 'bikes' }
  if (h === 'help') return { page: 'help' }
  if (h === 'terms') return { page: 'terms' }
  const [id, sub] = h.split('/')
  return sub === 'debug' ? { page: 'debug', id } : sub === 'logs' ? { page: 'logs', id } : { page: 'bike', id }
}
const go = (to: string): void => { location.hash = to ? `/${to}` : '' }

export function App() {
  const { state, online } = useStation()
  const patch = usePatch()
  const [route, setRoute] = useState<Route>(parse)
  const [hidden, setHidden] = useState<Set<string>>(new Set())

  useEffect(() => {
    const f = (): void => { setRoute(parse()); window.scrollTo({ top: 0 }) }
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])

  const heldId = route.page === 'bike' || route.page === 'debug' || route.page === 'logs' ? route.id : null
  useEffect(() => {
    const send = (): void => { void api('POST', '/api/ble/hold', { bikeId: heldId }).catch(() => {}) }
    send()
    if (!heldId) return
    const t = window.setInterval(send, 15_000)
    return () => window.clearInterval(t)
  }, [heldId])

  if (!state || !patch) {
    return <div className="boot"><Logo /><Spinner size={22} /></div>
  }

  const asking = !state.terms && route.page !== 'start' && route.page !== 'help'
  const entries = bikeEntries(state)
  const bikeId = route.page === 'bike' ? route.id : null
  const current = bikeId ? entries.find((e) => e.id === bikeId) : undefined
  const job = current?.job && !hidden.has(current.job.id) ? current.job : null
  const elsewhere = state.jobs.filter((j) => j.running && j.bikeId !== bikeId)

  return (
    <MotionConfig reducedMotion="user">
      <header className="topbar">
        <div className="topbar-in">
          <button className="topbar-logo" onClick={() => go('')} aria-label={t('Start')}><Logo /></button>
          <nav className="topbar-end">
            {state.demo && <Badge tone="warn">{t('Demo bikes')}</Badge>}
            {!online && <Badge tone="bad">{t('Reconnecting…')}</Badge>}
            {(route.page === 'start' || asking) && <LangPicker />}
            <AnimatePresence>
              {elsewhere.map((j) => {
                const e = entries.find((x) => x.id === j.bikeId)
                return (
                  <motion.button key={j.id} className="running-pill" onClick={() => go(j.bikeId)}
                    initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={spring}>
                    <Spinner size={14} /> {e?.name ?? j.bikeId}
                  </motion.button>
                )
              })}
            </AnimatePresence>
          </nav>
        </div>
      </header>

      <main className="app">
        <AnimatePresence mode="wait">
          {route.page === 'start' && <StartView key="start" state={state} onStart={() => go('bikes')} />}
          {(asking || route.page === 'terms') && <TermsView key="terms" accepted={state.terms} onBack={() => go(state.terms ? 'help' : '')} />}
          {route.page === 'help' && <HelpView key="help" state={state} onBack={() => go('bikes')} />}
          {!asking && route.page === 'bikes' && <ConnectView key="bikes" state={state} version={patch.version} onOpen={go} />}
          {!asking && route.page === 'debug' && <DebugView key={`debug-${route.id}`} state={state} id={route.id} onBack={() => go(route.id)} onLogs={() => go(`${route.id}/logs`)} />}
          {!asking && route.page === 'logs' && <LogsView key={`logs-${route.id}`} state={state} id={route.id} onBack={() => go(`${route.id}/debug`)} />}
          {!asking && route.page === 'bike' && <BikeView key={`bike-${route.id}`} state={state} patch={patch} id={route.id} onBack={() => go('bikes')} onDebug={() => go(`${route.id}/debug`)} />}
        </AnimatePresence>
      </main>

      <AnimatePresence>
        {job && current && <JobView key={job.id} job={job} name={current.name}
          onClose={() => setHidden((h) => new Set(h).add(job.id))} />}
      </AnimatePresence>
      <StockWarning missing={state.stockMissing} />
    </MotionConfig>
  )
}

function LangPicker() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: MouseEvent): void => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', off); window.addEventListener('keydown', esc)
    return () => { window.removeEventListener('mousedown', off); window.removeEventListener('keydown', esc) }
  }, [open])
  const cur = LANGS.find((l) => l.id === lang) ?? LANGS[0]
  return (
    <div className="lang" ref={ref}>
      <button className="lang-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={cur.name} onClick={() => setOpen(!open)}>
        <span>{cur.short}</span>
        <motion.svg width="10" height="10" viewBox="0 0 10 10" animate={{ rotate: open ? 180 : 0 }} transition={spring}><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></motion.svg>
      </button>
      <AnimatePresence>
        {open && (
          <motion.ul className="lang-menu" role="listbox" initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.98 }} transition={{ duration: 0.16 }}>
            {LANGS.map((l) => (
              <li key={l.id}>
                <button role="option" aria-selected={l.id === lang} className={l.id === lang ? 'on' : ''} onClick={() => { setOpen(false); setLang(l.id) }}>
                  <span className="lang-short">{l.short}</span><span>{l.name}</span>
                </button>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  )
}
