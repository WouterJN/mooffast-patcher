import { motion } from 'motion/react'
import { useState } from 'react'
import { api, saveText } from './api.ts'
import { Button, ease, Icon } from './ui.tsx'
import { t } from './i18n.ts'

const INTRO = t('These terms are an agreement between you and the developers and contributors of Mooffast Patcher ("the makers"). They apply when you use Mooffast Patcher or firmware made with it. If you do not agree, do not use it.')
const TERMS = [
  { title: t('What Mooffast Patcher is'), text: t('Mooffast Patcher is a free, non-commercial tool for changing the firmware of your own bike. It is not made, approved or supported by VanMoof. It is not type-approved, and neither is a bike with changed firmware.\n\nThe makers do not endorse or encourage breaking traffic rules or riding a changed bike on public roads. That a setting is available does not mean it is safe or legal to use.') },
  { title: t('Who may use it'), text: t('You must be 18 or older. You may only use it on a bike that you own, or with the clear permission of the owner.') },
  { title: t('Private land only'), text: t('A bike with changed firmware may only be ridden on private land that is closed to public traffic, with permission of the landowner. Roads, cycle paths, pavements and car parks that are open to the public do not count as private land.\n\nAn electric bike that can assist beyond the legal speed or power limit (25 km/h and 250 watts in the EU) usually counts as a moped or speed pedelec by law. Without approval and registration it is not allowed on public roads. Riding slowly or choosing a lower speed setting does not change that: what counts is what the bike can do. You risk a fine, losing the bike, and having no insurance, so you may have to pay all damage yourself, including damage to others.\n\nEvery country has its own rules. You must know and follow the rules of the place where you ride. Before the bike goes back on a public road, you must make sure it fully meets those rules again.') },
  { title: t('What is not allowed'), text: t('You may not use Mooffast Patcher or firmware made with it to:\n\n• ride on public roads with a bike that does not meet the rules\n• sell firmware, or change bikes for others for payment\n• change a bike for a minor, or let a minor ride it\n• sell or lend a changed bike without telling the other person about the changes and these limits\n• change a stolen bike, or hide changes from the police, an insurer or a buyer') },
  { title: t('Risks'), text: t('Changed firmware can damage the bike, the motor, the battery or the electronics, or make the bike unusable for good. Higher speeds mean longer braking distances, faster wear and a higher risk of a fall with serious or fatal injury. You can lose your warranty, insurance and support from the manufacturer. Check the bike before every ride and wear a suitable helmet.') },
  { title: t('No guarantees'), text: t('Mooffast Patcher and the firmware made with it are provided free of charge and as they are. There is no guarantee that they work, are safe, are reliable, are free of errors or suit your bike or purpose. An installation can fail, and there is no right to support or repairs.') },
  { title: t('Your responsibility'), text: t('You knowingly accept all risks of changing, installing and using custom firmware. You choose the settings, you install the firmware and you decide where and how you ride. You are responsible for that and for the consequences, including fines and damage to yourself or others. If someone holds the makers liable because you broke these terms, you must compensate the makers for the damage that is your fault, as far as the law allows.') },
  { title: t('Liability of the makers'), text: t('As far as the law allows, the makers are not liable for damage caused by using Mooffast Patcher or firmware made with it, such as damage to the bike, accidents, injury, financial loss, fines and other legal consequences, or loss of warranty or insurance.\n\nThis does not apply to damage caused by intent or deliberate recklessness of the makers, or to any other liability that cannot be excluded by law. Your legal rights as a consumer stay in place. If part of these terms turns out to be invalid, the rest stays in force.') },
]
const CONFIRM = [
  t('I am 18 or older, and the bike is mine or I have the owner\'s permission.'),
  t('I will only ride with changed firmware on private land that is closed to public traffic, and I accept the risks and these terms.'),
]

const save = (): void => saveText('mooffast-terms.txt', [
  `Mooffast Patcher - ${t('Terms of use')}`, INTRO, ...TERMS.map((x, i) => `${i + 1}. ${x.title}\n\n${x.text}`), ...CONFIRM,
].join('\n\n') + '\n')

export function TermsView({ accepted, onBack }: { accepted: boolean; onBack: () => void }) {
  const [ticks, setTicks] = useState(CONFIRM.map(() => false))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const agree = async (): Promise<void> => {
    setBusy(true); setErr(null)
    try { await api('POST', '/api/terms') } catch (e) { setErr((e as Error).message); setBusy(false) }
  }
  return (
    <motion.div className="page terms" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.35, ease }}>
      <h1>{t('Terms of use')}</h1>
      <p className="muted">{accepted ? t('You accepted these terms.') : t('Please read this before you continue.')}</p>
      <section className="card">
        <p>{INTRO}</p>
        <ol>
          {TERMS.map((x) => <li key={x.title}><h3>{x.title}</h3><p className="muted">{x.text}</p></li>)}
        </ol>
        {!accepted && CONFIRM.map((x, i) => (
          <label className="check" key={x}>
            <input type="checkbox" checked={ticks[i]} onChange={(e) => setTicks(ticks.map((v, k) => (k === i ? e.target.checked : v)))} />
            <span>{x}</span>
          </label>
        ))}
        {err && <p className="note bad">{err}</p>}
        <div className="sheet-actions split">
          <Button kind="ghost" onClick={save} icon={<Icon.Download size={16} />}>{t('Save a copy')}</Button>
          <div>
            <Button kind={accepted ? 'outline' : 'ghost'} onClick={onBack}>{accepted ? t('Back') : t('Cancel')}</Button>
            {!accepted && <Button disabled={busy || ticks.includes(false)} onClick={() => void agree()}>{t('I agree')}</Button>}
          </div>
        </div>
      </section>
    </motion.div>
  )
}
