import { useEffect, useState } from 'react'
import { t } from './i18n.ts'
import { WEB } from './api.ts'
import { Button, Sheet } from './ui.tsx'

const KEY = 'mooffast.stock-warning'
const URL = 'https://archive.org/details/vmstockfw'

export function StockWarning({ missing }: { missing: boolean }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!missing) { setOpen(false); return }
    try {
      if (sessionStorage.getItem(KEY)) return
      sessionStorage.setItem(KEY, '1')
    } catch {}
    setOpen(true)
  }, [missing])
  return (
    <Sheet open={open} onClose={() => setOpen(false)}>
      <h2>{t('Stock firmware is missing')}</h2>
      <p className="muted">{t('The stock firmware could not be downloaded. The default Mooffast Patch works without it, but custom settings and going back to stock need it. Check your internet connection: the download is tried again when it is needed.')}</p>
      {!WEB && <p className="muted">{t('You can also download the files yourself and put them in the folder firmware/stock:')} <a href={URL} target="_blank" rel="noreferrer">archive.org ↗</a></p>}
      <div className="sheet-actions"><Button onClick={() => setOpen(false)}>{t('Got it')}</Button></div>
    </Sheet>
  )
}
