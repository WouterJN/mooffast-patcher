import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { WEB } from './api.ts'
import { type State, api, bikeEntries } from './api.ts'
import { Button, Icon, Sheet, Spinner, ease, spring } from './ui.tsx'
import { t } from './i18n.ts'

export function HelpView({ state, onBack }: { state: State; onBack: () => void }) {
  return (
    <motion.div className="page help" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.35, ease }}>
      <button className="back" onClick={onBack}><Icon.Back size={18} /> {t('All bikes')}</button>
      <h1>{t('How to & FAQ')}</h1>
      <DebugPortGuide />
      <Faq state={state} />
      <section className="faq">
        <h3>{t('Terms of use')}</h3>
        <div className="card list">
          <button className="faq-q" onClick={() => { location.hash = '/terms' }}>
            <span>{state.terms ? t('Read or save the terms you agreed to') : t('Read the terms')}</span>
            <span><Icon.Chevron size={18} /></span>
          </button>
        </div>
      </section>
    </motion.div>
  )
}

const TOOLS: { name: string; what: string; buy?: { label: string; url: string }[] }[] = [
  { name: t('USB UART adapter'), what: t('One with a 3.3 V setting. It connects the bike to this computer.'), buy: [
    { label: 'USB-C', url: 'https://www.amazon.nl/dp/B0FJX3HVTY' },
    { label: 'USB-A', url: 'https://www.amazon.nl/dp/B07TS3GPQ1' },
  ] },
  { name: t('Jumper cables'), what: t('Female on one end, to fit on the adapter\'s pins.'), buy: [
    { label: t('Jumper cables'), url: 'https://www.amazon.nl/dp/B0D91D3K3W' },
  ] },
  { name: t('Torx security bit T30'), what: t('For the seat post.') },
  { name: t('Torx security bit T8'), what: t('For the cartridge screws on the top tube.') },
]

function DebugPortGuide() {
  const [open, setOpen] = useState(false)
  return (
    <article className="card guide">
      <button className="guide-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <div className="method-icon on"><Icon.Port size={20} /></div>
        <div className="guide-title">
          <h2>{t('Connect to the debug port')}</h2>
          <p className="muted">{t('The debug port sits behind the rear light, at the back of the cartridge. Once a UART adapter is on it, this computer can read and patch the bike over a cable.')}</p>
        </div>
        <motion.span className="guide-toggle" animate={{ rotate: open ? 45 : 0 }} transition={spring}><Icon.Plus size={18} /></motion.span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div className="guide-body" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.35, ease }}>
      <h3>{t('What you need')}</h3>
      <ul className="tools">
        {TOOLS.map((x) => <li key={x.name}><Icon.Check size={16} /><div><strong>{x.name}</strong><span className="muted">{x.what}</span>
          {x.buy && <span className="buy">{x.buy.map((b) => <a key={b.url} href={b.url} target="_blank" rel="noopener noreferrer">{t('{what} on Amazon ↗', { what: b.label })}</a>)}</span>}</div></li>)}
      </ul>
      <p className="faint">{t('All of these can be bought on Amazon.')}</p>

      <h3>{t('Steps')}</h3>
      <ol className="guide-steps">
        <li>
          <strong>{t('Remove the seat post')}</strong>
          <p className="muted">{t('Unlock the bike first, or the alarm goes off. Undo the seat post bolt with the T30 bit and pull the seat post out.')}</p>
        </li>
        <li>
          <strong>{t('Unscrew the cartridge')}</strong>
          <p className="muted">{t('The cartridge is held by screws on the top tube. Undo them with the T8 bit; the cartridge can\'t slide until they\'re out.')}</p>
        </li>
        <li>
          <strong>{t('Slide the cartridge back and take off the rear light cap')}</strong>
          <p className="muted">{t('Slide the cartridge backwards until you can reach the rear light screws. You don\'t need to take it out all the way. Unscrew these and the cap comes off. Behind it is the debug port, with its coloured wires.')}</p>
          <div className="guide-video">
            <iframe src="https://www.youtube-nocookie.com/embed/ybkFPR-Zhc0?start=13&rel=0" title={t('Removing and reinstalling the smart cartridge')}
              allow="encrypted-media; picture-in-picture; fullscreen" referrerPolicy="strict-origin-when-cross-origin" loading="lazy" allowFullScreen />
          </div>
          <p className="faint">{t('How to remove and reinstall the smart cartridge.')}</p>
        </li>
        <li>
          <strong>{t('Set the adapter to 3.3 V')}</strong>
          <p className="muted">{t('Most adapters have a small switch or jumper for 3.3 V or 5 V. Always use 3.3 V: 5 V can damage the bike.')}</p>
        </li>
        <li>
          <strong>{t('Connect the wires')}</strong>
          <p className="muted">{t('Match the colours as in the picture. Three wires go to the adapter; the yellow one stays free.')}</p>
          <WiringDiagram />
          <WiringTable />
        </li>
        <li>
          <strong>{t('Plug the adapter in')}</strong>
          <p className="muted">{t('Plug the adapter into this computer.')}</p>
          <figure className="guide-photo">
            <PhotoZoom src={`${import.meta.env.BASE_URL}help/debug-port-wired.webp`} alt={t('Jumper cables connected to the debug port\'s wires behind the rear light')} />
            <figcaption className="muted">{t('Jumper cables on the debug port. Here the orange wire was pulled out of the port\'s plug, because some jumper cables are slightly thicker than usual. That\'s no problem: the jumper cable goes straight onto the orange wire\'s pin.')}</figcaption>
          </figure>
        </li>
        <li>
          <strong>{t('Put the smart cartridge back')}</strong>
          <p className="muted">{t('Slide the smart cartridge back in with the adapter still connected, and screw it in firmly with the T8 bit. The video above shows how.')}</p>
        </li>
        <li>
          <strong>{t('Switch the bike on')}</strong>
          <p className="muted">{t('Press the bike\'s power button. The bike shows up under Debug port by itself.')}</p>
        </li>
      </ol>

          </motion.div>
        )}
      </AnimatePresence>
    </article>
  )
}

function PhotoZoom({ src, alt }: { src: string; alt: string }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent): void => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [open])
  return (
    <>
      <button className="photo-zoom" onClick={() => setOpen(true)} aria-label={t('View the picture larger')}>
        <img src={src} alt={alt} loading="lazy" />
      </button>
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div className="lightbox" onClick={() => setOpen(false)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25, ease }}>
              <motion.img src={src} alt={alt} initial={{ scale: 0.94 }} animate={{ scale: 1 }} exit={{ scale: 0.96 }} transition={{ duration: 0.3, ease }} />
              <button className="lightbox-close" aria-label={t('Close')}><Icon.X size={20} /></button>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  )
}

const WIRES = [
  { color: '#1a1a1a', edge: '#8a8a8a', name: t('Black'), pin: 'GND' },
  { color: '#2fbf71', edge: '#2fbf71', name: t('Green'), pin: 'RX' },
  { color: '#ff8a3d', edge: '#ff8a3d', name: t('Orange'), pin: 'TX' },
] as const
const YELLOW = '#f5c542'

function WiringDiagram() {
  const ys = [78, 138, 198, 258]
  return (
    <svg className="wiring" viewBox="0 0 640 300" role="img" aria-label={t('Black to GND, green to RX, orange to TX, yellow to nothing; adapter set to 3.3 volts; never connect VCC')}>
      <text x="50" y="30" className="w-cap" textAnchor="middle">{t('Bike')}</text>
      <rect x="26" y="50" width="48" height="236" rx="8" fill="#f7f7f7" />
      {ys.map((y) => <rect key={y} x="40" y={y - 9} width="20" height="18" rx="3" fill="#3c3c3c" />)}

      {WIRES.map((w, i) => (
        <g key={w.name}>
          <line x1="60" y1={ys[i]} x2="470" y2={ys[i]} stroke={w.edge} strokeWidth="12" strokeLinecap="round" />
          <line x1="60" y1={ys[i]} x2="470" y2={ys[i]} stroke={w.color} strokeWidth="8" strokeLinecap="round" />
          <rect x="196" y={ys[i] - 15} width="148" height="30" rx="15" fill="#141414" stroke={w.edge} strokeWidth="1.5" />
          <text x="270" y={ys[i] + 5} className="w-label" textAnchor="middle">{w.name} → {w.pin}</text>
        </g>
      ))}

      <line x1="60" y1={ys[3]} x2="190" y2={ys[3]} stroke={YELLOW} strokeWidth="8" strokeLinecap="round" />
      <rect x="186" y={ys[3] - 13} width="26" height="26" rx="4" fill="#cfcfcf" transform={`rotate(-8 199 ${ys[3]})`} />
      <text x="226" y={ys[3] + 5} className="w-note">{t('Yellow: leave it free')}</text>

      <text x="550" y="30" className="w-cap" textAnchor="middle">{t('UART adapter')}</text>
      <rect x="470" y="40" width="160" height="252" rx="12" fill="#28292a" stroke="#3c3c3c" strokeWidth="2" />
      {['GND', 'RX', 'TX', 'VCC'].map((p, i) => (
        <g key={p}>
          <circle cx="486" cy={ys[i]} r="7" fill={i === 3 ? '#3c3c3c' : '#f1ff3b'} />
          <text x="502" y={ys[i] + 5} className={i === 3 ? 'w-pin off' : 'w-pin'}>{p}</text>
        </g>
      ))}
      <path d={`M478 ${ys[3] - 8}l16 16m0-16l-16 16`} stroke="#ff5c5c" strokeWidth="3" strokeLinecap="round" />
      <text x="548" y={ys[3] + 5} className="w-note bad">{t('never')}</text>

      <rect x="566" y="62" width="46" height="24" rx="6" fill="#f1ff3b" />
      <text x="589" y="79" className="w-sw on" textAnchor="middle">3.3V</text>
    </svg>
  )
}

function WiringTable() {
  return (
    <div className="wire-rows">
      {WIRES.map((w) => (
        <div className="wire-row" key={w.name}>
          <span className="wire-dot" style={{ background: w.color, boxShadow: `0 0 0 1.5px ${w.edge}` }} />
          <span>{t('{wire} to {pin}', { wire: w.name, pin: w.pin })}</span>
        </div>
      ))}
      <div className="wire-row">
        <span className="wire-dot" style={{ background: YELLOW }} />
        <span>{t('{wire} to nothing', { wire: t('Yellow') })}</span>
      </div>
      <div className="wire-row">
        <span className="wire-dot x"><Icon.X size={12} /></span>
        <span>{t('VCC on the adapter stays empty')}</span>
      </div>
      <p className="faint wire-tip">{t('Nothing shows up? Swap the green and orange wires. That\'s harmless. On some adapters RX and TX are labelled RXD and TXD.')}</p>
    </div>
  )
}

const FAQ: { q: string; a: string; action?: 'clearLog' }[] = [
  { q: t('Is logging in with my VanMoof account safe?'), a: t('Yes. Your email and password are encrypted on your device and go to VanMoof\'s own servers only. They are used once, to fetch the keys of the bikes on your account, and are never saved. Nobody else can see them, including the makers of this patcher.\n\nOnly your bikes\' UKEYs are saved, on this device. Signing in changes nothing on your account or your bike, and you can remove the keys at any time on the bike\'s page.\n\nThis patcher isn\'t made by VanMoof, but it is open source, so anyone can check what happens with your login. Prefer not to sign in? Read the keys over the debug port, or enter the UKEY by hand.') + (WEB ? `\n\n${t('This web version sends your login through a small relay, because browsers aren\'t allowed to call VanMoof directly. It is encrypted before it leaves this page, so the relay can\'t read it.')}` : '') },
  { q: t('Why does Bluetooth take so long without the MKEY?'), a: t('Sending takes about 9 minutes instead of about 40 seconds. Installing on the bike itself takes the same time, and the result is the same. Keep the bike close and awake until it is done.\n\nWant it faster? Read the keys over the debug port once. The station saves the MKEY, and every install over Bluetooth after that is fast.') },
  { q: t('How do I make my pedal speed slower at higher speeds?'), a: t('Fit a smaller rear sprocket. The motor drives the front wheel and only sees wheel speed, so the sprocket changes how fast you pedal, not how the motor behaves. Going from the stock 22T to 16T lowers your cadence by about 27 % at the same speed.\n\n16T is the absolute lowest that is still comfortable, and only for stronger, athletic riders: the first pedal strokes when riding away get noticeably heavier. Anything between 16T and 22T is a trade-off: fewer teeth means slower pedalling at speed, but a heavier ride-away.\n\nWith a smaller sprocket your first pedal stroke turns more slowly, so assist can start late when you ride away. Lower "Pedal start" in the MOTOR tab: assist then starts after less of a crank turn.') },
  { q: t('Can the bike handle higher speeds?'), a: t('The top speed is capped at ~45 km/h. What changes is how fast everything turns, so brakes, tyres and the front wheel work harder. Keep the brakes and tyres in good shape, check the tyre pressure often, and get used to the higher speeds step by step.') },
  { q: t('The bike falls asleep too quickly'), action: 'clearLog', a: t('If the bike switches off about a minute after you turn it on, it is usually restarting, not sleeping: the restarted bike starts in standby and goes to sleep a few seconds later.\n\nThe cause is a line in the bike\'s log that is too long. The VanMoof app copies the bike\'s log over Bluetooth about once a minute, and a line over 256 characters crashes the bike during that copy. As long as the line is in the log, it happens again after every wake.\n\nThe fix is to clear the log stored on the bike. Close the VanMoof app on your phone first, or switch off its Bluetooth, so it can\'t copy the log before it is cleared. The station saves the bike\'s log on this computer before clearing it.') },
  { q: t('Is this safe to do?'), a: t('Motor: at 45 km/h the wheel turns about 329 rpm, and the motor inside the hub about 4,100 rpm. The motor\'s current limit stays at the stock 35 A, so it is turned faster, not pushed harder.\n\nElectronics: a spinning motor generates about 1 V per km/h. The battery voltage limits how fast the motor can drive, so in practice the top speed ends around 42 km/h on a full battery, about 42 V. The highest peak measured in testing was 45 V. The controller\'s capacitors are rated for 50 V and its gate driver for 60 V, so even that peak stays below both.\n\nBattery: a full pack is 42 V. It handles about 20 A continuously and peaks of 28 to 30 A; the highest measured in testing was 26.8 A.\n\nThe bike\'s logs and battery data were read and compared over 250+ km of riding tests. Every build is checked before it\'s sent, and Reset to stock puts the factory firmware back.\n\nRiding faster always brings more risk: wear a helmet, ride within your limits, and keep it to places where higher speeds are allowed.') },
  { q: t('The bike pulls too hard in slow, tight turns. How do I fix that?'), a: t('Give that level a curve. Start it low at 0 km/h, for example 30 %, and let it rise to the level\'s full assist by 12 to 15 km/h. Slow turns get a gentle push, and from the last point on the bike keeps that value, so riding at speed doesn\'t change.') },
  { q: t('Why does my top speed drop as the battery empties?'), a: t('The motor\'s top speed depends on the battery voltage, which falls as the battery empties. The highest speeds need a well-charged battery; from about half charge and lower, expect the top end to come down.') },
]

function Faq({ state }: { state: State }) {
  const [open, setOpen] = useState<number | null>(null)
  const onPort = bikeEntries(state).find((b) => b.cable?.status === 'ready')
  return (
    <section className="faq">
      <h3>{t('Questions')}</h3>
      <div className="card list">
        {FAQ.map((f, i) => (
          <div className="faq-item" key={f.q}>
            <button className="faq-q" onClick={() => setOpen(open === i ? null : i)}>
              <span>{f.q}</span>
              <motion.span animate={{ rotate: open === i ? 45 : 0 }} transition={spring}><Icon.Plus size={18} /></motion.span>
            </button>
            <AnimatePresence initial={false}>
              {open === i && (
                <motion.div className="faq-a" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.3, ease }}>
                  {f.a.split('\n\n').map((x, k) => <p key={k}>{x}</p>)}
                  {f.action === 'clearLog' && <ClearLog id={onPort?.id ?? null} name={onPort?.name ?? null} />}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        ))}
      </div>
    </section>
  )
}

function ClearLog({ id, name }: { id: string | null; name: string | null }) {
  const [open, setOpen] = useState(false)
  const [closed, setClosed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const go = async (): Promise<void> => {
    if (!id) return
    setBusy(true); setErr(null)
    try { await api('POST', `/api/bikes/${id}/logclr`); setDone(t('The bike\'s log is cleared and the issue should be resolved.')); setOpen(false) }
    catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <div className="faq-action">
      {done ? <p className="ok-note"><Icon.Check size={16} /><span>{done}</span></p> : (
        <>
          <Button kind="outline" small disabled={!id} onClick={() => { setClosed(false); setOpen(true) }}>{t('Clear the bike\'s log')}</Button>
          {!id ? <span className="faint">{t('Connect the bike over the debug port and wake it first.')}</span> : <span className="faint">{name}</span>}
        </>
      )}
      <Sheet open={open} onClose={() => !busy && setOpen(false)}>
        <h2>{t('Clear the bike\'s log')}</h2>
        <p className="muted">{t('Close the VanMoof app on your phone first (or switch off your phone\'s Bluetooth). If the app is open, it can copy the log and crash the bike before the log is cleared.')}</p>
        <label className="confirm-row">
          <input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} />
          <span>{t('The VanMoof app is closed')}</span>
        </label>
        {err && <p className="note bad">{err}</p>}
        <div className="sheet-actions">
          <Button kind="ghost" onClick={() => setOpen(false)} disabled={busy}>{t('Cancel')}</Button>
          <Button disabled={!closed || !id || busy} onClick={() => void go()} icon={busy ? <Spinner size={16} /> : undefined}>{busy ? t('Saving and clearing…') : t('Clear the log')}</Button>
        </div>
      </Sheet>
    </div>
  )
}
