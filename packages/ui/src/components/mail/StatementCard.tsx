import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Attachment, AttachmentStatement, EmailDetail } from '@aide/shared'
import { useFormat } from '../../lib/format'
import { useImporter } from '../../lib/importer'
import { canRetry, fileText, importedText, senderRules, shorten, statementErrorText, statementProblem } from '../../lib/mailModel'
import { useDismissStatement, useImportStatement } from '../../lib/mailQueries'
import { useLabelledAccounts } from '../../lib/moneyData'
import { useAccounts } from '../../lib/queries'
import type { Go } from '../../lib/navigation'
import { UndoImportDialog } from '../money/UndoImportDialog'
import { Button } from '../ui/Button'
import { showToast } from '../ui/toastStore'

const TONE = { pending: 'info', imported: 'good', 'needs-answer': 'warning', failed: 'warning', dismissed: 'info' } as const

interface Props {
  detail: EmailDetail
  attachment: Attachment
  /** Its run in the import history, when it has one. */
  imported: EmailDetail['imports'][number] | undefined
  go: Go
}

/**
 * A bank statement attached to an email, in the state the core says (design: stage-3/Statement.dc.html).
 * What needs an answer opens the import dialog at its question, as a file does.
 */
export function StatementCard({ detail, attachment, imported, go }: Props) {
  const { statement } = attachment
  return statement && <Statement {...{ detail, attachment, imported, go, statement }} />
}

function Statement({ detail: { email, contacts }, attachment, imported, go, statement }: Props & { statement: AttachmentStatement }) {
  const { t, i18n } = useTranslation()
  const f = useFormat()
  const importer = useImporter()
  const accounts = useLabelledAccounts(useAccounts().data)?.items ?? []
  const send = useImportStatement()
  const dismiss = useDismissStatement()
  const [undoing, setUndoing] = useState(false)
  const { state } = statement
  const name = attachment.name ?? t('inbox.file.unnamed')
  const isBank = senderRules(contacts, email.from.address).isBank
  const busy = send.isPending || dismiss.isPending
  const problem = send.isError ? statementProblem(send.error) : null

  const run = (markAsBank = false) =>
    send.mutate(
      { id: email.id, index: attachment.index, ...(markAsBank && { markAsBank }) },
      {
        onSuccess: (result) => {
          if (result.status === 'imported') showToast({ message: t('inbox.statement.importedToast', { count: result.run.newCount, name: shorten(name) }) })
          else if (result.status !== 'failed') importer.openStatement({ emailId: email.id, index: attachment.index, name, result })
        },
      },
    )
  const action = (label: string, primary = false, markAsBank = false) => (
    <Button size="small" variant={primary ? 'primary' : 'secondary'} isDisabled={busy} onPress={() => run(markAsBank)}>
      {label}
    </Button>
  )
  const skip = (label: string) => (
    <Button size="small" variant="ghost" isDisabled={busy} onPress={() => dismiss.mutate({ id: email.id, index: attachment.index })}>
      {label}
    </Button>
  )

  let text: string
  let buttons: ReactNode = null
  switch (state) {
    case 'pending':
      text = t('inbox.statement.pending')
      break
    case 'offered':
      text = t(isBank ? 'inbox.statement.offeredBank' : 'inbox.statement.offered')
      buttons = (
        <>
          {action(t('inbox.statement.import'), true)}
          {!isBank && email.from.address !== null && action(t('inbox.statement.importAndMark'), false, true)}
          {skip(t('inbox.statement.notNow'))}
        </>
      )
      break
    case 'imported': {
      const names = imported?.run.accountIds.map((id) => accounts.find((a) => a.id === id)?.name ?? t('import.done.accountFallback')) ?? []
      const list = new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format([...new Set(names)]) || t('import.done.accountFallback')
      text = imported ? importedText(t, imported, list, f.date) : t('inbox.statement.gone')
      const [accountId] = imported?.run.accountIds ?? []
      buttons = imported && (
        <>
          {accountId !== undefined && (
            <Button size="small" onPress={() => go('money', { accountId })}>
              {t('inbox.statement.see')}
            </Button>
          )}
          <Button size="small" variant="ghost" onPress={() => setUndoing(true)}>
            {t('inbox.statement.undo')}
          </Button>
        </>
      )
      break
    }
    case 'needs-answer': {
      const columns = imported?.run.status === 'needs-profile'
      text = t(columns ? 'inbox.statement.columns' : 'inbox.statement.question')
      buttons = (
        <>
          {action(t(columns ? 'inbox.statement.checkColumns' : 'inbox.statement.answer'))}
          {skip(t('inbox.statement.skip'))}
        </>
      )
      break
    }
    case 'failed':
      text = statementErrorText(t, statement.error ?? '', i18n.language)
      buttons = (
        <>
          {canRetry(statement) && action(t('inbox.statement.retry'))}
          {skip(t('inbox.statement.skip'))}
        </>
      )
      break
    case 'dismissed':
      text = t('inbox.statement.dismissed')
      buttons = action(t('inbox.statement.import'))
      break
  }

  const file = fileText(t, attachment, i18n.language)
  const untouched = state === 'offered' || state === 'pending' || state === 'dismissed' || statement.error === 'file-too-large'
  return (
    <section className={`mail-statement ${state === 'needs-answer' || state === 'failed' ? 'warning' : ''}`} aria-label={name}>
      <div className="mail-statement-head">
        {state !== 'offered' && <span className={`pill ${TONE[state]}`}>{t(`inbox.statement.state.${state}`)}</span>}
        <strong>{name}</strong>
        <span className="mail-panel-detail">{untouched ? t('inbox.statement.notDownloaded', { file }) : file}</span>
      </div>
      <p aria-live="polite">{send.isPending ? t('inbox.statement.working') : text}</p>
      {problem && (
        <p className="field-error" role="alert">
          {t(`inbox.statement.problem.${problem}`)}
        </p>
      )}
      {buttons && <div className="row-actions">{buttons}</div>}
      {imported && undoing && <UndoImportDialog run={imported.run} fromEmail onClose={() => setUndoing(false)} />}
    </section>
  )
}
