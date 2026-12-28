import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-aria-components'
import type { ImportHistoryItem } from '@aide/shared'
import { iso } from '../../lib/dates'
import { useFormat } from '../../lib/format'
import { canUndo, runOutcome } from '../../lib/importHistory'
import { senderName } from '../../lib/mailModel'
import type { Go } from '../../lib/navigation'
import { useImports } from '../../lib/queries'
import { Button } from '../ui/Button'
import { UndoImportDialog } from './UndoImportDialog'

const FIRST = 5
const STEP = 20
const LINK = '\u0000'

/** What was imported and from where, an email included, with Undo (design: stage-3/Statement.dc.html, "Recent imports"). */
export function ImportsCard({ accountNames, go }: { accountNames: ReadonlyMap<string, string>; go: Go }) {
  const { t } = useTranslation()
  const [limit, setLimit] = useState(FIRST)
  const page = useImports({ limit })
  const [undoing, setUndoing] = useState<ImportHistoryItem | null>(null)
  if (!page.data || page.data.items.length === 0) return null
  return (
    <section className="card imports-card" aria-labelledby="money-imports">
      <h2 id="money-imports">{t('money.imports.title')}</h2>
      <ul className="imports-list">
        {page.data.items.map((run) => (
          <ImportRow key={run.id} run={run} accountNames={accountNames} go={go} onUndo={() => setUndoing(run)} />
        ))}
      </ul>
      {page.data.total > page.data.items.length && (
        <Button variant="ghost" size="small" onPress={() => setLimit((n) => n + STEP)}>
          {t('money.imports.more')}
        </Button>
      )}
      <p className="footnote">{t('money.imports.note')}</p>
      {undoing && <UndoImportDialog run={undoing} fromEmail={undoing.email != null} onClose={() => setUndoing(null)} />}
    </section>
  )
}

function ImportRow({ run, accountNames, go, onUndo }: { run: ImportHistoryItem; accountNames: ReadonlyMap<string, string>; go: Go; onUndo: () => void }) {
  const { t } = useTranslation()
  const f = useFormat()
  const day = (timestamp: string) => f.date(iso(new Date(timestamp)))
  const name = run.filename ?? t('money.imports.unnamed')
  const accounts = run.accountIds.flatMap((id) => accountNames.get(id) ?? [])
  const { email } = run
  const date = day(run.startedAt)
  // Split around the link rather than parsed by <Trans>: a sender's name is theirs to write.
  const [before, after] = t('money.imports.fromEmail', { link: LINK, date }).split(LINK)
  return (
    <li className="imports-row">
      <div className="grow">
        <div className="strong imports-name">{name}</div>
        <p className="settings-detail">
          {[runOutcome(t, run, day), ...accounts].join(' · ')} ·{' '}
          {email ? (
            <>
              {before}
              <Link className="text-link" onPress={() => go('inbox', { emailId: email.id })}>
                {t('money.imports.emailFrom', { sender: senderName(t, email.from) })}
              </Link>
              {after}
            </>
          ) : (
            t(`money.imports.from.${run.source}`, { date })
          )}
        </p>
      </div>
      {canUndo(run) && (
        <Button variant="ghost" size="small" onPress={onUndo} aria-label={t('money.imports.undoLabel', { name })}>
          {t('money.imports.undo')}
        </Button>
      )}
    </li>
  )
}
