// The input, read once into the shape every analysis step uses: transactions sorted, each with
// its merchant and whether that merchant is a generic one, the dates that bound the data, and
// the amount comparison every step shares.
import { addDays, NON_SPEND_CATEGORIES, type Category } from '@aide/shared'
import { dailyAnchors, ledgerOf, type Ledger } from '../balances.js'
import { GENERIC_MERCHANTS } from '../merchants/brands.js'
import { refineKind } from '../merchants/match.js'
import { normaliseDescription } from '../merchants/normalise.js'
import type { MovementKind } from '../merchants/types.js'
import { majorUnits } from './arith.js'
import { SAME_AMOUNT_FLOOR_MAJOR, SAME_AMOUNT_PERCENT } from './constants.js'
import type { AnalysisInput, AnalysisMerchant, AnalysisTransaction } from './types.js'

export interface Txn extends AnalysisTransaction {
  merchant: AnalysisMerchant | undefined
  /** A generic merchant ("card payment", "transfer"): it groups unrelated movements. */
  generic: boolean
}

export interface Context {
  input: AnalysisInput
  accountId: string
  currency: string
  today: string
  /** Transactions dated up to `today`, by date then id. */
  txns: Txn[]
  /** Every transaction, `today`'s cut not applied: balances read the whole ledger. */
  ledger: Ledger
  firstDate: string | undefined
  /** Latest transaction date up to `today`. */
  lastTxnDate: string | undefined
  /**
   * The latest day the account has data for: its last transaction or balance anchor, at most
   * `today`. Whether a payment was missed is judged at this date, not at `today`: an account
   * not imported for a month has not missed its payments, it is stale.
   */
  dataThrough: string | undefined
  /** What a missed payment is judged against: `dataThrough`, or `today` with no data. */
  asOf: string
  /** Within 3% of the larger, or less than half a major unit apart (constants.ts). */
  sameAmount(a: number, b: number, percent?: number): boolean
  kindOf(t: Txn): MovementKind
  /** `major` major units of the account's currency, in minor units. */
  major(units: number): number
}

const GENERIC_KEYS: ReadonlySet<string> = new Set(Object.values(GENERIC_MERCHANTS).map((g) => g.key))

const byDateThenId = (a: AnalysisTransaction, b: AnalysisTransaction): number =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0

export function createContext(input: AnalysisInput): Context {
  const { today } = input
  const currency = input.account.currency
  const merchants = new Map(input.merchants.map((m) => [m.id, m]))
  const sorted = [...input.transactions].sort(byDateThenId)
  const txns: Txn[] = []
  for (const t of sorted) {
    if (t.date > today) continue
    const merchant = t.merchantId === null ? undefined : merchants.get(t.merchantId)
    txns.push({ ...t, merchant, generic: merchant === undefined || GENERIC_KEYS.has(merchant.key) })
  }
  const firstDate = txns[0]?.date
  const lastTxnDate = txns[txns.length - 1]?.date
  let lastAnchor: string | undefined
  for (const a of dailyAnchors(input.anchors, input.balanceOptions)) if (a.date <= today) lastAnchor = a.date
  const dataThrough = lastTxnDate === undefined ? lastAnchor : lastAnchor === undefined || lastTxnDate > lastAnchor ? lastTxnDate : lastAnchor

  const floor = majorUnits(currency, 1, SAME_AMOUNT_FLOOR_MAJOR)
  const kinds = new Map<string, MovementKind>()
  return {
    input,
    accountId: input.account.id,
    currency,
    today,
    txns,
    ledger: ledgerOf(sorted),
    firstDate,
    lastTxnDate,
    dataThrough,
    asOf: dataThrough ?? today,
    sameAmount(a, b, percent = SAME_AMOUNT_PERCENT) {
      const diff = Math.abs(a - b)
      return diff < floor || diff * 100 <= percent * Math.max(Math.abs(a), Math.abs(b))
    },
    kindOf(t) {
      let kind = kinds.get(t.description)
      if (kind === undefined) {
        kind = normaliseDescription(t.description).kind
        kinds.set(t.description, kind)
      }
      return refineKind(kind, t.amountMinor)
    },
    major: (units) => majorUnits(currency, units),
  }
}

/** Whether a category is spending: income is not, nor transfers between one's own accounts. */
export function isSpend(category: Category): boolean {
  return category !== 'income' && !NON_SPEND_CATEGORIES.includes(category)
}

/** The first day of a window of `days` days ending on `to`. */
export const windowStart = (to: string, days: number): string => addDays(to, -(days - 1))
