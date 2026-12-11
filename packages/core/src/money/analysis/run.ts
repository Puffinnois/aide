// The analysis runner (spec §7.7): run after each import and on demand. For one account it loads
// the data, runs analyseAccount, stores the recurring series and reconciles the alerts with what
// is stored (alerts/lifecycle.ts), all in one database transaction: a failure leaves nothing half
// written. It reads no clock: `today` and `now` are the caller's.
//
// Cost: each table is read once per account (transactions unvalidated, through an index), and
// nothing is written unless something changed, so a run with no new data writes nothing at all.
// A run that stores a series for the first time, or that carries an `ignored` choice over to a
// merged series, analyses the account a second time, so the forecast and the alerts name the
// stored rows by id and treat the merged series as ignored: in practice, on the first import of
// an account and after a merchant merge.
//
// Recurring series:
// - Each series the analysis returns is written (created, or updated when a figure changed); a
//   series the user ignored stays ignored.
// - A stored series the analysis no longer returns is marked ended, never deleted, unless the
//   user ignored it, which stays as it is.
// - Except when another series has absorbed it: its last payment is now a payment of a series
//   the analysis returned, at the same merchant and in the same direction. That is what a
//   merchant merge does (the two merchants' series are one series now), and also a history that
//   now reads as one series where it read as two. The two rows are one real series, so they
//   become one row: the alerts naming the absorbed row are pointed at the one that carries on,
//   the absorbed row is deleted, and if the user had ignored it the series that carries on is
//   ignored. An ignore is an explicit statement about those payments; a merge only says two
//   names are one payee, so it does not withdraw it.
//
// Safety buffer: the setting is an amount in the display currency. An account in the display
// currency gets the buffer as it is; an account in another currency gets a buffer of zero, so it
// is warned only of a projected balance below zero. Reading the figure in the account's currency
// would be wrong by the exchange rate (250 euros read as 250 yen). Converting it with the stored
// rates (stage 2) is not done either: an alert would then open or resolve with each day's rate,
// and differ between a machine that fetched rates and one that could not.
import type { Account, Alert, Forecast, ImportResult, MonthlyEstimate, Recurring, Settings } from '@aide/shared'
import type { Db } from '../../db/open.js'
import { planAlerts } from '../alerts/lifecycle.js'
import { detectStatementSign, ledgerOf, type BalanceOptions } from '../balances.js'
import { createMoneyStores, type AnalysisRow, type MoneyStores } from '../stores/index.js'
import { analyseAccount, bindAlerts } from './analyse.js'
import type { AnalysisInput, AnalysisNote, AnalysisResult, DetectedSeries } from './types.js'

export interface RunOptions {
  /** The calendar date the analysis is run for, in the user's time zone. */
  today: string
  /** UTC ISO timestamp written on every row this run changes. */
  now: string
  settings: Pick<Settings, 'safetyBufferMinor' | 'displayCurrency'>
  forecastPastDays?: number
  forecastFutureDays?: number
}

export interface RunDeps {
  /** For tests that inject a failing store. Must be over the same database. */
  stores?: MoneyStores
}

/** Ids of the rows a run changed, so the API sends events only when something did. */
export interface RunChanges {
  alerts: {
    opened: string[]
    /** Open alerts whose figures changed. */
    refreshed: string[]
    /** Dismissed alerts whose condition became more severe: open again. */
    reopened: string[]
    resolved: string[]
  }
  recurring: {
    created: string[]
    /** A figure or the state changed (an ignore carried over from a merged series included). */
    updated: string[]
    /** Ended this run: the analysis found them ended (missed twice), or no longer found them. */
    ended: string[]
    /** Deleted: another series absorbed them (see above). Their alerts now name that series. */
    absorbed: string[]
  }
}

export interface AccountAnalysis {
  accountId: string
  today: string
  /** Null with no balance, or for a credit card: `notes` says why. */
  forecast: Forecast | null
  estimate: MonthlyEstimate
  notes: AnalysisNote[]
  /** Every stored series of the account after the run, ended and ignored ones included. */
  recurring: Recurring[]
  /** The account's open and dismissed alerts after the run. */
  alerts: Alert[]
  changes: RunChanges
  /** Whether the run wrote anything. */
  changed: boolean
}

/** The safety buffer for an account, in its own minor units (see above). */
export function bufferFor(account: Pick<Account, 'currency'>, settings: RunOptions['settings']): number {
  return account.currency === settings.displayCurrency ? settings.safetyBufferMinor : 0
}

/**
 * The accounts an import wrote to: what to run the analysis for after it. Every account the file
 * touched, including those it added nothing to (the run then changes nothing, or only what the
 * passing days changed).
 */
export function accountsToAnalyse(result: ImportResult): string[] {
  return result.status === 'imported' ? result.accounts.map((a) => a.accountId) : []
}

const direction = (amount: number): 'in' | 'out' => (amount > 0 ? 'in' : 'out')

const SERIES_FIELDS = [
  'merchantId',
  'category',
  'cadence',
  'usualAmountMinor',
  'lastAmountMinor',
  'previousAmountMinor',
  'firstDate',
  'lastDate',
  'nextExpectedDate',
  'occurrences',
  'state',
] as const satisfies readonly (keyof Recurring & keyof DetectedSeries)[]

const seriesChanged = (d: DetectedSeries, r: Recurring): boolean => SERIES_FIELDS.some((f) => d[f] !== r[f])

interface Loaded {
  account: Account
  transactions: AnalysisRow[]
  input: Omit<AnalysisInput, 'existingRecurring'>
}

class Run {
  readonly created = new Set<string>()
  readonly updated = new Set<string>()
  readonly ended = new Set<string>()
  readonly absorbed = new Set<string>()
  private byId: Map<string, AnalysisRow> | undefined

  constructor(
    private readonly stores: MoneyStores,
    private readonly loaded: Loaded,
    private readonly now: string,
  ) {}

  analyse(stored: readonly Recurring[]): AnalysisResult {
    return analyseAccount({ ...this.loaded.input, existingRecurring: stored })
  }

  /**
   * Writes the series a pass found and settles the stored ones it did not. Returns the stored
   * id of each series key, and whether the analysis must run again (see the file comment).
   */
  series(result: AnalysisResult, stored: readonly Recurring[]): { ids: Map<string, string>; again: boolean } {
    const { recurring } = this.stores
    const storedByKey = new Map(stored.map((r) => [r.key, r]))
    const ids = new Map<string, string>()
    let again = false
    for (const d of result.recurring) {
      const before = storedByKey.get(d.key)
      if (before === undefined) {
        const row = recurring.upsert(d, this.now)
        this.created.add(row.id)
        ids.set(d.key, row.id)
        again = true
      } else {
        if (seriesChanged(d, before)) {
          recurring.upsert(d, this.now)
          if (d.state === 'ended' && before.state !== 'ended') this.ended.add(before.id)
          else this.updated.add(before.id)
        }
        ids.set(d.key, before.id)
      }
    }
    const returned = new Set(result.recurring.map((d) => d.key))
    const nowIgnored = new Set<string>()
    for (const s of stored) {
      if (returned.has(s.key)) continue
      const into = this.absorber(s, result.recurring)
      if (into !== undefined) {
        const id = into.id as string
        if (s.state === 'ignored' && into.state !== 'ignored' && !nowIgnored.has(id)) {
          recurring.setState(id, 'ignored', this.now)
          nowIgnored.add(id)
          this.updated.add(id)
          again = true
        }
        this.stores.alerts.repointRecurring(s.accountId, s.id, id)
        recurring.delete(s.id)
        this.absorbed.add(s.id)
      } else if (s.state !== 'ignored' && s.state !== 'ended') {
        recurring.setState(s.id, 'ended', this.now)
        this.ended.add(s.id)
      }
    }
    return { ids, again }
  }

  /** The returned series that holds `s`'s last payment, at its merchant and in its direction. */
  private absorber(s: Recurring, detected: readonly DetectedSeries[]): DetectedSeries | undefined {
    // A generic merchant's series is defined by its amount (g:<merchant>:<amount>): never absorbed.
    if (s.key.startsWith('g:')) return undefined
    const candidates = detected.filter(
      (d) => d.id !== null && !d.key.startsWith('g:') && d.merchantId === s.merchantId && direction(d.usualAmountMinor) === direction(s.usualAmountMinor),
    )
    if (candidates.length === 0) return undefined
    this.byId ??= new Map(this.loaded.transactions.map((t) => [t.id, t]))
    const byId = this.byId
    return candidates.find((d) =>
      d.transactionIds.some((id) => {
        const t = byId.get(id)
        return t !== undefined && t.date === s.lastDate && t.amountMinor === s.lastAmountMinor
      }),
    )
  }
}

function* merchantIds(transactions: readonly AnalysisRow[]): Generator<string> {
  for (const t of transactions) if (t.merchantId !== null) yield t.merchantId
}

function load(stores: MoneyStores, accountId: string, options: RunOptions): Loaded | undefined {
  const account = stores.accounts.get(accountId)
  if (account === undefined) return undefined
  const transactions = stores.transactions.forAnalysis(accountId)
  const anchors = stores.anchors.forAccount(accountId)
  // Only a card's statement balances can run the other way (balances.ts).
  const balanceOptions: BalanceOptions =
    account.type === 'credit-card' ? { statementSign: detectStatementSign(anchors, ledgerOf(transactions)) ?? 1 } : {}
  const settings: AnalysisInput['settings'] = { safetyBufferMinor: bufferFor(account, options.settings) }
  if (options.forecastPastDays !== undefined) settings.forecastPastDays = options.forecastPastDays
  if (options.forecastFutureDays !== undefined) settings.forecastFutureDays = options.forecastFutureDays
  return {
    account,
    transactions,
    input: {
      account,
      transactions,
      anchors,
      balanceOptions,
      merchants: stores.merchants.summaries(merchantIds(transactions)),
      settings,
      today: options.today,
    },
  }
}

/**
 * Analyses one account and stores the outcome. Undefined for an unknown account. Throws only on
 * a database failure or a bug, after rolling back everything the run wrote.
 */
export function runAnalysis(db: Db, accountId: string, options: RunOptions, deps: RunDeps = {}): AccountAnalysis | undefined {
  const stores = deps.stores ?? createMoneyStores(db)
  return db.transaction((): AccountAnalysis | undefined => {
    const loaded = load(stores, accountId, options)
    if (loaded === undefined) return undefined
    const run = new Run(stores, loaded, options.now)

    let stored = stores.recurring.list({ accountId })
    let result = run.analyse(stored)
    let { ids, again } = run.series(result, stored)
    if (again) {
      stored = stores.recurring.list({ accountId })
      result = run.analyse(stored)
      ids = run.series(result, stored).ids
    }

    const live = (): Alert[] => stores.alerts.list({ accountId, statuses: ['open', 'dismissed'] })
    const before = live()
    const alerts = { opened: [] as string[], refreshed: [] as string[], reopened: [] as string[], resolved: [] as string[] }
    // A series absorbed this run may have had its alerts pointed elsewhere: compare with those.
    const current = run.absorbed.size > 0 ? live() : before
    for (const action of planAlerts(bindAlerts(result.alerts, ids), current)) {
      if (action.type === 'open') alerts.opened.push(stores.alerts.open(action.alert, options.now).id)
      else if (action.type === 'refresh') {
        stores.alerts.refresh(action.id, action.alert, options.now)
        alerts.refreshed.push(action.id)
      } else if (action.type === 'reopen') {
        stores.alerts.refresh(action.id, action.alert, options.now)
        stores.alerts.reopen(action.id, options.now)
        alerts.reopened.push(action.id)
      } else {
        stores.alerts.resolve(action.id, options.now)
        alerts.resolved.push(action.id)
      }
    }

    const recurring = {
      created: [...run.created],
      updated: [...run.updated].filter((id) => !run.created.has(id) && !run.absorbed.has(id) && !run.ended.has(id)),
      ended: [...run.ended].filter((id) => !run.absorbed.has(id)),
      absorbed: [...run.absorbed],
    }
    const seriesChangedAtAll = recurring.created.length + recurring.updated.length + recurring.ended.length + recurring.absorbed.length > 0
    const alertsChanged = alerts.opened.length + alerts.refreshed.length + alerts.reopened.length + alerts.resolved.length > 0
    return {
      accountId,
      today: options.today,
      forecast: result.forecast,
      estimate: result.estimate,
      notes: result.notes,
      recurring: seriesChangedAtAll ? stores.recurring.list({ accountId }) : stored,
      alerts: alertsChanged || run.absorbed.size > 0 ? live() : before,
      changes: { alerts, recurring },
      changed: seriesChangedAtAll || alertsChanged,
    }
  })()
}

/** Each account in its own transaction; unknown ids are skipped. One result per account analysed. */
export function runAnalysisForAccounts(db: Db, accountIds: readonly string[], options: RunOptions, deps: RunDeps = {}): AccountAnalysis[] {
  const out: AccountAnalysis[] = []
  for (const id of new Set(accountIds)) {
    const r = runAnalysis(db, id, options, deps)
    if (r !== undefined) out.push(r)
  }
  return out
}

/** Every account, each in its own transaction (on demand, or when the date changes). */
export function runAnalysisForAll(db: Db, options: RunOptions, deps: RunDeps = {}): AccountAnalysis[] {
  const stores = deps.stores ?? createMoneyStores(db)
  return runAnalysisForAccounts(
    db,
    stores.accounts.list().map((a) => a.id),
    options,
    { ...deps, stores },
  )
}
