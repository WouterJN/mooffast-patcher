import { Logo, Spinner } from './ui.tsx'
import { t } from './i18n.ts'

export function Notice({ kind }: { kind: 'loading' | 'other-tab' | 'failed' }) {
  if (kind === 'loading') return <div className="boot"><Logo /><Spinner size={22} /></div>
  return (
    <div className="boot">
      <Logo />
      <h2>{kind === 'other-tab' ? t('Mooffast Patcher is open in another tab') : t('The page couldn\'t start')}</h2>
      <p className="muted">{kind === 'other-tab' ? t('Close the other tab and this page continues by itself.') : t('Check your internet connection and reload the page.')}</p>
    </div>
  )
}
