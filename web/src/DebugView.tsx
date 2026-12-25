import { AnimatePresence, motion } from 'motion/react'
import { type ReactNode, useEffect, useState } from 'react'
import { type BikeEntry, type State, api, bikeEntries } from './api.ts'
import { Badge, Button, Help, Icon, Spinner, ease } from './ui.tsx'
import { locale, t } from './i18n.ts'

interface Checkup {
  firmware: { main: string | null; stamp: string | null; motor: string | null; bluetooth: string | null; bluetoothCompile: string | null; bms: string | null; shifter: string | null }
  bike: { serial: string | null; region: string | null; distanceKm: number | null; batterySerial: string | null }
  motor: { io: string | null; error: string | null; tempC: number | null; driverTempC: number | null }
  battery: {
    charge: number | null; voltage: number | null; currentA: number | null
    designMah: number | null; fullMah: number | null; remainingMah: number | null; health: number | null
    cycleCounter: number | null; cycleRecord: number | null; trueCycles: number | null
    cells: (number | null)[]; cellSpread: number | null; cellMax: number | null; cellMin: number | null
    tempsC: (number | null)[]; switchTempC: number | null
    protections: Record<string, number | null>
    fault: string | null; faultNow?: string[]; faultRecord?: string[]
  }
}
interface Saved { id: number; takenAt: number; data: Checkup }

const COUNT = t('The number is how many times the battery has triggered it, kept in the battery itself. The battery stores no date or cause with it.')
export const PROT: Record<string, [string, string]> = {
  SCP: [t('Short circuit'), t('Short Circuit Protection: the battery switches its output off when it detects a short-circuit current.') + ' ' + COUNT],
  PDSCP: [t('Peak short circuit'), t('Peak Discharge Short Circuit Protection: short-circuit protection for current peaks while the battery is discharging.') + ' ' + COUNT],
  PDOCP: [t('Peak over-current'), t('Peak Discharge Over Current Protection: the battery switches its output off on a discharge current peak above its limit.') + ' ' + COUNT],
  DOCP1: [t('Discharge over-current 1'), t('Discharge Over Current Protection, level 1: discharge current above the first limit.') + ' ' + COUNT],
  DOCP2: [t('Discharge over-current 2'), t('Discharge Over Current Protection, level 2: discharge current above the second, higher limit.') + ' ' + COUNT],
  COCP1: [t('Charge over-current 1'), t('Charging Over Current Protection, level 1: charge current above the first limit.') + ' ' + COUNT],
  COCP2: [t('Charge over-current 2'), t('Charging Over Current Protection, level 2: charge current above the second, higher limit.') + ' ' + COUNT],
  OVP1: [t('Over-voltage 1'), t('Over Voltage Protection, level 1: a cell above the first voltage limit.') + ' ' + COUNT],
  OVP2: [t('Over-voltage 2'), t('Over Voltage Protection, level 2: a cell above the second voltage limit.') + ' ' + COUNT],
  UVP1: [t('Under-voltage 1'), t('Under Voltage Protection, level 1: a cell below the first voltage limit.') + ' ' + COUNT],
  UVP2: [t('Under-voltage 2'), t('Under Voltage Protection, level 2: a cell below the second voltage limit.') + ' ' + COUNT],
  DOTP: [t('Too hot while riding'), t('Discharge Over Temperature Protection: the cells above their temperature limit while discharging.') + ' ' + COUNT],
  DUTP: [t('Too cold while riding'), t('Discharge Under Temperature Protection: the cells below their temperature limit while discharging.') + ' ' + COUNT],
  COTP: [t('Too hot while charging'), t('Charging Over Temperature Protection: the cells above their temperature limit while charging.') + ' ' + COUNT],
  CUTP: [t('Too cold while charging'), t('Charging Under Temperature Protection: the cells below their temperature limit while charging.') + ' ' + COUNT],
  MOTP: [t('Output switch too hot'), t('MOSFET Over Temperature Protection: the battery\'s output switches above their temperature limit.') + ' ' + COUNT],
}
const protName = (k: string): string => PROT[k]?.[0] ?? k

const day = (t: number): string => new Date(t).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })
const time = (t: number): string => new Date(t).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false })
const v = (x: number | string | null | undefined, unit = ''): string => (x === null || x === undefined ? '—' : `${x}${unit}`)
export const dayLabel = (d: string): string => day(new Date(`${d}T12:00:00`).getTime())

export function DebugView({ state, id, onBack, onLogs }: { state: State; id: string; onBack: () => void; onLogs: () => void }) {
  const b: BikeEntry | undefined = bikeEntries(state).find((x) => x.id === id)
  const [saved, setSaved] = useState<Saved[]>([])
  const [sel, setSel] = useState<number | null>(null)
  const [cmp, setCmp] = useState<number | null>(null)
  const [busy, setBusy] = useState<'checkup' | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [logs, setLogs] = useState<{ days: { day: string; count: number; errors: number }[]; count: number }>({ days: [], count: 0 })
  const ready = b?.cable?.status === 'ready' && !b?.job?.running

  const load = async (): Promise<void> => {
    const c = await api<Saved[]>('GET', `/api/bikes/${id}/checkups`); setSaved(c)
    setLogs(await api('GET', `/api/bikes/${id}/logs/days`))
  }
  useEffect(() => { void load().catch(() => {}) }, [id])

  const run = async (): Promise<void> => {
    setBusy('checkup'); setErr(null)
    try {
      const r = await api<Saved>('POST', `/api/bikes/${id}/checkups`); setSel(r.id)
      await load()
    } catch (e) { setErr((e as Error).message) } finally { setBusy(null) }
  }

  const shown = saved.find((s) => s.id === sel) ?? saved[0] ?? null
  const other = cmp !== null ? saved.find((s) => s.id === cmp) ?? null : null

  return (
    <motion.div className="page debug" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: 0.4, ease }}>
      <button className="back" onClick={onBack}><Icon.Back size={18} /> {b?.name ?? t('Bike')}</button>

      <header className="debug-head">
        <div>
          <span className="eyebrow">{t('Debug')}</span>
          <h1>{b?.name ?? id}</h1>
          <p className="muted">{ready ? t('Connected over the debug port.') : b?.cable?.status === 'busy' || busy ? t('Reading the bike…') : b?.cable ? b.cable.message ?? t('Wake the bike: press its power button.') : t('Connect the bike over the debug port to run a checkup.')}</p>
        </div>
        <Button disabled={!ready || !!busy} onClick={() => void run()} icon={busy === 'checkup' ? <Spinner size={16} /> : <Icon.Pulse size={18} />}>
          {busy === 'checkup' ? t('Reading the bike…') : t('Run checkup')}
        </Button>
      </header>
      {err && <p className="note bad">{err}</p>}

      {saved.length > 0 && (
        <div className="checkup-bar">
          <label className="select">
            <span className="faint">{t('Checkup')}</span>
            <select value={shown?.id ?? ''} onChange={(e) => { setSel(+e.target.value); if (cmp === +e.target.value) setCmp(null) }}>
              {saved.map((s) => <option key={s.id} value={s.id}>{day(s.takenAt)} · {time(s.takenAt)}</option>)}
            </select>
            <Icon.Chevron size={14} className="select-chev" />
          </label>
          {saved.length > 1 && (
            <label className="select">
              <span className="faint">{t('Compare with')}</span>
              <select value={cmp ?? ''} onChange={(e) => setCmp(e.target.value ? +e.target.value : null)}>
                <option value="">{t('Nothing')}</option>
                {saved.filter((s) => s.id !== shown?.id).map((s) => <option key={s.id} value={s.id}>{day(s.takenAt)} · {time(s.takenAt)}</option>)}
              </select>
              <Icon.Chevron size={14} className="select-chev" />
            </label>
          )}
          <div className="grow" />
          {shown && <button className="icon-btn" title={t('Delete this checkup')} onClick={() => {
            void api('DELETE', `/api/bikes/${id}/checkups/${shown.id}`).then(() => { setSel(null); setCmp(null); void load() })
          }}><Icon.Trash size={16} /></button>}
        </div>
      )}

      {!shown ? (
        <div className="card empty-card">
          <h2>{t('No checkups yet')}</h2>
          <p className="muted">{t('A checkup reads the firmware, motor and battery and saves it with today\'s date, so you can compare it later.')}</p>
        </div>
      ) : (
        <AnimatePresence mode="wait">
          <motion.div key={`${shown.id}-${other?.id ?? ''}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.25, ease }}>
            {other ? <Compare a={other} b={shown} /> : <CheckupView c={shown.data} at={shown.takenAt} />}
          </motion.div>
        </AnimatePresence>
      )}

      <button className="card logs-link" onClick={onLogs}>
        <div>
          <span className="eyebrow">{t('Logs')}</span>
          <h2 className="logs-title">{t(logs.count === 1 ? '1 line saved' : '{n} lines saved', { n: logs.count.toLocaleString(locale) })}</h2>
          <p className="muted">{logs.days.length ? t(logs.days.length === 1 ? '1 day, newest {day}' : '{n} days, newest {day}', { n: logs.days.length, day: dayLabel(logs.days[0].day) }) : t('Saved as the bike logs them, while it is connected.')}
            {logs.days[0]?.errors ? <span className="logs-err"> · {t(logs.days[0].errors === 1 ? '1 error that day' : '{n} errors that day', { n: logs.days[0].errors })}</span> : null}</p>
        </div>
        <span className="logs-open">{t('Open')}{' '}<Icon.Chevron size={16} /></span>
      </button>
    </motion.div>
  )
}

function Stat({ k, value, sub, help, tone, children }: { k: string; value: string; sub?: string; help?: ReactNode; tone?: 'warn'; children?: ReactNode }) {
  return (
    <div className="stat">
      <span className="k">{k}{help && <Help title={k}>{help}</Help>}</span>
      <span className={`v${tone ? ` ${tone}` : ''}`}>{value}</span>
      {sub && <span className={`s${tone ? ` ${tone}` : ''}`}>{sub}</span>}
      {children}
    </div>
  )
}

function CheckupView({ c, at }: { c: Checkup; at: number }) {
  const bt = c.battery
  const known = bt.cells.filter((x): x is number => x !== null && x > 0)
  const avg = known.length ? known.reduce((a, x) => a + x, 0) / known.length : 0
  return (
    <>
      <p className="faint checkup-when">{t('Checked')}{' '}{day(at)} at {time(at)}</p>
      <div className="stats">
        <Stat k={t('Charge')} value={v(bt.charge, ' %')} sub={bt.remainingMah ? t('{v0} mAh left', { v0: bt.remainingMah.toLocaleString() }) : undefined} />
        <Stat k={t('Health')} value={v(bt.health, ' %')} sub={bt.fullMah ? t('{v0} of {v1} mAh', { v0: bt.fullMah.toLocaleString(), v1: bt.designMah?.toLocaleString() ?? '—' }) : undefined}
          tone={bt.health !== null && bt.health < 80 ? 'warn' : undefined}
          help={<p className="muted">{t('Full-charge capacity as a share of the design capacity. New packs read close to 100 %; below about 80 % range drops noticeably.')}</p>} />
        <Stat k={t('Cycles')} value={v(bt.cycleCounter ?? bt.cycleRecord)} />
        <Stat k={t('Voltage')} value={bt.voltage !== null ? `${bt.voltage.toFixed(2)} V` : '—'} sub={bt.cellSpread !== null ? t('cells within {cellSpread} mV', { cellSpread: bt.cellSpread }) : undefined} />
      </div>

      <div className="grid debug-grid">
        <section className="card dbg">
          <span className="eyebrow">{t('Cells')}</span>
          <div className="cells">
            {bt.cells.map((x, n) => {
              const off = x !== null && known.length > 1 && Math.abs(x - avg) > 50
              const fill = x === null ? 0 : Math.max(0, Math.min(1, (x - 3000) / 1200))
              return (
                <div key={n} className={`cell${off ? ' warn' : ''}`} title={`Cell ${n + 1}`}>
                  <div className="cell-body"><motion.i initial={{ height: 0 }} animate={{ height: `${fill * 100}%` }} transition={{ duration: 0.6, ease, delay: n * 0.03 }} /></div>
                  <b>{x !== null ? (x / 1000).toFixed(3) : '—'}</b>
                  <span>{n + 1}</span>
                </div>
              )
            })}
          </div>
          <dl className="facts">
            <div><dt>{t('Battery temperature')}</dt><dd>{bt.tempsC.map((t) => v(t, ' °C')).join(' / ')}</dd></div>
            <div><dt>{t('Output switch')}</dt><dd>{v(bt.switchTempC, ' °C')}</dd></div>
            <div><dt>{t('Current')}</dt><dd>{v(bt.currentA, ' A')}</dd></div>
            <div><dt>{t('Fault now')}</dt><dd>{bt.faultNow ? (bt.faultNow.length ? bt.faultNow.map(protName).join(', ') : t('None')) : v(bt.fault)}</dd></div>
            <div><dt>{t('Cycle counter')}</dt><dd>{v(bt.cycleCounter)}</dd></div>
            <div><dt>{t('Stored cycle count')}</dt><dd>{v(bt.cycleRecord)}</dd></div>
          </dl>
        </section>
        <section className="card dbg">
          <span className="eyebrow">{t('Motor and bike')}</span>
          <dl className="facts">
            <div><dt>{t('Motor temperature')}</dt><dd>{v(c.motor.tempC, ' °C')}</dd></div>
            <div><dt>{t('Controller temperature')}</dt><dd>{v(c.motor.driverTempC, ' °C')}</dd></div>
            <div><dt>{t('Motor error')}</dt><dd>{v(c.motor.error)}</dd></div>
            <div><dt>{t('Motor io')}</dt><dd>{v(c.motor.io)}</dd></div>
            <div><dt>{t('Distance')}</dt><dd>{c.bike.distanceKm !== null ? `${c.bike.distanceKm.toLocaleString()} km` : '—'}</dd></div>
            <div><dt>{t('Region')}</dt><dd>{v(c.bike.region)}</dd></div>
            <div><dt>{t('Serial')}</dt><dd>{v(c.bike.serial)}</dd></div>
            <div><dt>{t('Battery serial')}</dt><dd>{v(c.bike.batterySerial)}</dd></div>
          </dl>
          <span className="eyebrow sub-eyebrow">{t('Firmware')}</span>
          <dl className="facts">
            <div><dt>{t('Mainware')}</dt><dd>{v(c.firmware.main)}</dd></div>
            <div><dt>{t('Motorware')}</dt><dd>{v(c.firmware.motor)}</dd></div>
            <div><dt>{t('Bluetooth')}</dt><dd>{v(c.firmware.bluetooth)}</dd></div>
            <div><dt>{t('Battery')}</dt><dd>{v(c.firmware.bms)}</dd></div>
            <div><dt>{t('Shifter')}</dt><dd>{v(c.firmware.shifter)}</dd></div>
            <div><dt>{t('Mainware build')}</dt><dd>{v(c.firmware.stamp)}</dd></div>
          </dl>
        </section>
      </div>

      <section className="card dbg">
        <div className="status-top"><span className="eyebrow">{t('Protection events')}</span>
          <Help title={t('Protection events')}><p className="muted">{t('Lifetime counts of each time the battery stepped in. They have no dates: compare checkups to see whether a count is still rising. A count that stays put is history.')}</p></Help></div>
        <div className="prot">
          {Object.entries(bt.protections).filter(([, n]) => n === null || n >= 0).map(([k, n]) => {
            const garbled = n !== null && n < 0
            return (
              <div key={k} className={garbled ? 'garbled' : n ? 'hit' : ''}>
                <span>{protName(k)}<Help title={protName(k)}>
                  <p className="muted">{PROT[k]?.[1]}</p>
                  {garbled && <p className="muted">{t('This battery reports {n} here: not a real count. The battery stores some counters in a way that reads back as a garbled number.', { n: n.toLocaleString(locale) })}</p>}
                  <p className="faint">{k}</p>
                </Help></span>
                <b>{garbled ? t('Unreadable') : v(n)}</b>
              </div>
            )
          })}
        </div>
      </section>
    </>
  )
}

function Compare({ a, b }: { a: Saved; b: Saved }) {
  const [older, newer] = a.takenAt < b.takenAt ? [a, b] : [b, a]
  const o = older.data, n = newer.data
  const rows: [string, number | string | null, number | string | null, string?][] = [
    [t('Cycles'), o.battery.cycleCounter, n.battery.cycleCounter],
    [t('Health'), o.battery.health, n.battery.health, ' %'],
    [t('Full-charge capacity'), o.battery.fullMah, n.battery.fullMah, ' mAh'],
    [t('Cell spread'), o.battery.cellSpread, n.battery.cellSpread, ' mV'],
    [t('Lowest cell (record)'), o.battery.cellMin, n.battery.cellMin, ' mV'],
    [t('Distance'), o.bike.distanceKm, n.bike.distanceKm, ' km'],
    ...Object.keys(n.battery.protections).filter((k) => (o.battery.protections[k] ?? 0) >= 0 && (n.battery.protections[k] ?? 0) >= 0).map((k): [string, number | null, number | null] => [protName(k), o.battery.protections[k] ?? null, n.battery.protections[k] ?? null]),
    [t('Mainware'), o.firmware.stamp, n.firmware.stamp],
    [t('Motorware'), o.firmware.motor, n.firmware.motor],
  ]
  const days = Math.round((newer.takenAt - older.takenAt) / 86400000)
  return (
    <section className="card dbg compare">
      <div className="status-top"><span className="eyebrow">{t('Compare')}</span><Badge>{days === 0 ? t('same day') : t(days === 1 ? '1 day apart' : '{n} days apart', { n: days })}</Badge></div>
      <div className="cmp-row cmp-head"><span /><span>{day(older.takenAt)}</span><span>{day(newer.takenAt)}</span><span>{t('Change')}</span></div>
      {rows.map(([k, x, y, unit = '']) => {
        const d = typeof x === 'number' && typeof y === 'number' ? Math.round((y - x) * 10) / 10 : null
        const changed = d !== null ? d !== 0 : x !== y
        return (
          <div key={k} className={`cmp-row${changed ? ' changed' : ''}`}>
            <span>{k}</span><span>{v(typeof x === 'number' ? x.toLocaleString() : x, x === null ? '' : unit)}</span>
            <span>{v(typeof y === 'number' ? y.toLocaleString() : y, y === null ? '' : unit)}</span>
            <span>{d !== null ? (d === 0 ? '—' : `${d > 0 ? '+' : ''}${d.toLocaleString()}${unit}`) : changed ? t('changed') : '—'}</span>
          </div>
        )
      })}
    </section>
  )
}
