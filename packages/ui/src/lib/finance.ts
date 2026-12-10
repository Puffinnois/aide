import type { Alert, Category, ForecastPoint, Recurring, Txn } from './types'
import { addDays, addMonths, diffDays, iso, parse, startOfToday } from './dates'

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Monthly payments (and income): 3+ charges from one merchant, ~a month apart. */
export function detectRecurring(txns: Txn[]): Recurring[] {
  const today = startOfToday()
  const byMerchant = new Map<string, Txn[]>()
  for (const t of txns) {
    const list = byMerchant.get(t.merchant)
    if (list) list.push(t)
    else byMerchant.set(t.merchant, [t])
  }
  const out: Recurring[] = []
  for (const [merchant, list] of byMerchant) {
    if (list.length < 3) continue
    const gaps = list.slice(1).map((t, i) => diffDays(parse(t.date), parse(list[i].date)))
    if (gaps.some((g) => g < 24 || g > 37)) continue
    const last = list[list.length - 1]
    const usual = median(list.slice(0, -1).map((t) => t.amount))
    const changed = Math.abs(last.amount - usual) > Math.abs(usual) * 0.05
    const next = addMonths(parse(last.date), 1)
    out.push({
      merchant,
      category: last.category,
      amount: last.amount,
      previousAmount: changed ? usual : undefined,
      lastDate: last.date,
      nextDate: iso(next),
      count: list.length,
      overdueDays: Math.max(0, diffDays(today, next)),
    })
  }
  return out.sort((a, b) => (a.nextDate < b.nextDate ? -1 : 1))
}

function isRecurring(t: Txn, recurring: Recurring[]) {
  return recurring.some((r) => r.merchant === t.merchant)
}

/** Average day-to-day (non-recurring) spend over the last 90 days. */
export function dailyVariableSpend(txns: Txn[], recurring: Recurring[]): number {
  const from = iso(addDays(startOfToday(), -90))
  const total = txns
    .filter((t) => t.date >= from && t.amount < 0 && !isRecurring(t, recurring))
    .reduce((s, t) => s + t.amount, 0)
  return -total / 90
}

export function buildForecast(
  txns: Txn[],
  recurring: Recurring[],
  balance: number,
  pastDays = 30,
  futureDays = 30,
): ForecastPoint[] {
  const today = startOfToday()
  const points: ForecastPoint[] = []

  // Walk backwards from today's balance to rebuild history.
  let b = balance
  const past: ForecastPoint[] = []
  for (let d = 0; d <= pastDays; d++) {
    const date = iso(addDays(today, -d))
    const dayTxns = txns.filter((t) => t.date === date)
    past.push({ date, balance: b, projected: false, events: dayTxns.map((t) => ({ label: t.merchant, amount: t.amount })) })
    b -= dayTxns.reduce((s, t) => s + t.amount, 0)
  }
  points.push(...past.reverse())

  const daily = dailyVariableSpend(txns, recurring)
  const end = addDays(today, futureDays)
  const scheduled = new Map<string, { label: string; amount: number }[]>()
  for (const r of recurring) {
    if (r.overdueDays > 0) continue // shown as a missed-payment alert instead
    let next = parse(r.nextDate)
    while (next <= end) {
      if (next > today) {
        const key = iso(next)
        scheduled.set(key, [...(scheduled.get(key) ?? []), { label: r.merchant, amount: r.amount }])
      }
      next = addMonths(next, 1)
    }
  }

  b = balance
  for (let d = 1; d <= futureDays; d++) {
    const date = iso(addDays(today, d))
    const events = scheduled.get(date) ?? []
    b += events.reduce((s, e) => s + e.amount, 0) - daily
    points.push({ date, balance: b, projected: true, events })
  }
  return points
}

export function buildAlerts(txns: Txn[], recurring: Recurring[], forecast: ForecastPoint[], buffer: number): Alert[] {
  const alerts: Alert[] = []
  const today = startOfToday()

  const future = forecast.filter((p) => p.projected)
  const low = future.reduce((m, p) => (p.balance < m.balance ? p : m), future[0])
  if (low && low.balance < buffer) {
    const days = diffDays(parse(low.date), today)
    const cause = forecast
      .filter((p) => p.projected && p.date <= low.date)
      .flatMap((p) => p.events)
      .filter((e) => e.amount < 0)
      .sort((a, b) => a.amount - b.amount)[0]
    alerts.push({
      id: `low-${low.date}`,
      kind: 'low-balance',
      severity: low.balance < 0 ? 'critical' : 'warning',
      days,
      balance: low.balance,
      buffer,
      cause: cause && { label: cause.label, amount: -cause.amount },
      suggestDueInDays: Math.max(0, days - 1),
    })
  }

  for (const r of recurring) {
    if (r.overdueDays > 2 && r.amount < 0) {
      alerts.push({
        id: `missed-${r.merchant}-${r.nextDate}`,
        kind: 'missed',
        severity: 'warning',
        merchant: r.merchant,
        amount: -r.amount,
        months: r.count,
        overdueDays: r.overdueDays,
        suggestDueInDays: 1,
      })
    }
    if (r.previousAmount !== undefined && r.amount < 0) {
      alerts.push({
        id: `price-${r.merchant}-${r.lastDate}`,
        kind: 'price-change',
        severity: 'info',
        merchant: r.merchant,
        amount: -r.amount,
        previous: -r.previousAmount,
      })
    }
  }

  const since = iso(addDays(today, -14))
  const recent = txns.filter((t) => t.date >= since && t.amount < 0)
  const seenDup = new Set<string>()
  for (const t of recent) {
    const firstSeen = !txns.some((o) => o.merchant === t.merchant && o.date < t.date)
    const alone = txns.filter((o) => o.merchant === t.merchant).length === 1
    if (firstSeen && alone && t.amount <= -150) {
      alerts.push({
        id: `sus-${t.id}`,
        kind: 'suspicious',
        severity: 'critical',
        merchant: t.merchant,
        amount: -t.amount,
        txnIds: [t.id],
        suggestDueInDays: 0,
      })
    }
    const key = `${t.merchant}|${t.amount}|${t.date}`
    const dupes = recent.filter((o) => `${o.merchant}|${o.amount}|${o.date}` === key)
    if (dupes.length > 1 && !seenDup.has(key)) {
      seenDup.add(key)
      alerts.push({
        id: `dup-${key}`,
        kind: 'duplicate',
        severity: 'warning',
        merchant: t.merchant,
        amount: -t.amount,
        count: dupes.length,
        txnIds: dupes.map((d) => d.id),
        suggestDueInDays: 2,
      })
    }
  }

  const order = { critical: 0, warning: 1, info: 2 }
  return alerts.sort((a, b) => order[a.severity] - order[b.severity])
}

export interface BudgetLine {
  category: Category
  monthly: number
  fixed: number // part of `monthly` that is a committed recurring payment
}

/** Estimated monthly spend: recurring payments + 90-day average of everything else. */
export function monthlyBudget(txns: Txn[], recurring: Recurring[]): { lines: BudgetLine[]; income: number } {
  const lines = new Map<Category, BudgetLine>()
  const line = (c: Category) => {
    let l = lines.get(c)
    if (!l) lines.set(c, (l = { category: c, monthly: 0, fixed: 0 }))
    return l
  }
  let income = 0
  for (const r of recurring) {
    if (r.amount > 0) income += r.amount
    else {
      const l = line(r.category)
      l.monthly += -r.amount
      l.fixed += -r.amount
    }
  }
  const from = iso(addDays(startOfToday(), -90))
  for (const t of txns) {
    if (t.date < from || t.amount >= 0 || isRecurring(t, recurring)) continue
    line(t.category).monthly += -t.amount / 3
  }
  return { lines: [...lines.values()].sort((a, b) => b.monthly - a.monthly), income }
}
