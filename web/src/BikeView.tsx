import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { type BikeEntry, type Patch, type State, api, bikeEntries, defaultName, when } from './api.ts'
import { ConfigCard } from './ConfigCard.tsx'
import { Badge, BikeImage, Button, Help, Icon, Sheet, Signal, Spinner, ease, spring } from './ui.tsx'
import { locale, t, tx } from './i18n.ts'

interface InstallRow { id: number; action: string; via: string; startedAt: number; finishedAt: number | null; ok: number | null; summary: string | null }

export function BikeView({ state, patch, id, onBack, onDebug }: { state: State; patch: Patch; id: string; onBack: () => void; onDebug: () => void }) {
  const recentErrors = useRecentErrors(id)
  const live = bikeEntries(state).find((x) => x.id === id) ?? null
  const last = useRef<BikeEntry | null>(null)
  if (live) last.current = live
  const b = live ?? (last.current ? { ...last.current, cable: null, ble: null, job: null } : null)
  const [confirm, setConfirm] = useState<'mooffast' | 'stock' | null>(null)
  const [history, setHistory] = useState<InstallRow[]>([])
  const [renaming, setRenaming] = useState(false)
  const [forget, setForget] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [bleInfo, setBleInfo] = useState(false)
  const [bleErr, setBleErr] = useState<string | null>(null)
  const jobKey = b?.job ? `${b.job.id}${b.job.running}` : ''

  useEffect(() => { void api('POST', `/api/bikes/${id}/refresh`).catch(() => {}) }, [id])
  useEffect(() => { void api<InstallRow[]>('GET', `/api/bikes/${id}/installs`).then(setHistory).catch(() => setHistory([])) }, [id, jobKey])

  if (!b) {
    return (
      <motion.div className="page" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
        <BackBar onBack={onBack} />
        <div className="empty"><h2>{t('This bike isn\'t connected')}</h2><p className="muted">{t('Connect it over the debug port or scan over Bluetooth.')}</p></div>
      </motion.div>
    )
  }

  const cableReady = b.cable?.status === 'ready'
  const hasKeys = !!b.saved?.hasKeys
  const via: 'cable' | 'bluetooth' | null = cableReady ? 'cable' : b.ble && hasKeys ? 'bluetooth' : null
  const link = b.job?.running ? 'install' : cableReady || b.cable?.status === 'busy' ? 'cable' : via
  const why = via ? null
    : b.cable && b.cable.status === 'asleep' ? t('Wake the bike: press its power button')
    : b.cable && b.cable.status !== 'ready' ? (b.cable.message ? tx(b.cable.message) : t('Connecting…'))
    : b.ble ? t('The keys of this bike are not saved yet. Extract and save the bike\'s keys to install the patch.')
    : t('Connect the bike over the debug port, or scan over Bluetooth')
  const info = b.cable?.info
  const installed = b.firmware === 'mooffast'

  return (
    <motion.div className="page bike" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: 0.4, ease }}>
      <BackBar onBack={onBack} />

      <header className="bike-head">
        <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.5, ease }}>
          <BikeImage model={b.model} className="bike-stage" eager />
        </motion.div>
        <div>
          <h1 className="bike-name">
            {b.name}
            {b.saved && <button className="icon-btn" onClick={() => setRenaming(true)} title={t('Rename')}><Icon.Pencil size={16} /></button>}
          </h1>
          <div className="bike-meta">
            <span>{b.model === 'X3' ? 'VanMoof X3' : 'VanMoof S3'}</span>
          </div>
          {history.length > 0 && <button className="text-link" onClick={() => setShowHistory(true)}>{t('View history')}</button>}
          <div className="bike-chips">
            {b.cable && <Badge tone={cableReady ? 'ok' : 'warn'}><Icon.Port size={13} /> {cableReady ? t('Debug port') : b.cable.status === 'asleep' ? t('Asleep: press power') : t('Connecting')}</Badge>}
            <Badge tone={hasKeys ? 'ok' : 'plain'}><Icon.Key size={13} /> {hasKeys ? t('Keys saved') : t('Keys not saved yet')}</Badge>
            {b.ble && <Badge tone="ok"><Signal rssi={b.ble.rssi} /> {t('Connected')}</Badge>}
            {!b.cable && !b.ble && (state.ble.connecting === b.id
              ? <Badge><Spinner size={12} /> {t('Connecting')}</Badge>
              : <Badge onClick={state.ble.status === 'unavailable' ? undefined : () => void api('POST', '/api/ble/connect', { bikeId: b.id }).catch(() => {})}
                  title={t('Look for this bike over Bluetooth')}>{t('Not connected')}</Badge>)}
            {info?.rsoc != null && <Badge tone={info.rsoc < 30 ? 'bad' : 'plain'}><Icon.Battery size={13} /> {info.rsoc} %</Badge>}
            {info?.region && <Badge><Icon.Globe size={13} /> {info.region}</Badge>}
          </div>
        </div>
      </header>

      <div className="grid">
        <motion.section className={`card status ${b.firmware}`} layout transition={spring}>
          <div className="status-top">
            <span className="eyebrow">{t('Firmware')}</span>
            <div className="status-actions">
              {installed && <Badge tone="accent">{t('Mooffast')}</Badge>}
              <button className={`debug-btn${recentErrors ? ' warn' : ''}`} onClick={onDebug}
                title={recentErrors ? t(recentErrors === 1 ? '1 error in the last 5 minutes' : '{n} errors in the last 5 minutes', { n: recentErrors }) : undefined}>
                {recentErrors > 0 && <Icon.Warning size={14} />}{t('Debug')}
              </button>
            </div>
          </div>
          <h2>{installed ? t('Mooffast Patch is installed')
            : b.firmware === 'stock' ? t('Stock firmware')
            : b.firmware === 'custom' ? t('This bike runs custom firmware')
            : t('Not read yet')}</h2>
          {!installed && <p className="muted">{b.firmware === 'stock' ? t('Factory firmware 1.9.3 with motorware {motor}.', { motor: info?.motorware ?? b.saved?.motorware ?? 'S.0.00.22' })
            : b.firmware === 'custom' ? t('From another build. Installing replaces it with the Mooffast Patch.')
            : t('Connect over the debug port to read the firmware.')}</p>}
          <dl className="facts">
            <div><dt>{t('Mainware')}</dt><dd>{info?.mainVersion ? `${info.mainVersion} · ${kindLabel(info.mainKind)}` : b.saved?.mainStamp ? `1.09.03 · ${b.firmware === 'stock' ? t('Stock') : t('Patched')}` : '—'}</dd></div>
            <div><dt>{t('Motorware')}</dt><dd>{info?.motorware ? `${info.motorware} · ${kindLabel(info.motorKind)}` : b.saved?.motorware ? `${b.saved.motorware} · ${/^[SX]\.0\.00\.(\d|1\d|2[0-2])$/.test(b.saved.motorware) ? t('Stock') : t('Patched')}` : '—'}</dd></div>
            <div><dt>{t('Bluetooth')}</dt><dd className="dd-tools">{info?.bleware ?? '—'}
              {info?.bleKind && info.bleKind !== 'stock' && (
                <button className="icon-btn warn" title={t('Not the stock Bluetooth firmware')} onClick={() => setBleInfo(true)}><Icon.Info size={16} /></button>
              )}</dd></div>
          </dl>
        </motion.section>

        <KeysCard bike={b} canExtract={cableReady && !b.job?.running} />
      </div>

      <ConfigCard bikeId={b.id} patch={patch} firmware={b.firmware} link={link} />

      <section className="actions-bar">
        <div className="actions-text">
          {why ? <span className="muted"><Icon.Warning size={16} /> {why}</span>
            : <span className="muted">{via === 'cable' ? t('Ready to patch over cable') : t('Ready to patch over Bluetooth')}</span>}
        </div>
        <div className="actions-btns">
          <Button kind="ghost" disabled={!via || !!b.job?.running} onClick={() => setConfirm('stock')} icon={<Icon.Reset size={18} />}>{t('Reset to stock')}</Button>
          <Button disabled={!via || !!b.job?.running} onClick={() => setConfirm('mooffast')}>
            {t('Install Mooffast Patch')}
          </Button>
        </div>
      </section>

      <ConfirmSheet action={confirm} bike={b} via={via} onClose={() => setConfirm(null)} />
      <RenameSheet open={renaming} bike={b} onClose={() => setRenaming(false)} onForget={() => { setRenaming(false); setForget(true) }} />
      <Sheet open={bleInfo} onClose={() => setBleInfo(false)}>
        <h2>{info?.bleKind === 'keyreader' ? t('Key reader Bluetooth firmware') : t('Not the stock Bluetooth firmware')}</h2>
        {info?.bleKind === 'keyreader'
          ? <p className="muted">{t('This is the stock Bluetooth firmware with one extra command that reads the bike\'s keys. It was installed to extract the keys and works like stock otherwise.')}</p>
          : <p className="muted">{t('The Bluetooth chip runs a build with a different compile date than the stock firmware, so it was changed by another patch.')}</p>}
        <p className="muted">{t('Restoring installs the stock Bluetooth firmware 2.4.01 over the debug port. Afterwards the bike switches off: press the power button to switch it back on. Keys saved on this computer stay saved.')}</p>
        {bleErr && <p className="note bad">{bleErr}</p>}
        <div className="sheet-actions">
          <Button kind="ghost" onClick={() => setBleInfo(false)}>{t('Close')}</Button>
          <Button disabled={!cableReady || !!b.job?.running} onClick={() => {
            setBleErr(null)
            void api('POST', '/api/jobs', { bikeId: b.id, action: 'bleware', via: 'cable' })
              .then(() => setBleInfo(false)).catch((e: Error) => setBleErr(e.message))
          }}>{t('Restore stock')}</Button>
        </div>
        {!cableReady && <p className="faint small-note">{t('Connect the bike over the debug port to restore.')}</p>}
      </Sheet>
      <Sheet open={showHistory} onClose={() => setShowHistory(false)}>
        <h2>{t('History')}</h2>
        <HistoryList rows={history} />
        <div className="sheet-actions"><Button onClick={() => setShowHistory(false)}>{t('Close')}</Button></div>
      </Sheet>
      <Sheet open={forget} onClose={() => setForget(false)}>
        <h2>{t('Forget {name}?', { name: b.name })}</h2>
        <p className="muted">{t('Removes the bike and its saved keys from this station. The bike itself is not changed. To patch it again later, collect the keys again.')}</p>
        <div className="sheet-actions">
          <Button kind="ghost" onClick={() => setForget(false)}>{t('Cancel')}</Button>
          <Button kind="danger" onClick={() => { void api('DELETE', `/api/bikes/${b.id}`).then(() => { setForget(false); onBack() }) }}>{t('Forget bike')}</Button>
        </div>
      </Sheet>
    </motion.div>
  )
}

const kindLabel = (k: 'stock' | 'patched' | null | undefined): string => k === 'stock' ? t('Stock') : k === 'patched' ? t('Patched') : '?'

function HistoryList({ rows }: { rows: InstallRow[] }) {
  const [order, setOrder] = useState<'new' | 'old'>('new')
  const sorted = [...rows].sort((x, y) => order === 'new' ? y.startedAt - x.startedAt : x.startedAt - y.startedAt)
  const what = (h: InstallRow): string => h.action === 'keys' ? t('Extracted the bike\'s keys')
    : h.action === 'bleware' ? t('Restored stock Bluetooth firmware')
    : h.action === 'mooffast' ? t('Installed the Mooffast Patch') : t('Reset to stock firmware')
  const result = (h: InstallRow): [string, string] => h.ok === 1 ? [t('Done'), 'ok'] : h.ok === 0 ? [h.summary?.startsWith('Stopped') ? t('Stopped') : t('Failed'), 'bad'] : [t('Running'), '']
  return (
    <>
      <div className="history-head">
        <span className="faint">{rows.length} {rows.length === 1 ? 'entry' : 'entries'}</span>
        <div className="seg small">
          {(['new', 'old'] as const).map((o) => (
            <button key={o} className={order === o ? 'on' : ''} onClick={() => setOrder(o)}>
              {order === o && <motion.span layoutId="seg-history" className="seg-bg" transition={spring} />}
              <span>{o === 'new' ? t('Newest') : t('Oldest')}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="history">
        {sorted.map((h) => {
          const d = new Date(h.startedAt)
          const [label, tone] = result(h)
          return (
            <motion.div layout key={h.id} className="history-row" transition={spring}>
              <div className="history-date">
                <span>{d.toLocaleDateString(locale, { day: 'numeric', month: 'short' })}</span>
                <span className="faint">{d.getFullYear()} · {d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}</span>
              </div>
              <div className="history-main">
                <span>{what(h)}</span>
                <span className="faint">{h.via === 'cable' ? t('Over cable') : t('Over Bluetooth')}{h.ok === 0 && h.summary ? ` · ${h.summary}` : ''}</span>
              </div>
              <span className={`history-result ${tone}`}>{label}</span>
            </motion.div>
          )
        })}
      </div>
    </>
  )
}

function BackBar({ onBack }: { onBack: () => void }) {
  return <button className="back" onClick={onBack}><Icon.Back size={18} /> {t('All bikes')}</button>
}

function KeysCard({ bike, canExtract }: { bike: BikeEntry; canExtract: boolean }) {
  const has = !!bike.saved?.hasKeys
  const hasMkey = !!bike.saved?.keysHasMkey
  const [keys, setKeys] = useState<{ ukey: string; mkey: string } | null>(null)
  const [show, setShow] = useState(false)
  const [entering, setEntering] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [account, setAccount] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [rejectInfo, setRejectInfo] = useState(false)
  const rejectedAt = bike.saved?.keysRejectedAt ?? null
  const [copied, setCopied] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { setKeys(null); setShow(false) }, [bike.id, has])

  const load = async (): Promise<{ ukey: string; mkey: string } | null> => {
    if (keys) return keys
    try { const k = await api<{ ukey: string; mkey: string }>('GET', `/api/bikes/${bike.id}/keys`); setKeys(k); return k } catch (e) { setErr((e as Error).message); return null }
  }
  const copy = async (which: 'ukey' | 'mkey'): Promise<void> => {
    const k = await load(); if (!k) return
    await navigator.clipboard.writeText(k[which]); setCopied(which); setTimeout(() => setCopied(null), 1400)
  }
  const extract = async (): Promise<void> => {
    setErr(null)
    try { await api('POST', '/api/jobs', { bikeId: bike.id, action: 'keys', via: 'cable' }) } catch (e) { setErr((e as Error).message) }
  }
  const row = (label: string, which: 'ukey' | 'mkey') => {
    const missing = which === 'mkey' && has && !hasMkey
    return (
      <div className="key-row">
        <span className="key-label">{label}</span>
        <span className={`key-value mono${has && !missing ? '' : ' faint'}`}>
          {missing ? t('Not collected') : !has ? t('N/A') : show && keys ? keys[which].match(/.{4}/g)!.join(' ') : '•••• •••• •••• •••• •••• •••• •••• ••••'}
        </span>
        {has && !missing && <button className="icon-btn" title={`Copy ${label}`} onClick={() => void copy(which)}>{copied === which ? <Icon.Check size={16} /> : <Icon.Copy size={16} />}</button>}
      </div>
    )
  }

  return (
    <section className="card keys">
      <div className="status-top">
        <span className="eyebrow">{t('Keys')}</span>
        <div className="keys-tools">
          {has && rejectedAt && <button className="icon-btn warn" title={t('The bike rejected these keys')} onClick={() => setRejectInfo(true)}><Icon.Warning size={17} /></button>}
          {has && <button className="icon-btn" title={show ? t('Hide keys') : t('Show keys')} onClick={() => { void load().then((k) => k && setShow(!show)) }}>{show ? <Icon.EyeOff size={17} /> : <Icon.Eye size={17} />}</button>}
          {has && <button className="icon-btn" title={t('Remove keys')} onClick={() => setRemoving(true)}><Icon.Trash size={17} /></button>}
          <Help title={t('About the keys')}>
            <p>{t('Every bike has its own keys. The firmware is sent encrypted with them, so they are needed to install the patch.')}</p>
            <p>{t('There are two ways to collect them. Over the debug port the station reads both the session key (UKEY) and the manufacturer key (MKEY). Signing in with your VanMoof account fetches only the UKEY.')}</p>
            <p>{t('The UKEY alone is enough to install over Bluetooth, so no cable is needed; without the MKEY that install is noticeably slower. They stay saved on this computer.')}</p>
            <p>{t('If you already know them, enter them manually: each key is 32 hex characters. The MKEY may be left empty.')}</p>
          </Help>
        </div>
      </div>
      <div className="key-rows">
        {row('UKEY', 'ukey')}
        {row('MKEY', 'mkey')}
      </div>
      {!has && (
        <div className="keys-actions">
          <Button small onClick={() => setChoosing(true)}>{t('Collect keys')}</Button>
          <Button small kind="ghost" onClick={() => setEntering(true)}>{t('Enter manually')}</Button>
        </div>
      )}
      {err && <p className="note bad">{err}</p>}
      <ChooseKeysSheet open={choosing} bike={bike} canExtract={canExtract}
        onClose={() => setChoosing(false)}
        onExtract={() => { setChoosing(false); void extract() }}
        onAccount={() => { setChoosing(false); setAccount(true) }} />
      <AccountSheet open={account} bike={bike} onClose={() => setAccount(false)} />
      <KeysSheet open={entering} bike={bike} onClose={() => setEntering(false)} />
      <Sheet open={removing} onClose={() => setRemoving(false)}>
        <h2>{t('Remove the keys?')}</h2>
        <p className="muted">{t('The keys of {name} are deleted from this computer. To install the patch again, collect them again or enter them manually. The bike itself is not changed.', { name: bike.name })}</p>
        <div className="sheet-actions">
          <Button kind="ghost" onClick={() => setRemoving(false)}>{t('Cancel')}</Button>
          <Button kind="danger" onClick={() => { void api('DELETE', `/api/bikes/${bike.id}/keys`).then(() => setRemoving(false)) }}>{t('Remove keys')}</Button>
        </div>
      </Sheet>
      <Sheet open={rejectInfo} onClose={() => setRejectInfo(false)}>
        <h2>{t('The bike rejected these keys')}</h2>
        <p className="muted">{bike.saved?.keysSource === 'manual' ? t('During an install attempt on {when} the bike refused the saved keys, which were entered manually. They don\'t belong to this bike, so installing over Bluetooth won\'t work with them.', { when: rejectedAt ? when(rejectedAt) : '' }) : t('During an install attempt on {when} the bike refused the saved keys. They don\'t belong to this bike, so installing over Bluetooth won\'t work with them.', { when: rejectedAt ? when(rejectedAt) : '' })}</p>
        <p className="muted">{t('Remove them and collect the keys again, or enter the right ones manually.')}</p>
        <div className="sheet-actions">
          <Button kind="ghost" onClick={() => setRejectInfo(false)}>{t('Close')}</Button>
          <Button kind="danger" onClick={() => { setRejectInfo(false); setRemoving(true) }}>{t('Remove keys')}</Button>
        </div>
      </Sheet>
    </section>
  )
}

function KeysSheet({ open, bike, onClose }: { open: boolean; bike: BikeEntry; onClose: () => void }) {
  const [ukey, setUkey] = useState('')
  const [mkey, setMkey] = useState('')
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { if (open) { setUkey(''); setMkey(''); setErr(null) } }, [open])
  const save = async (): Promise<void> => {
    if (!ukey.trim()) return
    try { await api('PUT', `/api/bikes/${bike.id}/keys`, { ukey, mkey }); onClose() } catch (e) { setErr((e as Error).message) }
  }
  return (
    <Sheet open={open} onClose={onClose}>
      <form style={{ display: 'contents' }} onSubmit={(e) => { e.preventDefault(); void save() }}>
        <h2>{t('Enter keys')}</h2>
        <p className="muted">{t('For {name}. Each key is 32 hex characters; spaces and colons are ignored. The MKEY may be left empty — the UKEY alone installs over Bluetooth, just slower. If the bike rejects them during an install, a warning shows here.', { name: bike.name })}</p>
        <label className="field"><span>UKEY</span>
          <input className="mono" autoFocus value={ukey} onChange={(e) => setUkey(e.target.value)} spellCheck={false} autoComplete="off" /></label>
        <label className="field"><span>{t('MKEY (optional)')}</span>
          <input className="mono" value={mkey} onChange={(e) => setMkey(e.target.value)} spellCheck={false} autoComplete="off" /></label>
        {err && <p className="note bad">{err}</p>}
        <div className="sheet-actions">
          <Button kind="ghost" onClick={onClose}>{t('Cancel')}</Button>
          <Button type="submit" disabled={!ukey.trim()}>{t('Save keys')}</Button>
        </div>
      </form>
    </Sheet>
  )
}

function ChooseKeysSheet({ open, bike, canExtract, onClose, onExtract, onAccount }:
  { open: boolean; bike: BikeEntry; canExtract: boolean; onClose: () => void; onExtract: () => void; onAccount: () => void }) {
  return (
    <Sheet open={open} onClose={onClose}>
      <h2>{t('Collect the keys of {name}', { name: bike.name })}</h2>
      <p className="muted">{t('Pick how to get the keys. Either way they stay saved on this computer.')}</p>
      <div className="choose">
        <button className="choice" disabled={!canExtract} onClick={onExtract}>
          <span className="choice-icon"><Icon.Port size={22} /></span>
          <span className="choice-text">
            <strong>{t('Service port')}</strong>
            <small>{t('Read the UKEY and MKEY over the debug port cable. Fastest installs afterwards.')}</small>
          </span>
        </button>
        <button className="choice" onClick={onAccount}>
          <span className="choice-icon"><Icon.Bluetooth size={22} /></span>
          <span className="choice-text">
            <strong>{t('VanMoof account')}</strong>
            <small>{t('Sign in to fetch the UKEY, no cable needed. Bluetooth installs work but are slower.')}</small>
          </span>
        </button>
      </div>
      {!canExtract && <p className="faint small-note">{t('Connect the bike over the debug port to use the service port option.')}</p>}
      <div className="sheet-actions"><Button kind="ghost" onClick={onClose}>{t('Cancel')}</Button></div>
    </Sheet>
  )
}

function AccountSheet({ open, bike, onClose }: { open: boolean; bike: BikeEntry; onClose: () => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setEmail(''); setPassword(''); setErr(null); setBusy(false) } }, [open])
  const canSubmit = !busy && !!email.trim() && !!password
  const submit = async (): Promise<void> => {
    if (!canSubmit) return
    setBusy(true); setErr(null)
    try {
      const r = await api<{ bikes: { mac: string }[]; matched: boolean | null }>('POST', '/api/vanmoof/import', { email, password, bikeId: bike.id })
      if (r.matched === false) setErr(t('Signed in, but this bike isn\'t on that account. Keys of {n} other bike(s) were saved.', { n: r.bikes.length }))
      else onClose()
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Sheet open={open} onClose={onClose}>
      <form style={{ display: 'contents' }} onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <h2>{t('Sign in to VanMoof')}</h2>
        <p className="muted">{t('Your VanMoof account email and password are used once to fetch this bike\'s UKEY. They go to VanMoof encrypted and are not saved.')}</p>
        <label className="field"><span>{t('Email')}</span>
          <input type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} spellCheck={false} autoComplete="username" /></label>
        <label className="field"><span>{t('Password')}</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} spellCheck={false} autoComplete="current-password" /></label>
        {err && <p className="note bad">{err}</p>}
        <div className="sheet-actions">
          <Button kind="ghost" onClick={onClose}>{t('Cancel')}</Button>
          <Button type="submit" disabled={!canSubmit}>{busy ? t('Signing in…') : t('Sign in')}</Button>
        </div>
      </form>
    </Sheet>
  )
}

function ConfirmSheet({ action, bike, via, onClose }: { action: 'mooffast' | 'stock' | null; bike: BikeEntry; via: 'cable' | 'bluetooth' | null; onClose: () => void }) {
  const [region, setRegion] = useState<'keep' | 'EU' | 'US'>('keep')
  const [restoreBle, setRestoreBle] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const start = async (): Promise<void> => {
    setBusy(true); setErr(null)
    try {
      await api('POST', '/api/jobs', { bikeId: bike.id, action, via, region: region === 'keep' ? null : region, restoreBluetooth: restoreBle })
      onClose()
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const mooffast = action === 'mooffast'
  return (
    <Sheet open={action !== null} onClose={onClose}>
      <span className="eyebrow">{via === 'bluetooth' ? t('Over Bluetooth') : t('Over the debug port')}</span>
      <h2>{mooffast ? t('Install Mooffast Patch') : t('Reset to stock firmware')}</h2>
      <p className="muted">{mooffast
        ? (via === 'bluetooth' ? t('{name} gets the Mooffast mainware and motorware.', { name: bike.name }) : t('{name} gets the Mooffast mainware and motorware and the Mooffast startup sound.', { name: bike.name }))
        : (via === 'bluetooth' ? t('{name} goes back to factory mainware 1.9.3 and motorware {motor}.', { name: bike.name, motor: bike.model === 'X3' ? 'X.0.00.22' : 'S.0.00.22' }) : t('{name} goes back to factory mainware 1.9.3, motorware {motor} and the factory startup sound.', { name: bike.name, motor: bike.model === 'X3' ? 'X.0.00.22' : 'S.0.00.22' }))}</p>
      <ul className="checklist">
        <li><Icon.Battery size={16} /> {t('Battery at 30 % or more')}</li>
        <li><Icon.Power size={16} /> {t('Bike switched on; keep the charger disconnected')}</li>
        <li><Icon.Port size={16} /> {via === 'bluetooth' ? t('Keep the bike within a metre, phone app closed') : t('Don\'t unplug the UART adapter while it installs')}</li>
      </ul>
      {via === 'bluetooth' && !bike.saved?.keysHasMkey && (
        <p className="note">{t('Only the UKEY is saved for this bike, so this will take an alternative Bluetooth install path. The install will take longer than you\'re used to.')}</p>
      )}
      {via === 'cable' && (
        <label className="field"><span>{t('Region after the install')}</span>
          <div className="seg small">
            {(['keep', 'EU', 'US'] as const).map((r) => (
              <button key={r} className={region === r ? 'on' : ''} onClick={() => setRegion(r)}>
                {region === r && <motion.span layoutId="seg-region" className="seg-bg" transition={spring} />}
                <span>{r === 'keep' ? `${t('Keep')}${bike.cable?.info?.region ? ` (${bike.cable.info.region})` : ''}` : r}</span>
              </button>
            ))}
          </div>
        </label>
      )}
      {!mooffast && via === 'cable' && (
        <label className="check">
          <input type="checkbox" checked={restoreBle} onChange={(e) => setRestoreBle(e.target.checked)} />
          <span>{t('Also restore stock Bluetooth firmware')}{' '}<small className="faint">{t('(removes the key reader; the keys stay saved here)')}</small></span>
        </label>
      )}
      {err && <p className="note bad">{err}</p>}
      <div className="sheet-actions">
        <Button kind="ghost" onClick={onClose}>{t('Cancel')}</Button>
        <Button kind={mooffast ? 'primary' : 'outline'} disabled={busy} onClick={() => void start()} icon={mooffast ? undefined : <Icon.Reset size={18} />}>
          {mooffast ? t('Start install') : t('Reset to stock')}
        </Button>
      </div>
    </Sheet>
  )
}

function RenameSheet({ open, bike, onClose, onForget }: { open: boolean; bike: BikeEntry; onClose: () => void; onForget: () => void }) {
  const [name, setName] = useState(bike.saved?.name ?? '')
  useEffect(() => { if (open) setName(bike.saved?.name ?? '') }, [open, bike.saved?.name])
  return (
    <Sheet open={open} onClose={onClose}>
      <h2>{t('Rename')}</h2>
      <label className="field"><span>{t('Name')}</span>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={defaultName(bike.id, bike.model)} /></label>
      <div className="sheet-actions split">
        <button className="link danger" onClick={onForget}><Icon.Trash size={15} /> {t('Forget this bike')}</button>
        <div>
          <Button kind="ghost" onClick={onClose}>{t('Cancel')}</Button>
          <Button onClick={() => { void api('PATCH', `/api/bikes/${bike.id}`, { name: name.trim() || null }).then(onClose) }}>{t('Save')}</Button>
        </div>
      </div>
    </Sheet>
  )
}

function useRecentErrors(id: string): number {
  const [n, setN] = useState(0)
  useEffect(() => {
    let live = true
    const check = (): void => { api<{ recent: number }>('GET', `/api/bikes/${id}/errors`).then((r) => { if (live) setN(r.recent) }, () => {}) }
    check()
    const t = setInterval(check, 10_000)
    return () => { live = false; clearInterval(t) }
  }, [id])
  return n
}
