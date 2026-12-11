// Balances (spec §7.5): the balance at any date from the nearest anchor and the transactions
// between, and gaps where two anchors disagree with the transactions between them. Pure functions
// over anchors and a ledger of transactions, plus a thin store-backed service.
//
// Conventions:
// - An anchor is the balance at the end of its day. A statement balance is stored as the file
//   gives it; see the import service.
// - Several anchors on one day: a typed-in (manual) figure wins, then the most recently recorded.
//   The user's own figure is how a wrong statement balance is corrected.
// - No anchor, no balance: balanceAt returns undefined rather than a sum of transactions from
//   zero, which would look like a balance and be wrong by the whole opening balance.
// - The day an anchor is dated may not have been finished: an OFX balance is often dated with the
//   export time, and a later file can add transactions on that same day. Gap detection tolerates
//   it (see findBalanceGaps); balanceAt reads such an anchor as the end of its day until a later
//   anchor exists.
// - Credit cards: banks disagree on the sign of a card balance (what is owed is negative here,
//   like money out). Stage 1 stores what the file says. detectStatementSign finds a file whose
//   statement balances run the other way, from two of them and the transactions between, and the
//   service then reads that account's statement anchors negated. Until two exist, a typed-in
//   balance corrects it.
import { addDays, diffDays, type BalanceAnchor, type BalanceSource } from '@aide/shared'
import type { AccountStore } from './stores/accounts.js'
import type { BalanceAnchorStore } from './stores/balance-anchors.js'
import type { TransactionStore } from './stores/transactions.js'

export interface AnchorInput {
  id?: string
  date: string
  amountMinor: number
  source: BalanceSource
  /** Breaks a tie between anchors of one day and source: the latest recorded wins. */
  createdAt?: string
}

export interface FlowInput {
  date: string
  amountMinor: number
}

/** The transactions of one account, as the balance functions read them. */
export interface Ledger {
  /** Sum of the amounts booked after `after` and up to and including `upTo`. */
  sumBetween(after: string, upTo: string): number
  /** The amounts booked on one day. */
  amountsOn(date: string): number[]
}

export interface BalanceOptions {
  /** -1 reads statement anchors negated (a card account whose bank writes what is owed as positive). */
  statementSign?: 1 | -1
}

export interface Balance {
  date: string
  amountMinor: number
  /** The anchor it was computed from, with the sign applied. */
  anchor: { id?: string; date: string; amountMinor: number; source: BalanceSource }
}

export interface BalanceGap {
  fromDate: string
  toDate: string
  fromAnchorId?: string
  toAnchorId?: string
  /** First anchor plus the transactions after it up to the second anchor's day. */
  expectedMinor: number
  /** The second anchor. */
  actualMinor: number
  /** actualMinor - expectedMinor, as the balance-gap alert carries it. */
  differenceMinor: number
  /** Estimated length of the missing period, in days, when there is a basis for one. */
  missingDays?: number
  /** A stretch with no transactions at all that likely is the missing period. */
  missingFrom?: string
  missingTo?: string
}

/** A ledger over an array of transactions, in any order. */
export function ledgerOf(transactions: readonly FlowInput[]): Ledger {
  const byDate = new Map<string, number[]>()
  for (const t of transactions) {
    const list = byDate.get(t.date)
    if (list === undefined) byDate.set(t.date, [t.amountMinor])
    else list.push(t.amountMinor)
  }
  const dates = [...byDate.keys()].sort()
  const cumulative: number[] = []
  let running = 0
  for (const d of dates) {
    for (const a of byDate.get(d) as number[]) running += a
    cumulative.push(running)
  }
  // The running total at the end of `date`: everything booked on or before it.
  const upTo = (date: string): number => {
    let lo = 0
    let hi = dates.length - 1
    let found = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if ((dates[mid] as string) <= date) {
        found = mid
        lo = mid + 1
      } else hi = mid - 1
    }
    return found < 0 ? 0 : (cumulative[found] as number)
  }
  return {
    sumBetween: (after, until) => (until <= after ? 0 : upTo(until) - upTo(after)),
    amountsOn: (date) => [...(byDate.get(date) ?? [])],
  }
}

const SOURCE_RANK: Readonly<Record<BalanceSource, number>> = { manual: 3, statement: 2, connector: 1, email: 0 }

/** One anchor per day, oldest first: manual over the rest, then the latest recorded. Sign applied. */
export function dailyAnchors(anchors: readonly AnchorInput[], options: BalanceOptions = {}): AnchorInput[] {
  const sign = options.statementSign ?? 1
  const best = new Map<string, { anchor: AnchorInput; order: number }>()
  anchors.forEach((a, order) => {
    const current = best.get(a.date)
    const better =
      current === undefined ||
      SOURCE_RANK[a.source] > SOURCE_RANK[current.anchor.source] ||
      (SOURCE_RANK[a.source] === SOURCE_RANK[current.anchor.source] &&
        ((a.createdAt ?? '') > (current.anchor.createdAt ?? '') || ((a.createdAt ?? '') === (current.anchor.createdAt ?? '') && order > current.order)))
    if (better) best.set(a.date, { anchor: a, order })
  })
  return [...best.values()]
    .map(({ anchor }) => (sign === -1 && anchor.source === 'statement' ? { ...anchor, amountMinor: -anchor.amountMinor } : anchor))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

function describe(a: AnchorInput): Balance['anchor'] {
  const out: Balance['anchor'] = { date: a.date, amountMinor: a.amountMinor, source: a.source }
  if (a.id !== undefined) out.id = a.id
  return out
}

/**
 * The balance at the end of `date`, from the nearest anchor: one on that day as it is; else the
 * closer of the last one before (plus the transactions after it) and the first one after (minus
 * the transactions from the day after `date` to its day). Equally close: the one before.
 * Undefined when the account has no anchor.
 */
export function balanceAt(anchors: readonly AnchorInput[], ledger: Ledger, date: string, options: BalanceOptions = {}): Balance | undefined {
  const days = dailyAnchors(anchors, options)
  if (days.length === 0) return undefined
  let before: AnchorInput | undefined
  let after: AnchorInput | undefined
  for (const a of days) {
    if (a.date === date) return { date, amountMinor: a.amountMinor, anchor: describe(a) }
    if (a.date < date) before = a
    else if (after === undefined) after = a
  }
  const useBefore = before !== undefined && (after === undefined || diffDays(date, before.date) <= diffDays(after.date, date))
  if (useBefore) {
    const a = before as AnchorInput
    return { date, amountMinor: a.amountMinor + ledger.sumBetween(a.date, date), anchor: describe(a) }
  }
  const a = after as AnchorInput
  return { date, amountMinor: a.amountMinor - ledger.sumBetween(date, a.date), anchor: describe(a) }
}

/** The balance at the end of `today`. */
export function currentBalance(anchors: readonly AnchorInput[], ledger: Ledger, today: string, options: BalanceOptions = {}): Balance | undefined {
  return balanceAt(anchors, ledger, today, options)
}

/** Past this many transactions in a day, only "all or none of the day" is tried for it. */
const SUBSET_LIMIT = 12

/** Every total a subset of these amounts can make, including the empty one. */
function subsetSums(amounts: readonly number[]): Set<number> {
  if (amounts.length > SUBSET_LIMIT) return new Set([0, amounts.reduce((s, a) => s + a, 0)])
  let sums = new Set<number>([0])
  for (const a of amounts) {
    const next = new Set(sums)
    for (const s of sums) next.add(s + a)
    sums = next
  }
  return sums
}

/**
 * Whether the difference between two consecutive anchors is explained by the transactions of
 * their own days. By the end-of-day convention the second anchor holds all of its day and the
 * first none of what follows it. Either day may have been unfinished when the balance was taken:
 * then only some of the first day's transactions came after the first anchor, and only some of
 * the second day's before the second. Any such split is accepted.
 */
function reconciles(residual: number, firstDay: readonly number[], secondDay: readonly number[]): boolean {
  if (residual === secondDay.reduce((s, a) => s + a, 0)) return true
  const second = subsetSums(secondDay)
  for (const s of subsetSums(firstDay)) if (second.has(residual - s)) return true
  return false
}

/** Median of the day counts between consecutive transaction dates; 1 with too few dates. */
function usualSpacing(dates: readonly string[]): number {
  const gaps: number[] = []
  for (let i = 1; i < dates.length; i++) gaps.push(diffDays(dates[i] as string, dates[i - 1] as string))
  if (gaps.length === 0) return 1
  gaps.sort((a, b) => a - b)
  return Math.max(1, gaps[Math.floor(gaps.length / 2)] as number)
}

/** Days looked back to measure the account's usual daily flow. */
const FLOW_WINDOW_DAYS = 90

/**
 * How long the missing period probably is. First choice: the longest stretch between the two
 * anchors with no transaction at all, when it is clearly longer than the account's usual spacing
 * (at least 4 days and 3 times the median spacing): an export that skipped a few days leaves
 * exactly such a hole. Otherwise: the difference divided by the account's average daily flow in
 * its direction over the 90 days before the second anchor (money out when the balance is lower
 * than the transactions say, money in when higher), at least 1 day and at most the days between
 * the anchors. Undefined when the account has no flow in that direction.
 */
function estimateMissing(from: string, to: string, difference: number, dates: readonly string[], flows: readonly FlowInput[]): Pick<BalanceGap, 'missingDays' | 'missingFrom' | 'missingTo'> {
  const spacing = usualSpacing(dates)
  const inside = dates.filter((d) => d > from && d <= to)
  let best: { from: string; to: string; days: number } | undefined
  let previous = from
  for (const d of [...inside, addDays(to, 1)]) {
    const days = diffDays(d, previous) - 1
    if (days > 0 && (best === undefined || days > best.days)) best = { from: addDays(previous, 1), to: addDays(d, -1), days }
    previous = d
  }
  if (best !== undefined && best.days >= Math.max(4, 3 * spacing)) return { missingDays: best.days, missingFrom: best.from, missingTo: best.to }

  const start = addDays(to, -FLOW_WINDOW_DAYS)
  let total = 0
  let first: string | undefined
  for (const f of flows) {
    if (f.date <= start || f.date > to) continue
    if (difference < 0 ? f.amountMinor < 0 : f.amountMinor > 0) total += Math.abs(f.amountMinor)
    if (first === undefined || f.date < first) first = f.date
  }
  if (total === 0 || first === undefined) return {}
  const span = Math.max(1, diffDays(to, first) + 1)
  // Integer arithmetic: days = |difference| / (total / span), rounded half up.
  const days = Math.floor((2 * Math.abs(difference) * span + total) / (2 * total))
  return { missingDays: Math.min(Math.max(1, days), Math.max(1, diffDays(to, from))) }
}

/**
 * The figures an anchor day can be read as: a typed-in one alone when there is one, otherwise
 * every distinct figure recorded for the day (two exports of one day, taken at different times,
 * can both be right). Sign applied.
 */
function dayFigures(anchors: readonly AnchorInput[], options: BalanceOptions): Map<string, number[]> {
  const sign = options.statementSign ?? 1
  const manualDays = new Set(anchors.filter((a) => a.source === 'manual').map((a) => a.date))
  const out = new Map<string, number[]>()
  for (const a of anchors) {
    if (manualDays.has(a.date) && a.source !== 'manual') continue
    const value = sign === -1 && a.source === 'statement' ? -a.amountMinor : a.amountMinor
    const list = out.get(a.date)
    if (list === undefined) out.set(a.date, [value])
    else if (!list.includes(value)) list.push(value)
  }
  return out
}

/**
 * Pairs of consecutive anchor days that the transactions between them do not explain, oldest
 * first. When a day has several figures, any of them that reconciles is enough, so the result does
 * not depend on the order files were imported in; a reported gap carries the day's chosen anchor
 * (dailyAnchors). Anchors of the same day are not compared with each other: a disagreement within
 * a day says nothing about missing days.
 */
export function findBalanceGaps(anchors: readonly AnchorInput[], transactions: readonly FlowInput[], options: BalanceOptions = {}): BalanceGap[] {
  const days = dailyAnchors(anchors, options)
  if (days.length < 2) return []
  const figures = dayFigures(anchors, options)
  const ledger = ledgerOf(transactions)
  const dates = [...new Set(transactions.map((t) => t.date))].sort()
  const gaps: BalanceGap[] = []
  for (let i = 1; i < days.length; i++) {
    const a = days[i - 1] as AnchorInput
    const b = days[i] as AnchorInput
    const between = ledger.sumBetween(a.date, addDays(b.date, -1))
    const firstDay = ledger.amountsOn(a.date)
    const secondDay = ledger.amountsOn(b.date)
    const firsts = figures.get(a.date) ?? [a.amountMinor]
    const seconds = figures.get(b.date) ?? [b.amountMinor]
    if (firsts.some((x) => seconds.some((y) => reconciles(y - x - between, firstDay, secondDay)))) continue
    const expected = a.amountMinor + between + secondDay.reduce((s, x) => s + x, 0)
    const gap: BalanceGap = {
      fromDate: a.date,
      toDate: b.date,
      expectedMinor: expected,
      actualMinor: b.amountMinor,
      differenceMinor: b.amountMinor - expected,
      ...estimateMissing(a.date, b.date, b.amountMinor - expected, dates, transactions),
    }
    if (a.id !== undefined) gap.fromAnchorId = a.id
    if (b.id !== undefined) gap.toAnchorId = b.id
    gaps.push(gap)
  }
  return gaps
}

/**
 * Which way an account's statement balances run, from consecutive statement anchors with
 * transactions between them: 1 when they agree with the transactions as given, -1 when they only
 * agree negated (a card statement writing what is owed as positive), undefined when no pair says.
 */
export function detectStatementSign(anchors: readonly AnchorInput[], ledger: Ledger): 1 | -1 | undefined {
  const statements = dailyAnchors(anchors.filter((a) => a.source === 'statement'))
  let asGiven = 0
  let negated = 0
  for (let i = 1; i < statements.length; i++) {
    const a = statements[i - 1] as AnchorInput
    const b = statements[i] as AnchorInput
    const flow = ledger.sumBetween(a.date, b.date)
    if (flow === 0) continue
    if (b.amountMinor - a.amountMinor === flow) asGiven++
    else if (a.amountMinor - b.amountMinor === flow) negated++
  }
  if (asGiven > 0) return 1
  return negated > 0 ? -1 : undefined
}

/** The store-backed side: the same functions over one account's stored anchors and transactions. */
export class BalanceService {
  constructor(
    private readonly stores: { accounts: AccountStore; anchors: BalanceAnchorStore; transactions: TransactionStore },
  ) {}

  /** The account's transactions, summed in SQLite rather than loaded. */
  ledger(accountId: string): Ledger {
    const { transactions } = this.stores
    return {
      sumBetween: (after, upTo) => (upTo <= after ? 0 : transactions.sumBetween(accountId, after, upTo)),
      amountsOn: (date) => transactions.forAccount(accountId, { from: date, to: date }).map((t) => t.amountMinor),
    }
  }

  /** -1 only for a credit-card account whose statement balances run the other way. */
  statementSign(accountId: string): 1 | -1 {
    const account = this.stores.accounts.get(accountId)
    if (account?.type !== 'credit-card') return 1
    return detectStatementSign(this.stores.anchors.forAccount(accountId), this.ledger(accountId)) ?? 1
  }

  balanceAt(accountId: string, date: string): Balance | undefined {
    return balanceAt(this.stores.anchors.forAccount(accountId), this.ledger(accountId), date, { statementSign: this.statementSign(accountId) })
  }

  currentBalance(accountId: string, today: string): Balance | undefined {
    return this.balanceAt(accountId, today)
  }

  /** The account's gaps with its currency: what a balance-gap alert carries. */
  gaps(accountId: string): (BalanceGap & { currency: string })[] {
    const account = this.stores.accounts.get(accountId)
    if (account === undefined) return []
    const flows = this.stores.transactions.forAccount(accountId)
    return findBalanceGaps(this.stores.anchors.forAccount(accountId), flows, { statementSign: this.statementSign(accountId) }).map((g) => ({
      ...g,
      currency: account.currency,
    }))
  }

  /** A typed-in balance at the end of `date`; replaces an earlier typed-in figure for that day. Undefined for an unknown account. */
  setManualBalance(accountId: string, date: string, amountMinor: number, now: string): BalanceAnchor | undefined {
    if (this.stores.accounts.get(accountId) === undefined) return undefined
    return this.stores.anchors.setManual(accountId, date, amountMinor, now)
  }
}
