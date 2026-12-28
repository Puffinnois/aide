import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input, Label, Text, TextField } from 'react-aria-components'
import { datesFollowOn, type AccountSummary, type CsvProfile, type ImportAnswers, type ImportFormat } from '@aide/shared'
import { useFormat } from '../../lib/format'
import { useSettings } from '../../lib/settings'
import { useAccounts } from '../../lib/queries'
import { useLabelledAccounts } from '../../lib/moneyData'
import { resultTotals, showsCode, skippedRows, type ImportedResult, type ImportProblem, type ImportSource, type ImportStep, type ProfileChoices } from '../../lib/importFlow'
import { oneStop } from '../../i18n/moneyAlerts'
import { Button } from '../ui/Button'
import { ChoiceGroup } from '../ui/ChoiceGroup'
import { Dialog } from '../ui/Dialog'
import { Select } from '../ui/Select'
import { Skeleton, SkeletonGroup } from '../ui/Skeleton'
import { ColumnCheck } from './ColumnCheck'

export interface ImportFlow {
  /** The file's name, as a label. */
  name: string
  /** An upload carries the file's bytes, read once in the renderer. */
  source: ImportSource
  /** What the user answered so far; sent again with each later answer. */
  answers: ImportAnswers
  step: ImportStep
  /** The column check, when a later question can go back to it. */
  back: ImportStep | null
}

interface Props {
  flow: ImportFlow | null
  /** The next dropped or chosen file, when several were given at once. */
  nextName: string | null
  onClose: () => void
  onConfirmProfile: (profile: CsvProfile, choices: ProfileChoices) => void
  /** Import with a saved or shipped profile the core suggested. */
  onUseProfile: (profileId: string) => void
  onAnswer: (answers: ImportAnswers) => void
  onBack: () => void
  onAnother: () => void
  onNext: () => void
  onSeeMoney: () => void
}

/** The import dialog: one step at a time, each the core's answer about the file (design: Import.dc.html). */
export function ImportDialog({ flow, nextName, onClose, onConfirmProfile, onUseProfile, onAnswer, onBack, onAnother, onNext, onSeeMoney }: Props) {
  const { t } = useTranslation()
  const accounts = useLabelledAccounts(useAccounts().data)
  const step = flow?.step
  const name = flow?.name ?? ''

  let title = ''
  let description: string | undefined
  let size: 'medium' | 'large' | 'wide' = 'large'
  if (step) {
    switch (step.kind) {
      case 'working':
        title = t('import.working.title', { name })
        description = t('import.working.body')
        break
      case 'profile':
        title = t('import.profile.title')
        description = t('import.profile.intro', { name })
        size = 'wide'
        break
      case 'input':
        title = t(step.needs.includes('account') ? 'import.input.accountTitle' : step.needs.includes('currency') ? 'import.input.currencyTitle' : 'import.input.dateOrderTitle')
        break
      case 'done':
        title = t('import.done.title', { name })
        break
      case 'failed':
        title = name ? t('import.failed.title', { name }) : t('import.failed.titleNoName')
        break
    }
  }

  return (
    <Dialog isOpen={flow !== null} onOpenChange={(open) => !open && onClose()} title={title} description={description} size={size}>
      {flow && step?.kind === 'working' && (
        <div className="import-working">
          <SkeletonGroup label={t('ui.loading')}>
            <Skeleton width="70%" />
            <Skeleton width="45%" />
          </SkeletonGroup>
        </div>
      )}
      {flow && step?.kind === 'profile' && (
        <ColumnCheck
          key={name}
          inference={step.inference}
          source={flow.source}
          suggestions={step.suggestions}
          {...(step.choices && { choices: step.choices })}
          onConfirm={onConfirmProfile}
          onUseProfile={onUseProfile}
          onCancel={onClose}
        />
      )}
      {flow && step?.kind === 'input' && (
        <InputStep
          key={step.needs.join()}
          needs={step.needs}
          format={step.format}
          candidates={step.candidates}
          dates={step.dates}
          accounts={accounts?.items ?? []}
          onSubmit={onAnswer}
          onBack={flow.back ? onBack : null}
          onCancel={onClose}
        />
      )}
      {flow && step?.kind === 'done' && (
        <DoneStep
          result={step.result}
          accounts={accounts?.items ?? []}
          nextName={nextName}
          onBackToEmail={flow.source.kind === 'email' ? onClose : null}
          onAnother={onAnother}
          onNext={onNext}
          onSeeMoney={onSeeMoney}
        />
      )}
      {flow && step?.kind === 'failed' && (
        <FailedStep
          problem={step.problem}
          code={step.code}
          nextName={nextName}
          canChoose={flow.source.kind === 'upload'}
          onClose={onClose}
          onAnother={onAnother}
          onNext={onNext}
        />
      )}
    </Dialog>
  )
}

// ---------- needs-input: which account, currency, date order ----------

const COMMON_CURRENCIES = ['EUR', 'CAD', 'USD', 'GBP', 'CHF']
const NEW = 'new'

interface InputProps {
  needs: string[]
  format: ImportFormat | null
  candidates: string[]
  dates: { first: string; last: string } | null
  accounts: AccountSummary[]
  onSubmit: (answers: ImportAnswers) => void
  onBack: (() => void) | null
  onCancel: () => void
}

function InputStep({ needs, format, candidates, dates, accounts, onSubmit, onBack, onCancel }: InputProps) {
  const { t, i18n } = useTranslation()
  const f = useFormat()
  const { settings } = useSettings()
  const askAccount = needs.includes('account')
  const askCurrency = needs.includes('currency')
  const askOrder = needs.includes('date-order')

  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts])
  const listed = candidates.map((id) => byId.get(id)).filter((a): a is AccountSummary => a !== undefined)
  const follows = (a: AccountSummary) => dates !== null && datesFollowOn(a.lastDataDate, dates.first, dates.last)
  // Chosen in advance only when one account clearly continues; otherwise the user picks, so a
  // quick Enter cannot put a file in the wrong account.
  const [account, setAccount] = useState<string>(() => listed.find(follows)?.id ?? (listed.length === 0 ? NEW : ''))
  const [accountMissing, setAccountMissing] = useState(false)
  const [newName, setNewName] = useState('')
  const [nameMissing, setNameMissing] = useState(false)
  const currencies = [...new Set([settings.displayCurrency, ...accounts.map((a) => a.currency), ...COMMON_CURRENCIES])]
  const [currency, setCurrency] = useState(settings.displayCurrency)
  // No default: the file could not tell, so neither does the interface.
  const [order, setOrder] = useState<'' | 'day-first' | 'month-first'>('')
  const [orderMissing, setOrderMissing] = useState(false)
  const names = new Intl.DisplayNames(i18n.language, { type: 'currency' })
  const formatLabel = t(`import.input.formats.${format ?? 'unknown'}`)

  const chosen = account === NEW ? newName.trim() : byId.get(account)?.name ?? ''
  const submit = () => {
    const answers: ImportAnswers = {}
    if (askAccount) {
      if (account === '') {
        setAccountMissing(true)
        return
      }
      if (account === NEW) {
        if (newName.trim() === '') {
          setNameMissing(true)
          return
        }
        answers.newAccount = { name: newName.trim().slice(0, 120) }
      } else answers.accountId = account
    }
    if (askCurrency) answers.currency = currency
    if (askOrder) {
      if (order === '') {
        setOrderMissing(true)
        return
      }
      answers.dateOrder = order
    }
    onSubmit(answers)
  }

  const accountChoices = [
    ...listed.map((a) => ({
      id: a.id,
      label: <strong>{a.name}</strong>,
      detail: [a.institution, a.currency, a.lastDataDate ? t('import.input.dataTo', { date: f.date(a.lastDataDate) }) : t('import.input.noData')]
        .filter(Boolean)
        .join(' · '),
      ...(follows(a) && { aside: <span className="follows-on">{t('import.input.followsOn')}</span> }),
    })),
    {
      id: NEW,
      label: <strong>{t('import.input.newAccount')}</strong>,
      extra: (
        <TextField value={newName} onChange={(v) => { setNewName(v); setNameMissing(false) }} isInvalid={nameMissing} className="field" autoFocus={listed.length > 0}>
          <Label className="visually-hidden">{t('import.input.newAccountName')}</Label>
          <Input className="ui-input" placeholder={t('import.input.newAccountPlaceholder')} maxLength={120} />
          {nameMissing && (
            <Text slot="errorMessage" className="field-hint import-problem">
              {t('import.input.nameNeeded')}
            </Text>
          )}
        </TextField>
      ),
    },
  ]

  return (
    <form
      className="import-input"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      {askAccount && (
        <section className="import-need">
          <p className="ui-dialog-description">{format === 'csv' || format === 'qif' ? t('import.input.accountIntroNoNumber', { format: formatLabel }) : t('import.input.accountIntro')}</p>
          <ChoiceGroup
            aria-label={t('import.input.accountLabel')}
            layout="column"
            value={account}
            onChange={(id) => {
              setAccount(id)
              setAccountMissing(false)
            }}
            choices={accountChoices}
          />
          {accountMissing && (
            <p className="import-problem" role="alert">
              {t('import.input.accountNeeded')}
            </p>
          )}
        </section>
      )}
      {askCurrency && (
        <section className="import-need">
          {askAccount ? <h3 className="import-need-title">{t('import.input.currencyTitle')}</h3> : null}
          <p className="ui-dialog-description">{t('import.input.currencyIntro')}</p>
          <Select
            label={t('import.input.currencyLabel')}
            value={currency}
            onChange={setCurrency}
            options={currencies.map((c) => ({ id: c, label: `${names.of(c) ?? c} (${c})` }))}
          />
        </section>
      )}
      {askOrder && (
        <section className="import-need">
          {askAccount || askCurrency ? <h3 className="import-need-title">{t('import.input.dateOrderTitle')}</h3> : null}
          <p className="ui-dialog-description">{t('import.input.dateOrderIntro')}</p>
          <ChoiceGroup
            aria-label={t('import.input.dateOrderLabel')}
            value={order}
            onChange={(v) => {
              setOrder(v === 'month-first' ? 'month-first' : 'day-first')
              setOrderMissing(false)
            }}
            choices={[
              { id: 'day-first', label: t('import.input.dayFirst'), detail: t('import.input.dayFirstExample') },
              { id: 'month-first', label: t('import.input.monthFirst'), detail: t('import.input.monthFirstExample') },
            ]}
          />
          {orderMissing && (
            <p className="import-problem" role="alert">
              {t('import.input.orderNeeded')}
            </p>
          )}
        </section>
      )}
      <div className="ui-dialog-actions">
        {onBack ? (
          <Button variant="ghost" onPress={onBack}>
            {t('import.input.back')}
          </Button>
        ) : (
          <Button variant="ghost" onPress={onCancel}>
            {t('import.input.cancel')}
          </Button>
        )}
        <Button variant="primary" type="submit">
          {askAccount && chosen !== '' ? t('import.input.importTo', { account: chosen }) : t('import.input.import')}
        </Button>
      </div>
    </form>
  )
}

// ---------- the result ----------

function DoneStep({
  result,
  accounts,
  nextName,
  onBackToEmail,
  onAnother,
  onNext,
  onSeeMoney,
}: {
  result: ImportedResult
  accounts: AccountSummary[]
  nextName: string | null
  /** The file came from an email: there is no other file to choose. */
  onBackToEmail: (() => void) | null
  onAnother: () => void
  onNext: () => void
  onSeeMoney: () => void
}) {
  const { t, i18n } = useTranslation()
  const f = useFormat()
  const totals = resultTotals(result)
  const { rows, more } = skippedRows(result.warnings)
  const byId = new Map(accounts.map((a) => [a.id, a.name]))
  const names = totals.accountIds.map((id) => byId.get(id) ?? t('import.done.accountFallback'))
  const list = new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format([...new Set(names)])
  const sentence =
    totals.first && totals.last
      ? t('import.done.span', { accounts: list, from: f.date(totals.first), to: f.date(totals.last) })
      : t('import.done.noRows', { accounts: list || t('import.done.accountFallback') })
  const lines = rows.slice(0, 20).map((r) => {
    const reason = t(`import.skip.${r.reason}`)
    return r.line === null ? t('import.done.noLine', { reason }) : t('import.done.line', { line: r.line, reason })
  })
  const hidden = rows.length - lines.length + more

  return (
    <div className="import-done">
      <p className="ui-dialog-description">{oneStop(sentence)}</p>
      <div className="import-counts">
        <Count value={totals.newCount} label={t('import.done.new')} />
        <Count value={totals.knownCount} label={t('import.done.known')} />
        <Count value={totals.conflictCount} label={t('import.done.conflicting')} />
      </div>
      {totals.conflictCount > 0 && <p className="caption import-note">{t('import.done.conflictNote')}</p>}
      {rows.length > 0 && (
        <details className="import-skipped">
          <summary>{t('import.done.skipped', { count: rows.length + more })}</summary>
          <p>
            {lines.join(' ')}
            {hidden > 0 && ` ${t('import.done.more', { count: hidden })}`}
          </p>
        </details>
      )}
      <div className="ui-dialog-actions">
        {nextName ? (
          <Button onPress={onNext}>{t('import.done.next', { name: nextName })}</Button>
        ) : onBackToEmail ? (
          <Button onPress={onBackToEmail}>{t('import.done.backToEmail')}</Button>
        ) : (
          <Button onPress={onAnother}>{t('import.done.importAnother')}</Button>
        )}
        <Button variant="primary" onPress={onSeeMoney} autoFocus>
          {t('import.done.seeMoney')}
        </Button>
      </div>
    </div>
  )
}

function Count({ value, label }: { value: number; label: string }) {
  const { i18n } = useTranslation()
  return (
    <div className="import-count">
      <div className="import-count-value">{value.toLocaleString(i18n.language)}</div>
      <div className="import-count-label">{label}</div>
    </div>
  )
}

// ---------- a failure ----------

function FailedStep({
  problem,
  code,
  nextName,
  canChoose,
  onClose,
  onAnother,
  onNext,
}: {
  problem: ImportProblem
  code: string
  nextName: string | null
  canChoose: boolean
  onClose: () => void
  onAnother: () => void
  onNext: () => void
}) {
  const { t } = useTranslation()
  return (
    <div className="import-failed">
      <p className="ui-dialog-description" role="alert">
        {t(`import.failed.reasons.${problem}`)} {problem !== 'changed' && t('import.failed.nothingWritten')}
      </p>
      {showsCode(problem) && <p className="caption">{t('import.failed.code', { code })}</p>}
      <div className="ui-dialog-actions">
        <Button variant={canChoose || nextName ? 'ghost' : 'primary'} onPress={onClose} autoFocus={!canChoose && !nextName}>
          {t('import.failed.close')}
        </Button>
        {nextName ? (
          <Button variant="primary" onPress={onNext} autoFocus>
            {t('import.done.next', { name: nextName })}
          </Button>
        ) : (
          canChoose && (
            <Button variant="primary" onPress={onAnother} autoFocus>
              {t('import.failed.chooseAnother')}
            </Button>
          )
        )}
      </div>
    </div>
  )
}
