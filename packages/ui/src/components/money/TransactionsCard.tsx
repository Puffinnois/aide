import { useEffect, useMemo, useRef, useState } from 'react'
import { Filter, GitMerge, MoreHorizontal, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { CATEGORIES, CategorySchema, type AccountSummary, type TransactionListItem, type TransactionPage } from '@aide/shared'
import type { TransactionParams } from '../../lib/core'
import { useFormat } from '../../lib/format'
import { useMoneyTransactions, type Loadable } from '../../lib/moneyData'
import { DATE_RANGES, PAGE_SIZE, hasNext, hasPrevious, pageRange, rangeDates, type DateRange } from '../../lib/moneyModel'
import { NARROW, useMediaQuery } from '../../lib/useMediaQuery'
import { useDebounced } from '../../lib/useDebounced'
import { Button } from '../ui/Button'
import { Menu, MenuItem } from '../ui/Menu'
import { SearchField } from '../ui/SearchField'
import { Select } from '../ui/Select'
import { Skeleton, SkeletonGroup } from '../ui/Skeleton'
import { Cell, Column, Row, Table, TableBody, TableHeader } from '../ui/Table'
import { CategoryPicker } from './CategoryPicker'
import { MergeDialog } from './MergeDialog'

interface Props {
  accounts: AccountSummary[]
  today: string
  /** Opens filtered to this account, scrolled into view ("Show transactions" on Accounts). */
  initialAccountId?: string
}

/** Every transaction, filtered and paged by the core, with the category and merchant actions on each row. */
export function TransactionsCard({ accounts, today, initialAccountId }: Props) {
  const { t } = useTranslation()
  const narrow = useMediaQuery(NARROW)
  const [search, setSearch] = useState('')
  const q = useDebounced(search.trim())
  const [accountId, setAccountId] = useState(() => (initialAccountId && accounts.some((a) => a.id === initialAccountId) ? initialAccountId : 'all'))
  const section = useRef<HTMLElement>(null)
  const opensFiltered = useRef(accountId !== 'all')
  useEffect(() => {
    if (opensFiltered.current) section.current?.scrollIntoView({ block: 'start' })
  }, [])
  const [category, setCategory] = useState('any')
  const [range, setRange] = useState<DateRange>('90d')
  const [merchant, setMerchant] = useState<{ id: string; name: string } | null>(null)
  const [offset, setOffset] = useState(0)
  const [merging, setMerging] = useState<{ id: string; name: string } | null>(null)

  // Any filter change starts again from the first page.
  const filterKey = `${q}|${accountId}|${category}|${range}|${merchant?.id ?? ''}`
  const [lastKey, setLastKey] = useState(filterKey)
  if (lastKey !== filterKey) {
    setLastKey(filterKey)
    setOffset(0)
  }

  const params = useMemo<TransactionParams>(() => {
    const cat = CategorySchema.safeParse(category)
    return {
      limit: PAGE_SIZE,
      offset,
      ...(q && { q }),
      ...(accountId !== 'all' && { accountId }),
      ...(cat.success && { category: cat.data }),
      ...(merchant && { merchantId: merchant.id }),
      ...rangeDates(range, today),
    }
  }, [q, accountId, category, range, merchant, offset, today])
  const page = useMoneyTransactions(params)
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts])
  const filtered = q !== '' || accountId !== 'all' || category !== 'any' || range !== '90d' || merchant !== null

  const rowProps = {
    accountOf: (tx: TransactionListItem) => byId.get(tx.accountId),
    showAccount: accounts.length > 1,
    onMerge: setMerging,
    onOnly: setMerchant,
  }

  return (
    <section className="card tx-card" aria-labelledby="money-tx" ref={section}>
      <div className="card-head tx-head">
        <h2 id="money-tx">{t('money.tx.title')}</h2>
        <div className="tx-filters">
          <SearchField
            label={t('money.tx.searchLabel')}
            placeholder={t('money.tx.searchPlaceholder')}
            value={search}
            onChange={setSearch}
            clearLabel={t('ui.close')}
          />
          {accounts.length > 1 && (
            <Select
              aria-label={t('money.tx.account')}
              value={accountId}
              onChange={setAccountId}
              options={[{ id: 'all', label: t('money.tx.allAccounts') }, ...accounts.map((a) => ({ id: a.id, label: a.name }))]}
            />
          )}
          <Select
            aria-label={t('money.tx.category')}
            value={category}
            onChange={setCategory}
            options={[{ id: 'any', label: t('money.tx.anyCategory') }, ...CATEGORIES.map((c) => ({ id: c, label: t(`category.${c}`) }))]}
          />
          <Select
            aria-label={t('money.tx.range')}
            value={range}
            onChange={(v) => setRange(DATE_RANGES.find((r) => r === v) ?? '90d')}
            options={DATE_RANGES.map((r) => ({ id: r, label: t(`money.tx.ranges.${r}`) }))}
          />
        </div>
      </div>
      {merchant && (
        <div className="tx-chip">
          <Filter size={13} aria-hidden />
          {t('money.tx.merchantOnly', { merchant: merchant.name })}
          <Button variant="ghost" size="small" icon aria-label={t('ui.close')} onPress={() => setMerchant(null)}>
            <X size={13} aria-hidden />
          </Button>
        </div>
      )}

      {page.loading ? (
        <SkeletonGroup label={t('ui.loading')}>
          {[0, 1, 2, 3, 4].map((i) => (
            <div className="skeleton-row" key={i}>
              <Skeleton width="12%" />
              <Skeleton width="40%" />
              <Skeleton width="16%" />
              <Skeleton width="14%" />
            </div>
          ))}
        </SkeletonGroup>
      ) : !page.data ? (
        <p className="muted-line">{t('money.unavailable')}</p>
      ) : page.data.items.length === 0 ? (
        <div className="notice">
          <p>{t('money.tx.none')}</p>
          {filtered && (
            <Button
              onPress={() => {
                setSearch('')
                setAccountId('all')
                setCategory('any')
                setRange('all')
                setMerchant(null)
              }}
            >
              {t('money.tx.clear')}
            </Button>
          )}
        </div>
      ) : (
        <div className={page.stale ? 'is-stale' : undefined} aria-busy={page.stale}>
          {narrow ? <TxList items={page.data.items} {...rowProps} /> : <TxTable items={page.data.items} {...rowProps} />}
          <PageFoot page={page} onOffset={setOffset} />
        </div>
      )}
      <MergeDialog merchant={merging} onClose={() => setMerging(null)} />
    </section>
  )
}

interface RowProps {
  items: TransactionListItem[]
  accountOf: (tx: TransactionListItem) => AccountSummary | undefined
  showAccount: boolean
  onMerge: (m: { id: string; name: string }) => void
  onOnly: (m: { id: string; name: string }) => void
}

function TxTable({ items, accountOf, showAccount, onMerge, onOnly }: RowProps) {
  const { t } = useTranslation()
  const f = useFormat()
  return (
    <Table aria-label={t('money.tx.title')} className="tx-table">
      <TableHeader>
        <Column>{t('money.tx.date')}</Column>
        <Column isRowHeader>{t('money.tx.payee')}</Column>
        <Column>{t('money.tx.category')}</Column>
        {showAccount && <Column>{t('money.tx.account')}</Column>}
        <Column align="end">{t('money.tx.amount')}</Column>
        <Column align="end">
          <span className="visually-hidden">{t('money.tx.actions')}</span>
        </Column>
      </TableHeader>
      {/* The rows are cached per item: a new account column (a second account arrives) must rebuild them. */}
      <TableBody items={items} dependencies={[showAccount, accountOf]}>
        {(tx) => {
          const account = accountOf(tx)
          return (
            <Row id={tx.id}>
              <Cell className="nowrap">{f.date(tx.date)}</Cell>
              <Cell>
                <div className="strong">{tx.merchantName ?? tx.description}</div>
                <div className="caption clip">{tx.description}</div>
              </Cell>
              <Cell>
                <CategoryPicker tx={tx} />
              </Cell>
              {showAccount && <Cell className="clip-cell">{account?.name}</Cell>}
              <Cell align="end" numeric className="nowrap">
                <span className={tx.amountMinor > 0 ? 'pos' : 'strong'}>{f.minor(tx.amountMinor, account?.currency ?? 'XXX', { sign: tx.amountMinor > 0 })}</span>
              </Cell>
              <Cell align="end">
                <RowMenu tx={tx} onMerge={onMerge} onOnly={onOnly} />
              </Cell>
            </Row>
          )
        }}
      </TableBody>
    </Table>
  )
}

function TxList({ items, accountOf, showAccount, onMerge, onOnly }: RowProps) {
  const f = useFormat()
  return (
    <ul className="row-list tx-list">
      {items.map((tx) => {
        const account = accountOf(tx)
        return (
          <li key={tx.id}>
            <div className="grow">
              <div className="strong clip">{tx.merchantName ?? tx.description}</div>
              <div className="caption tx-list-meta">
                <span>{f.date(tx.date)}</span>
                <span aria-hidden>·</span>
                <CategoryPicker tx={tx} compact />
                {showAccount && account && <span className="clip">· {account.name}</span>}
              </div>
            </div>
            <div className="row-list-end">
              <span className={`num ${tx.amountMinor > 0 ? 'pos' : ''}`}>{f.minor(tx.amountMinor, account?.currency ?? 'XXX', { sign: tx.amountMinor > 0 })}</span>
              <RowMenu tx={tx} onMerge={onMerge} onOnly={onOnly} />
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function RowMenu({ tx, onMerge, onOnly }: { tx: TransactionListItem; onMerge: RowProps['onMerge']; onOnly: RowProps['onOnly'] }) {
  const { t } = useTranslation()
  if (tx.merchantId === null || tx.merchantName === null) return null
  const merchant = { id: tx.merchantId, name: tx.merchantName }
  return (
    <Menu
      label={t('money.tx.more', { name: merchant.name })}
      trigger={
        <Button variant="ghost" size="small" icon aria-label={t('money.tx.more', { name: merchant.name })}>
          <MoreHorizontal size={15} aria-hidden />
        </Button>
      }
      onAction={(key) => (key === 'merge' ? onMerge(merchant) : onOnly(merchant))}
    >
      <MenuItem id="merge" textValue={t('money.merge.menu')}>
        <GitMerge size={14} aria-hidden /> {t('money.merge.menu')}
      </MenuItem>
      <MenuItem id="only" textValue={t('money.tx.showMerchant', { merchant: merchant.name })}>
        <Filter size={14} aria-hidden /> {t('money.tx.showMerchant', { merchant: merchant.name })}
      </MenuItem>
    </Menu>
  )
}

function PageFoot({ page, onOffset }: { page: Loadable<TransactionPage>; onOffset: (offset: number) => void }) {
  const { t } = useTranslation()
  const f = useFormat()
  const data = page.data
  if (!data) return null
  const { from, to, total } = pageRange(data)
  const c = data.combined
  return (
    <div className="tx-foot">
      <span>
        {t('money.tx.count', { from, to, total })}
        {' · '}
        {t('money.tx.sums', { out: f.minor(Math.abs(c.outMinor), c.currency), in: f.minor(c.inMinor, c.currency) })}
        {c.leftOutCurrencies.length > 0 && <> · {t('money.tx.notConverted', { currencies: c.leftOutCurrencies.join(', ') })}</>}
      </span>
      <div className="tx-pager">
        <Button isDisabled={!hasPrevious(data) || page.stale} onPress={() => onOffset(Math.max(0, data.offset - data.limit))}>
          {t('money.tx.previous')}
        </Button>
        <Button isDisabled={!hasNext(data) || page.stale} onPress={() => onOffset(data.offset + data.limit)}>
          {t('money.tx.next')}
        </Button>
      </div>
    </div>
  )
}
