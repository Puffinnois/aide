import { useId } from 'react'
import { Link } from 'react-aria-components'
import { useTranslation } from 'react-i18next'
import type { UpdateCardModel } from '../lib/update'
import { Button } from './ui/Button'

/**
 * "Aide X is ready" at the foot of the sidebar (Extras.dc.html), or the closing line once the user
 * chose to restart. Nothing at all otherwise: checks, downloads and failures are never shown.
 */
export function UpdateCard({ card, onInstall, className }: { card: UpdateCardModel; onInstall: () => void; className?: string }) {
  const { t } = useTranslation()
  const titleId = useId()
  if (card.kind === 'hidden') return null
  const classes = ['update-card', card.kind, className].filter(Boolean).join(' ')
  if (card.kind === 'installing') {
    return (
      <div className={classes} role="status">
        {t('update.closing')}
      </div>
    )
  }
  return (
    <section className={classes} aria-labelledby={titleId}>
      <div className="update-head">
        <span className="update-dot" aria-hidden />
        <strong id={titleId}>{t('update.ready', { version: card.version })}</strong>
      </div>
      <p>{t('update.detail')}</p>
      <Button variant="primary" className="update-restart" onPress={onInstall}>
        {t('update.restart')}
      </Button>
      {/* The shell opens web links in the browser (security.ts); a browser opens a new tab. */}
      <Link
        className="ui-button ghost small update-notes"
        href={card.notesUrl}
        target="_blank"
        rel="noreferrer"
        aria-label={t('update.notesLabel', { version: card.version })}
      >
        {t('update.notes')}
      </Link>
    </section>
  )
}
