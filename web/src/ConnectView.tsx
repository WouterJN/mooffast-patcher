import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { type BikeEntry, type CableBike, type State, WEB, ago, api, backend, bikeEntries, firmwareLabel, sortBikes } from './api.ts'
import { Badge, BikeImage, Button, Icon, Signal, Spinner, ease, spring } from './ui.tsx'
import { t, tx } from './i18n.ts'

export function ConnectView({ state, version, onOpen }: { state: State; version: string; onOpen: (id: string) => void }) {
  const bikes = sortBikes(bikeEntries(state).filter((b) => b.cable || b.ble || b.saved))

  return (
    <motion.div className="page connect" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.35, ease }}>
      <h1>{t('Connect to the bike')}</h1>
      <div className="card methods">
        <PortPanel state={state} />
        <BluetoothPanel state={state} />
        <div className="method">
          <div className="method-head">
            <div className="method-icon"><Icon.Info size={20} /></div>
            <div className="method-title">
              <h3>{t('How to & FAQ')}</h3>
              <span className="muted">{t('Connecting to the debug port, and questions')}</span>
            </div>
            <Button kind="outline" small onClick={() => { location.hash = '/help' }}>{t('Open')}</Button>
          </div>
        </div>
      </div>

      <section className="connect-list">
        <div className="list-head">
          <h2>{t('Bikes')}</h2>
          {bikes.length > 0 && <span className="faint">{bikes.length}</span>}
        </div>
        {bikes.length === 0
          ? <EmptyList />
          : (
            <div className="card list">
              <AnimatePresence initial={false}>
                {bikes.map((b) => <BikeRow key={b.id} b={b} version={version} onOpen={onOpen} />)}
              </AnimatePresence>
            </div>
          )}
      </section>

    </motion.div>
  )
}

function PortPanel({ state }: { state: State }) {
  const ports: CableBike[] = state.cable
  const waiting = ports.filter((p) => p.status !== 'ready' && p.status !== 'busy')
  const ready = ports.length - waiting.length
  return (
    <div className="method">
      <div className="method-head">
        <div className={`method-icon${ready ? ' on' : ''}`}><Icon.Port size={20} /></div>
        <div className="method-title">
          <h3>{t('Debug port')}</h3>
          <span className="muted">{ports.length === 0 ? t('No UART adapter found') : ready ? t(ready === 1 ? '1 bike connected' : '{n} bikes connected', { n: ready }) : t('Adapter found')}</span>
        </div>
        {backend?.serial && !state.demo && <Button kind="outline" small onClick={() => void backend?.addPort().catch(() => {})}>{t('Connect')}</Button>}
      </div>
      {ports.length === 0 && <p className="method-text">{!WEB ? t('Plug a UART adapter into the debug port and switch the bike on. It is detected by itself.')
        : backend?.serial ? t('Plug a UART adapter into the debug port, switch the bike on and press Connect.') : t('This browser can\'t do this. Use Google Chrome or Microsoft Edge on a computer.')}</p>}
      <AnimatePresence initial={false}>
        {waiting.map((p) => (
          <motion.div key={p.path} className={`port-state ${p.status}`} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={spring}>
            <div className="port-state-in">
              {p.status === 'connecting' ? <Spinner size={16} /> : p.status === 'asleep' ? <Icon.Power size={16} /> : <Icon.Warning size={16} />}
              <div>
                <div>{p.status === 'connecting' ? t('Reading the bike…') : p.status === 'asleep' ? t('Press the power button on the bike') : t('Adapter problem')}</div>
                <div className="mono faint">{p.status === 'error' ? tx(p.message) : p.path.replace('/dev/', '')}</div>
              </div>
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}

function BluetoothPanel({ state }: { state: State }) {
  const { scanning, scanUntil, message } = state.ble
  const nearby = state.ble.found.filter((f) => f.mac).length
  const left = useCountdown(scanning ? scanUntil : null)
  const total = WEB && !state.demo ? 4 : 30
  const blocked = WEB && !backend?.bluetooth
  const [err, setErr] = useState<string | null>(null)
  return (
    <div className="method">
      <div className="method-head">
        <div className={`method-icon${scanning ? ' on' : ''}`}><Icon.Bluetooth size={20} /></div>
        <div className="method-title">
          <h3>{t('Bluetooth')}</h3>
          <span className="muted">{scanning ? t('Scanning · {left} s', { left }) : nearby ? t(nearby === 1 ? '1 bike nearby' : '{n} bikes nearby', { n: nearby }) : t('Not scanning')}</span>
        </div>
        <Button kind={scanning ? 'ghost' : 'outline'} small disabled={blocked} onClick={() => void api('POST', '/api/ble/scan', { on: !scanning }).catch((e: Error) => setErr(e.message))}>
          {scanning ? t('Stop') : nearby ? t('Scan again') : t('Scan')}
        </Button>
      </div>
      <AnimatePresence initial={false}>
        {scanning && (
          <motion.div className="scan-track" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.i initial={false} animate={{ width: `${(left / total) * 100}%` }} transition={{ ease: 'linear', duration: 1 }} />
          </motion.div>
        )}
      </AnimatePresence>
      <p className="method-text">{scanning ? t('Keep the bike awake and the VanMoof app closed on nearby phones.')
        : blocked ? t('This browser can\'t do this. Use Google Chrome or Microsoft Edge on a computer.')
        : t('Finds bikes nearby.')}</p>
      {err && <p className="method-text">{err}</p>}
      {message && state.ble.status === 'unavailable' && <p className="method-text">{tx(message)}</p>}
    </div>
  )
}

function useCountdown(until: number | null): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!until) return
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [until])
  return until ? Math.max(0, Math.ceil((until - now) / 1000)) : 0
}

function EmptyList() {
  return (
    <motion.div className="card empty-list" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease }}>
      <h3>{t('No bikes yet')}</h3>
      <p className="muted">{t('Connect a UART adapter to the debug port, or scan over Bluetooth.')}</p>
    </motion.div>
  )
}

const rowMotion = {
  layout: true, initial: { opacity: 0, height: 0 }, animate: { opacity: 1, height: 'auto' },
  exit: { opacity: 0, height: 0 }, transition: spring,
} as const

function BikeRow({ b, version, onOpen }: { b: BikeEntry; version: string; onOpen: (id: string) => void }) {
  const tone = b.firmware === 'mooffast' ? 'accent' : b.firmware === 'custom' ? 'warn' : 'plain'
  const busy = b.job?.running
  return (
    <motion.div className="row" {...rowMotion}>
      <motion.button className="row-in" onClick={() => onOpen(b.id)} whileTap={{ scale: 0.99 }}>
        <BikeImage model={b.model} className="thumb" />
        <div className="row-main">
          <div className="row-title">{b.name}</div>
          <div className="row-sub">
            {b.firmware !== 'unknown' && <Badge tone={tone}>{firmwareLabel(b.firmware, version)}</Badge>}
            {b.saved?.hasKeys ? <Badge><Icon.Key size={12} /> {t('Keys saved')}</Badge> : null}
            {b.cable?.info?.rsoc != null && <Badge><Icon.Battery size={12} /> {b.cable.info.rsoc} %</Badge>}
          </div>
        </div>
        <div className="row-end">
          {busy ? <Badge tone="accent"><Spinner size={12} /> {t('Installing')}</Badge>
            : b.cable ? <span className={`via ${b.cable.status === 'ready' ? 'ok' : 'warn'}`}><Icon.Port size={16} /> {b.cable.status === 'ready' ? t('Debug port') : t('Asleep')}</span>
            : b.ble ? <span className="via ok"><Signal rssi={b.ble.rssi} /> {t('Nearby')}</span>
            : <span className="via faint">{b.saved?.lastSeen ? `Seen ${ago(b.saved.lastSeen)}` : t('Added by hand')}</span>}
          <Icon.Chevron size={18} className="chev" />
        </div>
      </motion.button>
    </motion.div>
  )
}
