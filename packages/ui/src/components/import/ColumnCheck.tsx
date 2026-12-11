import type { TFunction } from 'i18next'
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CsvInference, CsvProfile } from '@aide/shared'
import { useFormat, minorToDecimal } from '../../lib/format'
import { parse } from '../../lib/dates'
import {
  choicesChangeTotals,
  columnCount,
  dateOrderQuestion,
  doubt,
  initialChoices,
  profileFromChoices,
  roleField,
  roleOptions,
  type ColumnRole,
  type MappingProblem,
  type ProfileChoices,
} from '../../lib/importFlow'
import { Button } from '../ui/Button'
import { ChoiceGroup } from '../ui/ChoiceGroup'
import { Segmented } from '../ui/Segmented'
import { Select } from '../ui/Select'

interface Props {
  inference: CsvInference
  /** What the user chose before going on to a later question and coming back. */
  choices?: ProfileChoices
  onConfirm: (profile: CsvProfile, choices: ProfileChoices) => void
  onCancel: () => void
}

const DELIMITER_KEY = { ',': 'comma', ';': 'semicolon', '\t': 'tab', '|': 'pipe' } as const

/**
 * "Check how to read this file" (design: Import.dc.html, step 2): the core's reading of an
 * unknown CSV, a role picker over each column, the first rows as written, the date order when
 * the dates read both ways, and what the import would write. Confirming sends the profile with
 * the user's corrections; the core saves it, so the next file from this bank imports silently.
 */
export function ColumnCheck({ inference, choices: earlier, onConfirm, onCancel }: Props) {
  const { t, i18n } = useTranslation()
  const f = useFormat()
  const initial = useMemo(() => initialChoices(inference), [inference])
  const [choices, setChoices] = useState<ProfileChoices>(earlier ?? initial)
  const [problem, setProblem] = useState<MappingProblem | null>(null)
  const problemId = useId()
  const { profile, preview } = inference
  const width = columnCount(preview)
  const options = roleOptions(inference).map((r) => ({ id: r, label: t(`import.profile.roles.${r}`) }))
  const question = dateOrderQuestion(inference, choices)
  const edited = choicesChangeTotals(initial, choices)
  const decimalDoubt = doubt(inference, 'decimalSeparator')
  const singleAmount =
    choices.roles.includes('amount') && !choices.roles.some((r) => r === 'debit' || r === 'credit' || r === 'indicator')
  const askSign = singleAmount && (profile.amount.kind !== 'signed' || doubt(inference, 'sign') !== null)
  const dateReason = inference.fields.find((g) => g.field === 'dateFormat')?.reason

  const encodingWindows = profile.encoding === 'windows-1252' || inference.fields.some((g) => g.field === 'encoding' && g.reason === 'not-utf-8')
  const longDate = new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'long', year: 'numeric' })
  const amount = (minor: number) =>
    preview.currency
      ? f.minor(minor, preview.currency)
      : new Intl.NumberFormat(i18n.language, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minorToDecimal(minor, 'EUR'))

  const change = (patch: Partial<ProfileChoices>) => {
    setProblem(null)
    setChoices((c) => ({ ...c, ...patch }))
  }
  const setRole = (column: number, role: ColumnRole) => change({ roles: choices.roles.map((r, i) => (i === column ? role : r)) })

  const confirm = () => {
    const built = profileFromChoices(profile, preview.header, choices)
    if (built.ok) onConfirm(built.profile, choices)
    else setProblem(built.problem)
  }

  const summary = edited
    ? t('import.profile.summaryEdited', { shown: preview.rows.length })
    : [
        t('import.profile.summary', { shown: preview.rows.length, count: preview.readableRows, out: amount(Math.abs(preview.outMinor)), in: amount(preview.inMinor) }),
        preview.skippedRows > 0 ? t('import.profile.willSkip', { count: preview.skippedRows }) : '',
      ]
        .filter(Boolean)
        .join(' ')

  return (
    <div className="column-check">
      <div className="import-facts">
        <span>
          {t('import.profile.separator')} <strong>{profile.delimiter ? t(`import.profile.separators.${DELIMITER_KEY[profile.delimiter]}`) : '—'}</strong>
        </span>
        <span>
          {t('import.profile.encoding')} <strong>{t(encodingWindows ? 'import.profile.encodings.latin1' : 'import.profile.encodings.utf8')}</strong>
        </span>
        {decimalDoubt ? (
          <span className="import-fact-choice">
            <span className="pill warning">{t('import.profile.check')}</span>
            <Segmented
              label={t('import.profile.decimalChoice')}
              value={choices.decimalSeparator}
              onChange={(id) => change({ decimalSeparator: id === ',' ? ',' : '.' })}
              options={[
                { id: ',', label: t('import.profile.decimals.comma') },
                { id: '.', label: t('import.profile.decimals.dot') },
              ]}
            />
          </span>
        ) : (
          <span>
            {t('import.profile.decimal')} <strong>{t(choices.decimalSeparator === ',' ? 'import.profile.decimals.comma' : 'import.profile.decimals.dot')}</strong>
          </span>
        )}
        {question && (
          <span className="import-fact-check">
            <span className="pill warning">{t('import.profile.check')}</span>
            {t(dateReason === 'date-order-conflict' ? 'import.profile.datesConflict' : 'import.profile.datesAmbiguous')}
          </span>
        )}
      </div>

      <div className="import-table-wrap" role="region" aria-label={t('import.profile.table')} tabIndex={0}>
        <table className="import-table">
          <thead>
            <tr>
              {Array.from({ length: width }, (_, i) => {
                const role = choices.roles[i] ?? 'ignore'
                const field = roleField(role)
                const unsure = field !== null && doubt(inference, field) !== null && role === (initial.roles[i] ?? 'ignore')
                return (
                  <th key={i} scope="col">
                    <Select
                      aria-label={t('import.profile.columnIs', { n: i + 1 })}
                      value={role}
                      options={options}
                      onChange={(id) => setRole(i, id as ColumnRole)}
                      className="import-role"
                    />
                    <div className="import-col-name">
                      {preview.header?.[i]?.trim() || t('import.profile.columnN', { n: i + 1 })}
                      {unsure && <span className="pill warning">{t('import.profile.check')}</span>}
                    </div>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {preview.rows.map((row) => (
              <tr key={row.line} className={row.problem ? 'is-skipped' : undefined}>
                {Array.from({ length: width }, (_, i) => (
                  <td key={i}>
                    {row.cells[i] ?? ''}
                    {i === 0 && row.problem && <span className="visually-hidden"> ({t('import.profile.skippedRow')})</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {askSign && (
        <ChoiceGroup
          className="import-question"
          label={t('import.profile.sign')}
          value={choices.expenses}
          onChange={(id) => change({ expenses: id === 'positive' ? 'positive' : 'negative' })}
          choices={[
            { id: 'negative', label: t('import.profile.signNegative') },
            { id: 'positive', label: t('import.profile.signPositive') },
          ]}
        />
      )}

      {question && (
        <ChoiceGroup
          className="import-question"
          label={t('import.profile.readAs', { date: question.sample })}
          value={choices.dateFormat}
          onChange={(format) => change({ dateFormat: format })}
          choices={[
            {
              id: question.dayFirst.format,
              label: (
                <>
                  {longDate.format(parse(question.dayFirst.date))} <span className="muted">{t('import.profile.dayFirstHint')}</span>
                </>
              ),
            },
            {
              id: question.monthFirst.format,
              label: (
                <>
                  {longDate.format(parse(question.monthFirst.date))} <span className="muted">{t('import.profile.monthFirstHint')}</span>
                </>
              ),
            },
          ]}
        />
      )}

      {problem && (
        <p id={problemId} className="import-problem" role="alert">
          {problemText(problem, t)}
        </p>
      )}

      <div className="import-foot">
        <span className="caption">{summary}</span>
        <div className="import-actions">
          <Button variant="ghost" onPress={onCancel}>
            {t('import.profile.cancel')}
          </Button>
          <Button variant="primary" onPress={confirm} aria-describedby={problem ? problemId : undefined}>
            {edited ? t('import.profile.confirmEdited') : t('import.profile.confirm', { count: preview.readableRows })}
          </Button>
        </div>
      </div>
    </div>
  )
}

function problemText(p: MappingProblem, t: TFunction): string {
  switch (p.kind) {
    case 'date-missing':
      return t('import.profile.problem.dateMissing')
    case 'description-missing':
      return t('import.profile.problem.descriptionMissing')
    case 'description-too-many':
      return t('import.profile.problem.descriptionTooMany')
    case 'amount-missing':
      return t('import.profile.problem.amountMissing')
    case 'amount-mixed':
      return t('import.profile.problem.amountMixed')
    case 'several':
      return t('import.profile.problem.several', { role: t(`import.profile.roles.${p.role}`) })
    case 'invalid':
      return t('import.profile.problem.invalid')
  }
}
