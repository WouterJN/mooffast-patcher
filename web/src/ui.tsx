import { AnimatePresence, motion } from 'motion/react'
import { type ReactNode, useState } from 'react'
import { createPortal } from 'react-dom'
import { t } from './i18n.ts'

export const spring = { type: 'spring', stiffness: 420, damping: 38, mass: 0.9 } as const
export const ease = [0.22, 1, 0.36, 1] as const

const icon = (d: ReactNode, size = 20) => (props: { size?: number; className?: string }) => (
  <svg width={props.size ?? size} height={props.size ?? size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={props.className}>{d}</svg>
)

export const Icon = {
  Bike: icon(<><circle cx="5.5" cy="16.5" r="3.5" /><circle cx="18.5" cy="16.5" r="3.5" /><path d="M5.5 16.5 9 9h6l3.5 7.5M9 9 7.5 6H6m6.5 10.5L9 9m6 0-2.5 7.5" /></>),
  Port: icon(<><rect x="3" y="8" width="18" height="8" rx="2" /><path d="M7 12h.01M10.3 12h.01M13.7 12h.01M17 12h.01" strokeWidth="2.4" /></>),
  Bluetooth: icon(<path d="m7 7 10 10-5 4V3l5 4L7 17" />),
  Bookmark: icon(<path d="M6.5 3.5h11v17l-5.5-4-5.5 4v-17Z" />),
  Key: icon(<><circle cx="8" cy="15" r="4" /><path d="m11 12 8.5-8.5M16 7l2.5 2.5M14 9l2 2" /></>),
  Check: icon(<path d="m5 12.5 4.5 4.5L19 7.5" />),
  X: icon(<path d="M6 6l12 12M18 6 6 18" />),
  Chevron: icon(<path d="m9 5 7 7-7 7" />),
  Back: icon(<path d="m15 5-7 7 7 7" />),
  Plus: icon(<path d="M12 5v14M5 12h14" />),
  Power: icon(<><path d="M12 3v8" /><path d="M6.4 6.6a8 8 0 1 0 11.2 0" /></>),
  Bolt: icon(<path d="M13 3 5 13.5h6L10 21l8-10.5h-6L13 3Z" />),
  Gauge: icon(<><path d="M4 16a8 8 0 1 1 16 0" /><path d="m12 16 4-5" /></>),
  Light: icon(<><path d="M9 18h6m-5 3h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.8V16h5v-.3c0-.7.4-1.4 1-1.8A6 6 0 0 0 12 3Z" /></>),
  Curve: icon(<path d="M3 6h5c4 0 5 12 9 12h4" />),
  Motor: icon(<><circle cx="12" cy="12" r="7.5" /><circle cx="12" cy="12" r="2.5" /><path d="M12 4.5v2M12 17.5v2M4.5 12h2M17.5 12h2" /></>),
  Globe: icon(<><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.5 2.6 3.5 5.4 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.4-3.5-8.5s1-5.9 3.5-8.5Z" /></>),
  Reset: icon(<><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4v4.5h4.5" /></>),
  Pencil: icon(<path d="M15.5 4.5 19.5 8.5 8 20H4v-4L15.5 4.5Z" />),
  Trash: icon(<path d="M4.5 7h15M9.5 7V4.5h5V7m-8 0 1 13h9l1-13" />),
  Download: icon(<path d="M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 19.5h14" />),
  Battery: icon(<><rect x="3" y="7.5" width="16" height="9" rx="2" /><path d="M21 10.5v3" /></>),
  Copy: icon(<><rect x="8.5" y="8.5" width="11" height="11" rx="2" /><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5" /></>),
  Eye: icon(<><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="3" /></>),
  EyeOff: icon(<><path d="M10 5.7c.6-.1 1.3-.2 2-.2 6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.6 3.4M6.5 6.9C3.9 8.6 2.5 12 2.5 12S6 18.5 12 18.5c1.8 0 3.3-.6 4.6-1.4" /><path d="M3.5 3.5l17 17M9.9 9.9a3 3 0 0 0 4.2 4.2" /></>),
  Info: icon(<><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5m0-8v.01" /></>),
  Lock: icon(<><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>),
  Gear: icon(<><circle cx="12" cy="12" r="6.5" /><circle cx="12" cy="12" r="2" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" /></>),
  Sound: icon(<><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4v-5Z" /><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /></>),
  Pulse: icon(<path d="M3 12h4l2.5-6 5 12 2.5-6h4" />),
  Warning: icon(<><path d="M12 4 2.5 20h19L12 4Z" /><path d="M12 10v4.5m0 2.5v.01" /></>),
}

export function Signal({ rssi }: { rssi: number }) {
  if (!rssi) return <Icon.Bluetooth size={14} />
  const n = rssi > -60 ? 4 : rssi > -70 ? 3 : rssi > -80 ? 2 : 1
  return (
    <span className="signal" title={`${rssi} dBm`}>
      {[1, 2, 3, 4].map((i) => <motion.i key={i} animate={{ opacity: i <= n ? 1 : 0.18 }} style={{ height: 4 + i * 3 }} />)}
    </span>
  )
}

export function Spinner({ size = 18 }: { size?: number }) {
  return (
    <motion.svg width={size} height={size} viewBox="0 0 24 24" animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 0.9, ease: 'linear' }}>
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="2.2" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </motion.svg>
  )
}

export function Badge({ tone = 'plain', children, onClick, title }: { tone?: 'plain' | 'accent' | 'ok' | 'warn' | 'bad'; children: ReactNode; onClick?: () => void; title?: string }) {
  if (onClick) return <button type="button" className={`badge ${tone} badge-btn`} onClick={onClick} title={title}>{children}</button>
  return <span className={`badge ${tone}`}>{children}</span>
}

export function Button({ kind = 'primary', children, disabled, onClick, wide, small, icon, type = 'button' }: {
  kind?: 'primary' | 'ghost' | 'outline' | 'danger'; children: ReactNode; disabled?: boolean; onClick?: () => void; wide?: boolean; small?: boolean; icon?: ReactNode; type?: 'button' | 'submit'
}) {
  return (
    <motion.button type={type} className={`btn ${kind}${wide ? ' wide' : ''}${small ? ' small' : ''}`} disabled={disabled} onClick={onClick}
      whileHover={disabled ? undefined : { y: -1 }} whileTap={disabled ? undefined : { scale: 0.97 }} transition={spring}>
      {icon}{children}
    </motion.button>
  )
}

export function Sheet({ open, onClose, children, wide }: { open: boolean; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div className={`sheet${wide ? ' wide' : ''}`} onClick={(e) => e.stopPropagation()}
            initial={{ y: 40, opacity: 0, scale: 0.98 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={{ y: 30, opacity: 0, scale: 0.98 }}
            transition={spring}>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}

export function Help({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button className="help-btn" title={title} aria-label={title} onClick={() => setOpen(true)}>?</button>
      <Sheet open={open} onClose={() => setOpen(false)}>
        <h2>{title}</h2>
        <div className="help-body">{children}</div>
        <div className="sheet-actions"><Button onClick={() => setOpen(false)}>{t('Got it')}</Button></div>
      </Sheet>
    </>
  )
}

export function Logo() {
  return (
    <div className="logo">
      <span className="pill">MOOFFAST</span>
    </div>
  )
}

export function BikeImage({ model, className, eager }: { model: string | null; className?: string; eager?: boolean }) {
  return (
    <div className={`stage ${model === 'X3' ? 'x3' : 's3'} ${className ?? ''}`}>
      <img src={model === 'X3' ? `${import.meta.env.BASE_URL}bikes/X3.png` : `${import.meta.env.BASE_URL}bikes/S3.png`} alt={model === 'X3' ? 'VanMoof X3' : 'VanMoof S3'}
        loading={eager ? 'eager' : 'lazy'} draggable={false} />
    </div>
  )
}
