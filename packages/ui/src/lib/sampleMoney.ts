// The sample-data adapter: turns the prototype's sample bank (store.tsx, in display units) into
// the same response shapes the core's API returns, so the Money view has one rendering path for
// sample and live data (stage 2 plan, rule 10). Pure: everything it needs, including `today` and
// the user's changes made in sample mode (`SampleOverlay`), comes in as arguments.
//
// The sample bank is one current account in the display currency. Its amounts are floats in
// major units, as the prototype made them; they become minor units here, once, at the edge.
import {
  addDays,
  addMonths,
  type AccountList,
  type AccountSummary,
  type Alert,
  type AlertList,
  type Category,
  type CombinedEstimateResponse,
  type ForecastPoint,
  type ForecastResponse,
  type ManualBalance,
  type MerchantPage,
  type MerchantSummary,
  type MonthlyEstimateLine,
  type Recurring,
  type RecurringList,
  type TransactionListItem,
  type TransactionPage,
} from '@aide/shared'
import type { TransactionParams, MerchantParams } from './core'
import type * as Sample from './types'

/** What the user changed while exploring the sample data. Kept in memory only. */
export interface SampleOverlay {
  /** Recurring series ids the user said are not recurring. */
  ignored: readonly string[]
  /** A transaction's own category, by transaction id. */
  txCategory: Readonly<Record<string, Category>>
  /** A merchant's category chosen by the user, by merchant id. */
  merchantCategory: Readonly<Record<string, Category>>
  /** Merged merchant id -> the merchant it was folded into. */
  merges: Readonly<Record<string, string>>
  /** Typed-in balances, by account id. */
  balances: Readonly<Record<string, ManualBalance>>
  /** Names the user gave, by account id. */
  names: Readonly<Record<string, string>>
}

export const EMPTY_OVERLAY: SampleOverlay = { ignored: [], txCategory: {}, merchantCategory: {}, merges: {}, balances: {}, names: {} }

export interface SampleInput {
  today: string
  /** The display currency: sample amounts are in it. */
  currency: string
  txns: readonly Sample.Txn[]
  balance: number
  recurring: readonly Sample.Recurring[]
  forecast: readonly Sample.ForecastPoint[]
  /** Every sample alert, dismissed ones included. */
  alerts: readonly Sample.Alert[]
  /** Ids of the sample alerts the user dismissed (store.tsx). */
  dismissed: readonly string[]
  overlay: SampleOverlay
  /** Names in the user's language: they are data in the API, but invented ones here. */
  names: { account: string; institution: string }
}

export interface SampleBank {
  accounts: AccountList
  estimate: CombinedEstimateResponse
  alerts: AlertList
  recurring: RecurringList
  forecast: (accountId: string) => ForecastResponse
  transactions: (params?: TransactionParams) => TransactionPage
  merchants: (params?: MerchantParams) => MerchantPage
  merchant: (id: string) => MerchantSummary | undefined
  /** The store's id for an alert id of the adapter, to dismiss it in the store. */
  sampleAlertId: (id: string) => string | undefined
  /** The merchant a key names, merged or not: what a detach (undo of a merge) splits off. */
  idForKey: (key: string) => string | undefined
}

// ---------- ids ----------

/** FNV-1a over the text with a seed: four of them make a stable UUID-shaped id. */
function fnv(text: string, seed: number): number {
  let h = (0x811c9dc5 ^ seed) >>> 0
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

/** A version-4-shaped UUID derived from the text, the same on every run. */
export function sampleUuid(text: string): string {
  const hex = [1, 2, 3, 4].map((s) => fnv(text, s).toString(16).padStart(8, '0')).join('')
  const v = `${hex.slice(0, 12)}4${hex.slice(13, 16)}${((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)}${hex.slice(17, 32)}`
  return `${v.slice(0, 8)}-${v.slice(8, 12)}-${v.slice(12, 16)}-${v.slice(16, 20)}-${v.slice(20, 32)}`
}

export const SAMPLE_ACCOUNT_ID = sampleUuid('account:current')
const merchantId = (name: string) => sampleUuid(`merchant:${name}`)
const recurringId = (name: string) => sampleUuid(`recurring:${name}`)
const txId = (id: string) => sampleUuid(`txn:${id}`)
const alertId = (id: string) => sampleUuid(`alert:${id}`)
const merchantKey = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const CATEGORY: Record<Sample.Category, Category> = {
  Income: 'income',
  Rent: 'rent',
  Utilities: 'utilities',
  Subscriptions: 'subscriptions',
  Insurance: 'insurance',
  Groceries: 'groceries',
  Dining: 'dining',
  Transport: 'transport',
  Shopping: 'shopping',
  Other: 'other',
}

/** Display units to minor units: the one place the sample's floats are rounded. */
const minor = (major: number) => Math.round(major * 100)

export function buildSampleBank(input: SampleInput): SampleBank {
  const { today, currency, overlay } = input
  const stamp = `${today}T08:00:00.000Z`
  const txns = input.txns.filter((t) => t.date <= today)

  // Merchants: one per sample name; a merge points a name at another merchant.
  const names = [...new Set(txns.map((t) => t.merchant))].sort()
  const nameById = new Map(names.map((n) => [merchantId(n), n]))
  const resolve = (id: string): string => {
    let at = id
    for (let i = 0; i < 10 && overlay.merges[at] !== undefined; i++) at = overlay.merges[at]
    return at
  }
  const ruleCategory = new Map<string, Category>()
  for (const n of names) {
    const counts = new Map<Category, number>()
    for (const t of txns) if (t.merchant === n) counts.set(CATEGORY[t.category], (counts.get(CATEGORY[t.category]) ?? 0) + 1)
    ruleCategory.set(merchantId(n), [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'other')
  }
  const merchantCategory = (id: string): Category => overlay.merchantCategory[id] ?? ruleCategory.get(id) ?? 'other'

  // Recurring series: the prototype's monthly detection, with the user's "not recurring".
  const ignored = new Set(overlay.ignored)
  const recurring: Recurring[] = input.recurring.map((r) => {
    const id = recurringId(r.merchant)
    const mId = resolve(merchantId(r.merchant))
    return {
      id,
      accountId: SAMPLE_ACCOUNT_ID,
      key: merchantKey(r.merchant),
      merchantId: mId,
      merchantName: nameById.get(mId) ?? r.merchant,
      category: CATEGORY[r.category],
      cadence: 'monthly',
      usualAmountMinor: minor(r.previousAmount ?? r.amount),
      lastAmountMinor: minor(r.amount),
      previousAmountMinor: r.previousAmount === undefined ? null : minor(r.previousAmount),
      firstDate: addMonths(r.lastDate, -(r.count - 1)),
      lastDate: r.lastDate,
      nextExpectedDate: r.nextDate,
      occurrences: r.count,
      state: ignored.has(id) ? 'ignored' : r.overdueDays > 2 ? 'overdue' : 'active',
      createdAt: stamp,
      updatedAt: stamp,
    }
  })
  const recurringMerchants = new Set(recurring.filter((r) => r.state !== 'ignored').map((r) => r.merchantId))

  // Transactions, newest first as the core lists them.
  const items: TransactionListItem[] = txns
    .map((t): TransactionListItem => {
      const id = txId(t.id)
      const mId = resolve(merchantId(t.merchant))
      const own = overlay.txCategory[id]
      return {
        id,
        accountId: SAMPLE_ACCOUNT_ID,
        date: t.date,
        amountMinor: minor(t.amount),
        description: t.merchant.toUpperCase(),
        merchantId: mId,
        category: own ?? merchantCategory(mId),
        categoryByUser: own !== undefined,
        externalId: null,
        fingerprint: `sample-${t.id}`,
        source: 'file',
        importRunId: null,
        createdAt: stamp,
        merchantName: nameById.get(mId) ?? t.merchant,
        uncategorised: false,
      }
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))

  // Balance: the sample's, or the one the user typed in (shifting the whole curve by the difference).
  const sampleBalance = minor(input.balance)
  const typed = overlay.balances[SAMPLE_ACCOUNT_ID]
  const balanceMinor = typed ? typed.amountMinor : sampleBalance
  const shift = balanceMinor - sampleBalance

  const account: AccountSummary = {
    id: SAMPLE_ACCOUNT_ID,
    name: overlay.names[SAMPLE_ACCOUNT_ID] ?? input.names.account,
    nameIsDefault: false,
    institution: input.names.institution,
    type: 'checking',
    currency,
    externalId: null,
    bankProfileId: null,
    createdAt: stamp,
    updatedAt: stamp,
    balance: {
      date: today,
      amountMinor: balanceMinor,
      anchorDate: typed?.date ?? today,
      anchorSource: typed ? 'manual' : 'statement',
    },
    firstTransactionDate: items.at(-1)?.date ?? null,
    lastTransactionDate: items[0]?.date ?? null,
    lastDataDate: today,
    transactionCount: items.length,
    numberEnding: null,
  }
  const accounts: AccountList = {
    items: [account],
    total: {
      currency,
      rates: null,
      amountMinor: balanceMinor,
      accounts: [{ accountId: account.id, currency, balanceMinor, amountMinor: balanceMinor, converted: false }],
      leftOut: [],
    },
  }

  // Forecast.
  const seriesByName = new Map(recurring.map((r) => [r.merchantName, r]))
  const points: ForecastPoint[] = input.forecast.map((p) => ({
    date: p.date,
    balanceMinor: minor(p.balance) + shift,
    projected: p.projected,
    events: p.events.map((e) => {
      const series = seriesByName.get(e.label)
      return {
        label: e.label,
        amountMinor: minor(e.amount),
        ...(series && { merchantId: series.merchantId, recurringId: series.id }),
      }
    }),
  }))
  const projected = points.filter((p) => p.projected)
  const lowest = projected.reduce<ForecastPoint | null>((m, p) => (m === null || p.balanceMinor < m.balanceMinor ? p : m), null)

  // Monthly estimate: live series as committed, the last 90 days of everything else averaged.
  const lines = new Map<Category, MonthlyEstimateLine>()
  const line = (c: Category) => {
    let l = lines.get(c)
    if (!l) lines.set(c, (l = { category: c, monthlyMinor: 0, fixedMinor: 0 }))
    return l
  }
  let incomeMinor = 0
  let committedCount = 0
  for (const r of recurring) {
    if (r.state === 'ignored' || r.state === 'ended') continue
    if (r.lastAmountMinor > 0) incomeMinor += r.lastAmountMinor
    else {
      const l = line(r.category)
      l.monthlyMinor += -r.lastAmountMinor
      l.fixedMinor += -r.lastAmountMinor
      committedCount++
    }
  }
  const since = addDays(today, -89)
  const dayToDay = new Map<Category, number>()
  for (const t of items) {
    if (t.date < since || t.amountMinor >= 0 || (t.merchantId !== null && recurringMerchants.has(t.merchantId))) continue
    if (t.category === 'transfers') continue
    dayToDay.set(t.category, (dayToDay.get(t.category) ?? 0) - t.amountMinor)
  }
  for (const [c, sum] of dayToDay) line(c).monthlyMinor += Math.round(sum / 3)
  const estimateLines = [...lines.values()].sort((a, b) => b.monthlyMinor - a.monthlyMinor)
  const spendMinor = estimateLines.reduce((s, l) => s + l.monthlyMinor, 0)
  const committedMinor = estimateLines.reduce((s, l) => s + l.fixedMinor, 0)
  const estimate: CombinedEstimateResponse = {
    currency,
    rates: null,
    today,
    incomeMinor,
    spendMinor,
    committedMinor,
    committedCount,
    dayToDayMinor: spendMinor - committedMinor,
    averageDays: 90,
    lines: estimateLines,
    accounts: [{ accountId: account.id, currency, converted: false }],
    leftOut: [],
  }

  // Alerts.
  const txnIdMap = new Map(input.txns.map((t) => [t.id, t]))
  const sampleIdById = new Map<string, string>()
  const alerts: Alert[] = input.alerts.map((a): Alert => {
    const id = alertId(a.id)
    sampleIdById.set(id, a.id)
    const dismissed = input.dismissed.includes(a.id)
    const base = {
      id,
      accountId: account.id,
      key: a.id,
      severity: a.severity,
      status: dismissed ? ('dismissed' as const) : ('open' as const),
      transactionIds: (a.txnIds ?? []).map(txId),
      ...(a.suggestDueInDays !== undefined && { suggestDueInDays: a.suggestDueInDays }),
      createdAt: stamp,
      updatedAt: stamp,
      dismissedAt: dismissed ? stamp : null,
      resolvedAt: null,
    }
    const firstDate = txnIdMap.get(a.txnIds?.[0] ?? '')?.date ?? today
    switch (a.kind) {
      case 'low-balance':
        return {
          ...base,
          kind: 'low-balance',
          date: addDays(today, a.days),
          balanceMinor: minor(a.balance),
          bufferMinor: minor(a.buffer),
          currency,
          ...(a.cause && { cause: { label: a.cause.label, amountMinor: -minor(a.cause.amount) } }),
        }
      case 'missed':
        return {
          ...base,
          kind: 'missed',
          merchantId: resolve(merchantId(a.merchant)),
          merchant: a.merchant,
          recurringId: recurringId(a.merchant),
          amountMinor: -minor(a.amount),
          currency,
          expectedDate: addDays(today, -a.overdueDays),
          occurrences: Math.max(1, a.months),
        }
      case 'price-change':
        return {
          ...base,
          kind: 'price-change',
          merchantId: resolve(merchantId(a.merchant)),
          merchant: a.merchant,
          recurringId: recurringId(a.merchant),
          amountMinor: -minor(a.amount),
          previousMinor: -minor(a.previous),
          currency,
          date: input.recurring.find((r) => r.merchant === a.merchant)?.lastDate ?? today,
        }
      case 'suspicious':
        return {
          ...base,
          kind: 'unfamiliar',
          merchantId: resolve(merchantId(a.merchant)),
          merchant: a.merchant,
          amountMinor: -minor(a.amount),
          currency,
          date: firstDate,
        }
      case 'duplicate':
        return {
          ...base,
          kind: 'duplicate',
          merchantId: resolve(merchantId(a.merchant)),
          merchant: a.merchant,
          amountMinor: -minor(a.amount),
          currency,
          date: firstDate,
          count: Math.max(2, a.count),
        }
    }
  })

  // Merchants as the merchant list returns them.
  const summaries = new Map<string, MerchantSummary>()
  for (const n of names) {
    const id = merchantId(n)
    if (resolve(id) !== id) continue
    const own = items.filter((t) => t.merchantId === id)
    const user = overlay.merchantCategory[id] !== undefined
    summaries.set(id, {
      id,
      key: merchantKey(n),
      name: n,
      category: merchantCategory(id),
      categorySource: user ? 'user' : 'rule',
      aliases: names.filter((o) => o !== n && resolve(merchantId(o)) === id).map(merchantKey),
      notes: null,
      createdAt: stamp,
      updatedAt: stamp,
      transactionCount: own.length,
      totals: [{ currency, count: own.length, totalMinor: own.reduce((s, t) => s + t.amountMinor, 0) }],
    })
  }

  return {
    accounts,
    estimate,
    alerts: { items: alerts },
    recurring: { items: recurring },
    forecast: (id) => ({
      accountId: id,
      today,
      forecast: id === account.id ? { accountId: id, currency, today, points, lowest } : null,
      notes: id === account.id ? [] : [{ code: 'no-transactions' }],
    }),
    transactions: (params = {}) => pageOfTransactions(items, params, currency),
    merchants: (params = {}) => {
      const q = params.q?.toLowerCase()
      const all = [...summaries.values()]
        .filter((m) => !q || m.name.toLowerCase().includes(q) || m.key.includes(q))
        .filter((m) => !params.category || m.category === params.category)
        .filter(() => !params.accountId || params.accountId === account.id)
        .sort((a, b) => a.name.localeCompare(b.name))
      const limit = params.limit ?? 100
      const offset = params.offset ?? 0
      return { items: all.slice(offset, offset + limit), total: all.length, limit, offset }
    },
    merchant: (id) => summaries.get(resolve(id)),
    sampleAlertId: (id) => sampleIdById.get(id),
    idForKey: (key) => {
      const n = names.find((x) => merchantKey(x) === key)
      return n === undefined ? undefined : merchantId(n)
    },
  }
}

/** Filters, sums and pages like GET /v1/transactions (one currency, so nothing is converted). */
function pageOfTransactions(all: readonly TransactionListItem[], p: TransactionParams, currency: string): TransactionPage {
  const q = p.q?.trim().toLowerCase()
  const matches = all.filter(
    (t) =>
      (!p.accountId || t.accountId === p.accountId) &&
      (!p.from || t.date >= p.from) &&
      (!p.to || t.date <= p.to) &&
      (!p.merchantId || t.merchantId === p.merchantId) &&
      (!p.category || t.category === p.category) &&
      (p.minAmount === undefined || t.amountMinor >= p.minAmount) &&
      (p.maxAmount === undefined || t.amountMinor <= p.maxAmount) &&
      (!q || t.description.toLowerCase().includes(q) || (t.merchantName ?? '').toLowerCase().includes(q)),
  )
  const inMinor = matches.reduce((s, t) => s + Math.max(0, t.amountMinor), 0)
  const outMinor = matches.reduce((s, t) => s + Math.min(0, t.amountMinor), 0)
  const limit = p.limit ?? 100
  const offset = p.offset ?? 0
  return {
    items: matches.slice(offset, offset + limit),
    total: matches.length,
    limit,
    offset,
    totals: matches.length ? [{ currency, count: matches.length, inMinor, outMinor }] : [],
    combined: { currency, rates: null, inMinor, outMinor, convertedCurrencies: [], leftOutCurrencies: [] },
  }
}
