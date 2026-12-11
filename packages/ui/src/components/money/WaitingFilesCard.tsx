import type { TFunction } from 'i18next'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useImporter } from '../../lib/importer'
import { arrivedAgo, type Arrived, type WaitingView } from '../../lib/importFlow'
import { Button } from '../ui/Button'

/**
 * Files waiting in the import folder for one answer (design: Import.dc.html, "Waiting files").
 * Shown on Money only while there are any. Each opens the import flow at its question; "Leave it"
 * hides the file until it changes.
 */
export function WaitingFilesCard() {
  const { t } = useTranslation()
  const importer = useImporter()
  const files = importer.waiting
  // "arrived 2 minutes ago" stays true while the card is on screen.
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(timer)
  }, [])
  if (files.length === 0) return null
  const intro = importer.folder ? t('import.waiting.intro', { folder: importer.folder }) : t('import.waiting.introNoFolder')

  return (
    <section className="card waiting-card" aria-labelledby="money-waiting">
      <h2 id="money-waiting">{t('import.waiting.title', { count: files.length })}</h2>
      <p className="waiting-intro">{intro}</p>
      <ul className="waiting-list">
        {files.map((file, i) => (
          <WaitingRow key={file.key} file={file} arrived={arrivedAgo(file.since, now)} primary={i === 0} />
        ))}
      </ul>
    </section>
  )
}

/** One primary button per card: the first file's. */
function WaitingRow({ file, arrived, primary }: { file: WaitingView; arrived: Arrived; primary: boolean }) {
  const { t } = useTranslation()
  const importer = useImporter()
  const open = () => {
    const full = importer.waitingFiles.find((w) => w.id === file.id)
    if (full) importer.openWaiting(full)
  }
  return (
    <li className="waiting-row">
      <div className="waiting-text">
        <div className="strong clip">{file.name}</div>
        <div className="waiting-detail">
          {file.questions.map((q) => t(`import.waiting.question.${q}`)).join(' ')} · {arrivedText(arrived, t)}
        </div>
      </div>
      <div className="waiting-actions">
        <Button variant={primary ? 'primary' : 'secondary'} onPress={open}>
          {file.action === 'check-columns' ? t('import.waiting.checkColumns') : t('import.waiting.answer')}
        </Button>
        <Button variant="ghost" onPress={() => importer.leave(file)} aria-label={t('import.waiting.leaveLabel', { name: file.name })}>
          {t('import.waiting.leave')}
        </Button>
      </div>
    </li>
  )
}

function arrivedText(a: Arrived, t: TFunction): string {
  switch (a.unit) {
    case 'just-now':
      return t('import.waiting.arrived.just-now')
    case 'yesterday':
      return t('import.waiting.arrived.yesterday')
    case 'minutes':
      return t('import.waiting.arrived.minutes', { count: a.count })
    case 'hours':
      return t('import.waiting.arrived.hours', { count: a.count })
    case 'days':
      return t('import.waiting.arrived.days', { count: a.count })
  }
}
