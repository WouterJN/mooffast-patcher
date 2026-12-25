import { motion } from 'motion/react'
import type { State } from './api.ts'
import { bikeEntries } from './api.ts'
import { BikeImage, Button, ease } from './ui.tsx'
import { t } from './i18n.ts'

export function StartView({ state, onStart }: { state: State; onStart: () => void }) {
  const onPort = bikeEntries(state).filter((b) => b.cable).length
  const rise = (d: number) => ({ initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { delay: d, duration: 0.6, ease } })

  return (
    <motion.div className="page start" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3, ease }}>
      <motion.div className="start-bike" initial={{ opacity: 0, x: -30 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.9, ease }}>
        <BikeImage model="S3" eager />
      </motion.div>
      <motion.h1 {...rise(0.1)}>{t('Mooffast Patcher')}</motion.h1>
      <motion.p className="muted start-sub" {...rise(0.16)}>{t('VanMoof S3 & X3')}</motion.p>
      <motion.div {...rise(0.24)} className="start-go">
        <Button onClick={onStart}>{t('Start')}</Button>
        {onPort > 0 && <span className="faint">{t(onPort === 1 ? '1 bike on the debug port' : '{n} bikes on the debug port', { n: onPort })}</span>}
      </motion.div>
    </motion.div>
  )
}
