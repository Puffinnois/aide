import { useState } from 'react'
import { EyeOff, Undo2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Recurring, RecurringList } from '@aide/shared'
import { useFormat } from '../../lib/format'
import { useMoneyActions, type Loadable } from '../../lib/moneyData'
import { recurringPreview, recurringRows } from '../../lib/moneyModel'
import { NARROW, useMediaQuery } from '../../lib/useMediaQuery'
import { Button } from '../ui/Button'
import { Skeleton, SkeletonGroup } from '../ui/Skeleton'
import { Cell, Column, Row, Table, TableBody, TableHeader } from '../ui/Table'
import { Tooltip } from '../ui/Tooltip'

/** Recurring series across accounts: the next few, then all of them, with Ignore and Un-ignore. */
/** Recurring series carry amounts only: the currency is their account's, from the account list. */
type Currencies = ReadonlyMap<string, string>

export function RecurringCard({ recurring, currencies }: { recurring: Loadable<RecurringList>; currencies: Currencies }) {
  const { t } = useTranslation()
  const narrow = useMediaQuery(NARROW)
  const [all, setAll] = useState(false)
  const items = recurring.data?.items ?? []
  const rows = all ? recurringRows(items) : recurringPreview(items)

  return (
    <section className="card" aria-labelledby="money-recurring">
      <div className="card-head">
        <h2 id="money-recurring">{t('money.recurring.title')}</h2>
      </div>
      {recurring.loading ? (
        <SkeletonGroup label={t('ui.loading')}>
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} width={`${90 - i * 8}%`} />
          ))}
        </SkeletonGroup>
      ) : !recurring.data ? (
        <p className="muted-line">{t('money.unavailable')}</p>
      ) : items.length === 0 ? (
        <p className="muted-line">{t('money.recurring.none')}</p>
      ) : (
        <>
          {narrow ? <RecurringList rows={rows} currencies={currencies} /> : <RecurringTable rows={rows} currencies={currencies} />}
          {items.length > recurringPreview(items).length && (
            <Button variant="ghost" size="small" className="more-link" onPress={() => setAll((v) => !v)} aria-expanded={all}>
              {all ? t('money.recurring.fewer') : t('money.recurring.all', { count: items.length })}
            </Button>
          )}
        </>
      )}
    </section>
  )
}

function useRow(currencies: Currencies) {
  const { t } = useTranslation()
  const f = useFormat()
  const actions = useMoneyActions()
  const next = (r: Recurring) =>
    r.state === 'overdue' ? (
      <span className="late">{t('money.recurring.late')}</span>
    ) : r.state === 'ignored' ? (
      t('money.recurring.ignored')
    ) : r.state === 'ended' ? (
      t('money.recurring.ended')
    ) : (
      f.date(r.nextExpectedDate)
    )
  const amount = (r: Recurring) => (
    <span className={r.lastAmountMinor > 0 ? 'pos' : 'strong'}>
      {f.minor(r.lastAmountMinor, currencies.get(r.accountId) ?? 'XXX', { sign: true })}
    </span>
  )
  const action = (r: Recurring) => {
    const ignored = r.state === 'ignored'
    const label = t(ignored ? 'money.recurring.unignoreLabel' : 'money.recurring.ignoreLabel', { name: r.merchantName })
    return (
      <Tooltip content={label}>
        <Button variant="ghost" size="small" aria-label={label} onPress={() => actions.setRecurringIgnored(r, !ignored)}>
          {ignored ? <Undo2 size={14} aria-hidden /> : <EyeOff size={14} aria-hidden />}
          {ignored ? t('money.recurring.unignore') : t('money.recurring.ignore')}
        </Button>
      </Tooltip>
    )
  }
  return { next, amount, action, cadence: (r: Recurring) => t(`money.recurring.cadence.${r.cadence}`) }
}

function RecurringTable({ rows, currencies }: { rows: Recurring[]; currencies: Currencies }) {
  const { t } = useTranslation()
  const row = useRow(currencies)
  return (
    <Table aria-label={t('money.recurring.title')}>
      <TableHeader>
        <Column isRowHeader>{t('money.recurring.payee')}</Column>
        <Column>{t('money.recurring.every')}</Column>
        <Column>{t('money.recurring.next')}</Column>
        <Column align="end">{t('money.recurring.amount')}</Column>
        <Column align="end">
          <span className="visually-hidden">{t('money.recurring.actions')}</span>
        </Column>
      </TableHeader>
      <TableBody items={rows}>
        {(r) => (
          <Row id={r.id} className={r.state === 'ignored' || r.state === 'ended' ? 'is-muted' : undefined}>
            <Cell>
              <span className="strong">{r.merchantName}</span>
            </Cell>
            <Cell>{row.cadence(r)}</Cell>
            <Cell className="nowrap">{row.next(r)}</Cell>
            <Cell align="end" numeric className="nowrap">
              {row.amount(r)}
            </Cell>
            <Cell align="end">{r.state !== 'ended' && row.action(r)}</Cell>
          </Row>
        )}
      </TableBody>
    </Table>
  )
}

function RecurringList({ rows, currencies }: { rows: Recurring[]; currencies: Currencies }) {
  const { t } = useTranslation()
  const f = useFormat()
  const row = useRow(currencies)
  return (
    <ul className="row-list">
      {rows.map((r) => (
        <li key={r.id} className={r.state === 'ignored' || r.state === 'ended' ? 'is-muted' : undefined}>
          <div className="grow">
            <div className="strong">{r.merchantName}</div>
            <div className="caption">
              {r.state === 'active'
                ? t('money.recurring.line', { every: row.cadence(r).toLocaleLowerCase(), date: f.date(r.nextExpectedDate) })
                : row.next(r)}
            </div>
          </div>
          <div className="row-list-end">
            <span className="num">{row.amount(r)}</span>
            {r.state !== 'ended' && row.action(r)}
          </div>
        </li>
      ))}
    </ul>
  )
}
