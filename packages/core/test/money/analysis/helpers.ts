import { addDays, AlertSchema, type Category } from '@aide/shared'
import type { AnchorInput } from '../../../src/money/balances.js'
import { analyseAccount, bindAlerts } from '../../../src/money/analysis/index.js'
import type { AlertDraft, AnalysisInput, AnalysisMerchant, AnalysisResult, AnalysisTransaction, ExistingSeries } from '../../../src/money/analysis/index.js'

export const ACCOUNT_ID = '00000000-0000-4000-8000-00000000a000'

/** Deterministic UUIDs, so two builds of the same scenario are identical. */
export function fakeId(prefix: string, n: number): string {
  return `00000000-0000-4000-8${prefix.padStart(3, '0').slice(-3)}-${n.toString(16).padStart(12, '0')}`
}

/** Builds an account's transactions with merchants created on first use. */
export class Book {
  readonly transactions: AnalysisTransaction[] = []
  readonly anchors: AnchorInput[] = []
  private readonly merchantsByName = new Map<string, AnalysisMerchant>()

  /** A named merchant, or a generic one when `key` is one of GENERIC_MERCHANTS' keys. */
  merchant(name: string, key = name.toLowerCase()): AnalysisMerchant {
    let m = this.merchantsByName.get(name)
    if (m === undefined) {
      m = { id: fakeId('100', this.merchantsByName.size + 1), key, name }
      this.merchantsByName.set(name, m)
    }
    return m
  }

  add(date: string, amountMinor: number, merchant: string, category: Category = 'other', options: { key?: string; description?: string } = {}): AnalysisTransaction {
    const m = this.merchant(merchant, options.key)
    const t: AnalysisTransaction = {
      id: fakeId('200', this.transactions.length + 1),
      date,
      amountMinor,
      description: options.description ?? merchant,
      merchantId: m.id,
      category,
    }
    this.transactions.push(t)
    return t
  }

  /** The same payment on each of `dates`. */
  series(dates: readonly string[], amountMinor: number | readonly number[], merchant: string, category: Category = 'other'): void {
    dates.forEach((d, i) => this.add(d, typeof amountMinor === 'number' ? amountMinor : (amountMinor[i] as number), merchant, category))
  }

  anchor(date: string, amountMinor: number): void {
    this.anchors.push({ date, amountMinor, source: 'manual' })
  }

  get merchants(): AnalysisMerchant[] {
    return [...this.merchantsByName.values()]
  }

  input(today: string, overrides: Partial<AnalysisInput> = {}): AnalysisInput {
    return {
      account: { id: ACCOUNT_ID, currency: 'EUR', type: 'checking' },
      transactions: this.transactions,
      anchors: this.anchors,
      merchants: this.merchants,
      settings: { safetyBufferMinor: 0 },
      today,
      ...overrides,
    }
  }

  analyse(today: string, overrides: Partial<AnalysisInput> = {}): AnalysisResult {
    return analyseAccount(this.input(today, overrides))
  }
}

/** `count` dates `step` days apart, ending on `last`. */
export function everyDays(last: string, step: number, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addDays(last, -step * (count - 1 - i)))
}

export const byKind = <K extends AlertDraft['kind']>(alerts: readonly AlertDraft[], kind: K): Extract<AlertDraft, { kind: K }>[] =>
  alerts.filter((a): a is Extract<AlertDraft, { kind: K }> => a.kind === kind)

/** Binds drafts with made-up stored ids and checks every alert against the API schema. */
export function validateAlerts(result: AnalysisResult): void {
  const ids = new Map(result.recurring.map((s, i) => [s.key, s.id ?? fakeId('300', i + 1)]))
  const now = '2026-12-10T08:00:00.000Z'
  for (const a of bindAlerts(result.alerts, ids)) {
    AlertSchema.parse({ ...a, id: fakeId('400', 1), status: 'open', createdAt: now, updatedAt: now, dismissedAt: null, resolvedAt: null })
  }
}

/** A stored row for a detected series, as task 7 would pass it back on the next run. */
export function stored(result: AnalysisResult, key: string, patch: Partial<ExistingSeries> = {}): ExistingSeries {
  const s = result.recurring.find((r) => r.key === key)
  if (s === undefined) throw new Error(`no series ${key}`)
  return {
    id: s.id ?? fakeId('300', 99),
    key: s.key,
    merchantId: s.merchantId,
    state: s.state,
    cadence: s.cadence,
    usualAmountMinor: s.usualAmountMinor,
    lastAmountMinor: s.lastAmountMinor,
    lastDate: s.lastDate,
    ...patch,
  }
}
