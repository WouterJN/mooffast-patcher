import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { type Job, api, jobLog, saveText } from './api.ts'
import { Button, Icon, Spinner, ease, spring } from './ui.tsx'
import { t, tx } from './i18n.ts'

export function JobView({ job, name, onClose }: { job: Job; name: string; onClose: () => void }) {
  const done = job.steps.filter((s) => s.state === 'done' || s.state === 'skipped').length
  const running = job.steps.findIndex((s) => s.state === 'running')
  const raw = Math.min(1, (done + (running >= 0 ? 0.9 * (job.progress ?? 0.35) : 0)) / job.steps.length)
  const peak = useRef(0)
  peak.current = Math.max(peak.current, raw)
  const overall = peak.current
  const finished = !job.running && job.ok !== null
  const [logOpen, setLogOpen] = useState(false)
  const [log, setLog] = useState('')
  const logRef = useRef<HTMLPreElement>(null)
  const tick = job.steps.map((s) => s.state).join() + job.running
  useEffect(() => {
    if (!logOpen) return
    let stop = false
    const load = (): void => { void jobLog(job.id).then((x) => { if (!stop) setLog(x) }) }
    load()
    const t = job.running ? setInterval(load, 1500) : null
    return () => { stop = true; if (t) clearInterval(t) }
  }, [logOpen, job.id, tick])
  useEffect(() => { const el = logRef.current; if (el) el.scrollTop = el.scrollHeight }, [log])
  const mooffast = job.action === 'mooffast'
  const keysOnly = job.action === 'keys'
  const ble = job.action === 'bleware'
  const title = finished
    ? ble ? (job.ok ? t('Stock Bluetooth firmware restored') : t('Restoring stopped'))
    : job.ok ? (keysOnly ? t('Keys saved') : mooffast ? t('Mooffast Patch installed') : t('Back to stock firmware')) : (keysOnly ? t('Extracting the keys stopped') : t('The install stopped'))
    : ble ? t('Restoring stock Bluetooth firmware') : keysOnly ? t('Extracting the keys') : mooffast ? t('Installing Mooffast Patch') : t('Restoring stock firmware')

  const dismiss = (): void => { void api('DELETE', `/api/jobs/${job.id}`).catch(() => {}); onClose() }

  return (
    <motion.div className="job" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
      <motion.div className="job-panel" initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }} transition={spring}>
        <div className="job-head">
          <Ring value={finished ? 1 : overall} state={finished ? (job.ok ? 'ok' : 'bad') : 'run'} />
          <div>
            <span className="eyebrow">{name}</span>
            <AnimatePresence mode="wait">
              <motion.h1 key={title} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.3, ease }}>{title}</motion.h1>
            </AnimatePresence>
            {!finished && <p className="muted">{job.canCancel ? t('Everything runs by itself. Keep the bike switched on.') : t('Writing firmware: don\'t unplug the adapter or switch the bike off.')}</p>}
            {finished && !job.ok && <p className="note bad">{tx(job.error)}</p>}
          </div>
        </div>

        <ol className="steps">
          {job.steps.map((s, i) => (
            <motion.li key={i} className={`step ${s.state}`} layout transition={spring}
              initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} style={{ transitionDelay: `${i * 30}ms` }}>
              <span className="step-icon">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span key={s.state} initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} transition={spring}>
                    {s.state === 'running' ? <Spinner size={18} /> : s.state === 'done' ? <Icon.Check size={16} />
                      : s.state === 'failed' ? <Icon.X size={15} /> : s.state === 'skipped' ? <span className="dash" /> : <span className="hollow" />}
                  </motion.span>
                </AnimatePresence>
              </span>
              <div className="step-main">
                <div className="step-title">{tx(s.title)}</div>
                <AnimatePresence initial={false}>
                  {s.state === 'running' && job.prompt && (
                    <motion.div className="step-hint" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
                      {job.prompt.kind === 'choose-bike' ? <Icon.Bluetooth size={14} /> : <Icon.Power size={14} />} <span>{tx(job.prompt.text)}</span>
                      {job.prompt.kind === 'choose-bike' && <Button small onClick={() => void api('POST', '/api/ble/connect', { bikeId: job.bikeId }).catch(() => {})}>{t('Choose bike')}</Button>}
                    </motion.div>
                  )}
                  {s.state === 'failed' && s.detail && <motion.div className="step-detail" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>{tx(s.detail)}</motion.div>}
                </AnimatePresence>
                {s.state === 'running' && job.progress !== null && (
                  <div className="step-bar"><div className="track"><motion.i animate={{ width: `${job.progress * 100}%` }} transition={{ ease: 'linear', duration: 0.15 }} /></div>
                    <span>{Math.round(job.progress * 100)} %</span></div>
                )}
              </div>
            </motion.li>
          ))}
        </ol>

        <AnimatePresence>
          {finished && job.checks.length > 0 && (
            <motion.div className="checks" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2, ...spring }}>
              {job.checks.map((c) => (
                <div key={c.label} className={`check-row ${c.ok === null ? 'open' : c.ok ? 'ok' : 'bad'}`}>
                  {c.ok === null ? <span className="dash" /> : c.ok ? <Icon.Check size={16} /> : <Icon.X size={16} />}<span>{tx(c.label)}</span><span className="mono">{tx(c.value)}</span>
                </div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {logOpen && (
            <motion.div className="job-log" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.3, ease }}>
              <pre ref={logRef}>{log || t('Nothing yet')}</pre>
              <button className="link" onClick={() => void jobLog(job.id).then((x) => saveText(`${name}-log.txt`, x))}><Icon.Download size={15} /> {t('Download')}</button>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="job-actions">
          <button className="link" onClick={() => setLogOpen(!logOpen)}>{logOpen ? t('Hide log') : t('Show log')}</button>
          <div>
            {job.running && job.canCancel && <Button kind="ghost" onClick={() => void api('POST', `/api/jobs/${job.id}/cancel`)}>{t('Cancel')}</Button>}
            {finished && <Button onClick={dismiss}>{job.ok ? t('Done') : t('Close')}</Button>}
          </div>
        </div>
      </motion.div>
    </motion.div>
  )
}

function Ring({ value, state }: { value: number; state: 'run' | 'ok' | 'bad' }) {
  const r = 34, c = 2 * Math.PI * r
  return (
    <div className={`ring-wrap ${state}`}>
      <svg width="84" height="84" viewBox="0 0 84 84">
        <circle cx="42" cy="42" r={r} className="ring-bg" />
        <motion.circle cx="42" cy="42" r={r} className="ring-fg" strokeDasharray={c}
          animate={{ strokeDashoffset: c * (1 - value) }} transition={{ type: 'spring', stiffness: 60, damping: 18 }} />
      </svg>
      <AnimatePresence mode="wait">
        <motion.div key={state} className="ring-center" initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={spring}>
          {state === 'ok' ? <Icon.Check size={30} /> : state === 'bad' ? <Icon.X size={28} /> : <span>{Math.round(value * 100)}<small>%</small></span>}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}
