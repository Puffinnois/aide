// The one place where the money pieces are put together for the API and the watched folder:
// import bytes -> importStatement -> analysis of the accounts it touched -> events; and every
// user action that changes what the analysis reads (a typed-in balance, a category, a merchant
// merge, an ignored series, the safety buffer) -> analysis of the affected accounts -> events.
//
// Events say what changed, with ids, once per action. alerts.changed and recurring.changed are
// sent only when a run changed something (AccountAnalysis.changes); the others when the action
// wrote something.
//
// The analysis result (forecast, estimate, notes) of each account is kept from its last run.
// Every action that changes an account's data runs its analysis again, and the day timer runs
// every account when the date changes, so the kept result is current; a request on a new day
// before the timer fires runs the account first. Recomputing per request would cost ~10 ms on
// real data and ~100 ms at 20,000 rows; keeping it costs one result per account in memory.
import {
  convertMinor,
  canConvert,
  ratesFor,
  type Account,
  type AccountCreate,
  type AccountPatch,
  type AccountList,
  type AccountSummary,
  type Alert,
  type BalanceAnchor,
  type Category,
  type CombinedEstimateResponse,
  type CombinedTotal,
  type ConvertedTotals,
  type ExchangeRates,
  type CoreEvent,
  type CsvPreviewRequest,
  type CsvPreviewResult,
  type ImportAnswers,
  type ImportResult,
  type ImportRun,
  type ImportSummary,
  type MerchantPatch,
  type MerchantSummary,
  type Recurring,
  type Settings,
  type Transaction,
  type TransactionPage,
  type TransactionQuery,
} from '@aide/shared'
import type { Db } from '../db/open.js'
import type { Clock } from '../clock.js'
import { AlertService } from './alerts/service.js'
import { accountsToAnalyse, runAnalysisForAccounts, type AccountAnalysis, type RunOptions } from './analysis/run.js'
import { BalanceService } from './balances.js'
import { importStatement, type ImportOptions } from './import/importer.js'
import { MerchantService } from './merchants/service.js'
import { previewCsvWith, readCsvStatement } from './profiles/match.js'
import { MoneyQueries, type AccountStats } from './queries.js'
import { createMoneyStores, type MoneyStores } from './stores/index.js'

export interface MoneyServiceDeps {
  clock: Clock
  /** The current settings: the analysis reads the safety buffer and the display currency. */
  settings: () => Pick<Settings, 'safetyBufferMinor' | 'displayCurrency'>
  emit: (event: CoreEvent) => void
  /** Called when dataMode may have changed; the caller compares and announces. */
  onAccountsChanged?: () => void
  /** The stored exchange rates, for figures in the display currency. None: nothing is converted. */
  rates?: () => ExchangeRates | null
  /** The set of currencies to convert may have changed: an account added or removed, or the display currency. */
  onCurrenciesChanged?: () => void
  log: (line: string) => void
}

export interface ImportInput {
  source: 'upload' | 'watched-folder' | 'email'
  /** A label for the history; never used as a path. */
  filename?: string
  answers?: ImportAnswers
}

/**
 * Why waiting files, in the watched folder or in an email, may now import: a profile was saved (a
 * needs-profile file may now match one), or a file was imported some other way (it may be one of them).
 */
export type ResolveReason = 'profiles' | 'imported'

export type Outcome<T> = { ok: true; value: T } | { ok: false; reason: 'not-found' | 'not-allowed' | 'invalid'; message?: string }

const fail = (reason: 'not-found' | 'not-allowed' | 'invalid', message?: string): Outcome<never> =>
  message === undefined ? { ok: false, reason } : { ok: false, reason, message }

export class MoneyService {
  readonly stores: MoneyStores
  readonly queries: MoneyQueries
  readonly balances: BalanceService
  private readonly merchants: MerchantService
  private readonly alertService: AlertService
  private readonly analyses = new Map<string, AccountAnalysis>()
  private readonly resolveListeners = new Set<(reason: ResolveReason) => void>()
  private readonly undoListeners = new Set<(importRunId: string) => void>()

  constructor(
    readonly db: Db,
    private readonly deps: MoneyServiceDeps,
  ) {
    this.stores = createMoneyStores(db)
    this.queries = new MoneyQueries(db)
    this.balances = new BalanceService(this.stores)
    this.merchants = new MerchantService(db)
    this.alertService = new AlertService(db, this.stores)
  }

  /** The watched folder and the mail listen here to retry their waiting files. Returns an unsubscribe function. */
  onResolvable(listener: (reason: ResolveReason) => void): () => void {
    this.resolveListeners.add(listener)
    return () => this.resolveListeners.delete(listener)
  }

  /** The mail listens here: the email an undone import came from offers its statement again. */
  onImportUndone(listener: (importRunId: string) => void): () => void {
    this.undoListeners.add(listener)
    return () => this.undoListeners.delete(listener)
  }

  // Import

  importFile(bytes: Uint8Array, input: ImportInput): ImportResult {
    const now = this.deps.clock.now()
    const answers = input.answers ?? {}
    const mayAddProfile = answers.profile !== undefined || answers.profileId !== undefined
    const profilesBefore = mayAddProfile ? this.userProfileIds() : undefined
    const options: ImportOptions = { source: input.source, now, ...importOptions(answers) }
    if (input.filename !== undefined) options.filename = input.filename
    const result = importStatement(this.db, bytes, options)
    // A watched file that has to wait is announced by the watcher's status (its waiting list),
    // not here: a restart lists such files again, and that is not a new import to announce.
    const waits = result.status === 'needs-profile' || result.status === 'needs-input'
    if (!(waits && input.source === 'watched-folder')) this.emit({ type: 'import.finished', import: summarise(result, input) })
    if (result.status !== 'imported') return result

    const changed = result.accounts.filter((a) => a.created || a.newCount > 0 || a.anchorsAdded > 0).map((a) => a.accountId)
    const withNew = result.accounts.filter((a) => a.newCount > 0).map((a) => a.accountId)
    const learned = result.warnings.some((w) => w.code === 'account-number-learned')
    let newProfiles: string[] = []
    if (profilesBefore !== undefined) newProfiles = [...this.userProfileIds()].filter((id) => !profilesBefore.has(id))
    if (withNew.length > 0) this.emit({ type: 'transactions.changed', accountIds: withNew })
    // A saved profile is bound to the accounts it read; a learned number changes the account too.
    const accountsChanged = changed.length > 0 || learned || newProfiles.length > 0 ? result.accounts.map((a) => a.accountId) : []
    if (accountsChanged.length > 0) this.emit({ type: 'accounts.changed', accountIds: accountsChanged })
    if (newProfiles.length > 0) this.emit({ type: 'bank-profiles.changed', profileIds: newProfiles })
    this.analyse(accountsToAnalyse(result))
    if (result.accounts.some((a) => a.created)) this.accountsAddedOrRemoved()
    if (newProfiles.length > 0) this.notifyResolvable('profiles')
    else this.notifyResolvable('imported')
    return result
  }

  /**
   * Undoes an import: deletes the transactions and balances it added, and the accounts it created
   * that hold nothing else and that the user never touched. The run stays in the history. A row a
   * later file also had goes too, since that file did not add it: importing it again brings it back.
   */
  undoImport(importRunId: string): Outcome<ImportRun> {
    const run = this.stores.importRuns.get(importRunId)
    if (run === undefined) return fail('not-found')
    if (run.status !== 'succeeded') return fail('not-allowed', 'Only an import that went through can be undone')
    if (run.undoneAt) return { ok: true, value: run }
    const { accountIds } = run
    const merchants = this.queries.merchantsOfRun(importRunId)
    const removed: string[] = []
    this.db.transaction(() => {
      this.stores.importRuns.undo(importRunId, this.deps.clock.now())
      for (const id of accountIds) {
        const account = this.stores.accounts.get(id)
        const isUntouched = account?.createdAt === run.startedAt && account.updatedAt === account.createdAt
        if (!isUntouched || this.queries.accountStatsFor(id).count > 0 || this.stores.anchors.forAccount(id).length > 0) continue
        this.stores.accounts.delete(id)
        removed.push(id)
      }
    })()
    for (const id of removed) this.analyses.delete(id)
    if (accountIds.length > 0) {
      this.emit({ type: 'accounts.changed', accountIds })
      this.emit({ type: 'transactions.changed', accountIds })
    }
    if (merchants.length > 0) this.emit({ type: 'merchants.changed', merchantIds: merchants })
    if (removed.length > 0) {
      // Their series and alerts went with them.
      this.emit({ type: 'recurring.changed', accountIds: removed })
      this.emit({ type: 'alerts.changed', accountIds: removed })
      this.accountsAddedOrRemoved()
    }
    this.analyse(accountIds.filter((id) => !removed.includes(id)))
    for (const listener of this.undoListeners) listener(importRunId)
    return { ok: true, value: this.stores.importRuns.get(importRunId) as ImportRun }
  }

  /** Whether these exact bytes were imported before into an account that still has them. */
  alreadyImported(fileHash: string): boolean {
    return this.importOf(fileHash) !== undefined
  }

  /** The latest import of these exact bytes whose transactions or balances are still there. */
  importOf(fileHash: string): ImportRun | undefined {
    return this.stores.importRuns.succeededByHash(fileHash).find((r) => r.accountIds.length > 0)
  }

  /** The user undid an import of these exact bytes: only they can ask for it again. */
  wasUndone(fileHash: string): boolean {
    return this.stores.importRuns.succeededByHash(fileHash).some((r) => Boolean(r.undoneAt))
  }

  /**
   * For the watched folder after a restart: these bytes already have a needs-profile run, and no
   * profile was saved or changed since, so importing them again would only write another run.
   * The proposal is read again (pure, nothing written) and returned with that run.
   */
  stillNeedsProfile(bytes: Uint8Array, fileHash: string): Extract<ImportResult, { status: 'needs-profile' }> | undefined {
    const runId = this.queries.latestRunIdByHash(fileHash, 'needs-profile')
    const run = runId === undefined ? undefined : this.stores.importRuns.get(runId)
    if (run === undefined) return undefined
    const changed = this.queries.latestProfileChange()
    if (changed !== undefined && changed >= run.startedAt) return undefined
    const csv = readCsvStatement(bytes, { profiles: this.stores.bankProfiles.list(), profileId: null })
    if (csv.status !== 'needs-profile') return undefined
    return { status: 'needs-profile', run, inference: csv.inference, suggestions: csv.suggestions }
  }

  /**
   * The column check's preview of an edited profile: what importing these bytes with it would
   * read. Writes nothing (no run, no profile, no transaction) and announces nothing.
   */
  previewCsv(bytes: Uint8Array, request: CsvPreviewRequest): CsvPreviewResult {
    return previewCsvWith(bytes, request.profile, request.currency === undefined ? {} : { currency: request.currency })
  }

  // Analysis

  /** Runs the analysis for these accounts and announces what changed. Never throws. */
  analyse(accountIds: readonly string[]): void {
    if (accountIds.length === 0) return
    let runs: AccountAnalysis[]
    try {
      runs = runAnalysisForAccounts(this.db, accountIds, this.runOptions())
    } catch (e) {
      this.deps.log(`analysis failed: ${e instanceof Error ? e.name : 'error'}`)
      return
    }
    const alerts: string[] = []
    const recurring: string[] = []
    for (const run of runs) {
      this.analyses.set(run.accountId, run)
      if (!run.changed) continue
      const a = run.changes.alerts
      const r = run.changes.recurring
      if (a.opened.length + a.refreshed.length + a.reopened.length + a.resolved.length > 0) alerts.push(run.accountId)
      if (r.created.length + r.updated.length + r.ended.length + r.absorbed.length > 0) recurring.push(run.accountId)
    }
    if (recurring.length > 0) this.emit({ type: 'recurring.changed', accountIds: recurring })
    if (alerts.length > 0) this.emit({ type: 'alerts.changed', accountIds: alerts })
  }

  analyseAll(): void {
    this.analyse(this.stores.accounts.list().map((a) => a.id))
  }

  /** The account's last analysis, run first if there is none for today. Undefined for an unknown account. */
  analysisFor(accountId: string): AccountAnalysis | undefined {
    const kept = this.analyses.get(accountId)
    if (kept !== undefined && kept.today === this.deps.clock.today() && this.stores.accounts.get(accountId) !== undefined) return kept
    this.analyse([accountId])
    return this.analyses.get(accountId)
  }

  // Accounts

  accountSummaries(): AccountSummary[] {
    const stats = this.queries.accountStats()
    const today = this.deps.clock.today()
    return this.stores.accounts.list().map((a) => this.summary(a, today, stats.get(a.id)))
  }

  accountSummary(accountId: string): AccountSummary | undefined {
    const account = this.stores.accounts.get(accountId)
    return account === undefined ? undefined : this.summary(account, this.deps.clock.today(), this.queries.accountStatsFor(accountId))
  }

  createAccount(input: AccountCreate): AccountSummary {
    const account = this.stores.accounts.create(
      { name: input.name, currency: input.currency, type: input.type ?? 'checking', institution: input.institution ?? null },
      this.deps.clock.now(),
    )
    this.emit({ type: 'accounts.changed', accountIds: [account.id] })
    this.analyse([account.id])
    this.accountsAddedOrRemoved()
    return this.accountSummary(account.id) as AccountSummary
  }

  updateAccount(accountId: string, patch: AccountPatch): Outcome<AccountSummary> {
    const before = this.stores.accounts.get(accountId)
    if (before === undefined) return fail('not-found')
    const next: Parameters<MoneyStores['accounts']['update']>[1] = {}
    // null: no name of the user's own any more. The stored text stays; the interface shows its label.
    if (patch.name === null) next.nameIsDefault = true
    else if (patch.name !== undefined) next.name = patch.name
    if (patch.type !== undefined) next.type = patch.type
    if (patch.institution !== undefined) next.institution = patch.institution
    this.stores.accounts.update(accountId, next, this.deps.clock.now())
    this.emit({ type: 'accounts.changed', accountIds: [accountId] })
    // A card's balance is read differently and has no forecast: the type is an analysis input.
    if (patch.type !== undefined && patch.type !== before.type) this.analyse([accountId])
    return { ok: true, value: this.accountSummary(accountId) as AccountSummary }
  }

  deleteAccount(accountId: string): Outcome<{ accountId: string; transactionsDeleted: number }> {
    if (this.stores.accounts.get(accountId) === undefined) return fail('not-found')
    const transactionsDeleted = this.queries.accountStatsFor(accountId).count
    const hadAlerts = this.stores.alerts.list({ accountId }).length > 0
    const hadSeries = this.stores.recurring.list({ accountId }).length > 0
    // Their transaction counts and totals drop (merchants themselves are shared and stay).
    const merchants = this.queries.merchantsOfAccount(accountId)
    this.stores.accounts.delete(accountId)
    this.analyses.delete(accountId)
    const accountIds = [accountId]
    this.emit({ type: 'accounts.changed', accountIds })
    if (transactionsDeleted > 0) this.emit({ type: 'transactions.changed', accountIds })
    if (hadSeries) this.emit({ type: 'recurring.changed', accountIds })
    if (hadAlerts) this.emit({ type: 'alerts.changed', accountIds })
    if (merchants.length > 0) this.emit({ type: 'merchants.changed', merchantIds: merchants })
    this.accountsAddedOrRemoved()
    return { ok: true, value: { accountId, transactionsDeleted } }
  }

  setManualBalance(accountId: string, date: string, amountMinor: number): Outcome<{ anchor: BalanceAnchor; account: AccountSummary }> {
    if (this.stores.accounts.get(accountId) === undefined) return fail('not-found')
    if (date > this.deps.clock.today()) return fail('invalid', 'date: a balance cannot be dated after today')
    const anchor = this.balances.setManualBalance(accountId, date, amountMinor, this.deps.clock.now()) as BalanceAnchor
    this.emit({ type: 'accounts.changed', accountIds: [accountId] })
    this.analyse([accountId])
    return { ok: true, value: { anchor, account: this.accountSummary(accountId) as AccountSummary } }
  }

  // Combined figures in the display currency (spec §7.8). They read the stored rates and never
  // fetch: an account whose currency has no rate is left out and named.

  accountList(): AccountList {
    const items = this.accountSummaries()
    return { items, total: this.combinedTotal(items) }
  }

  /** The monthly estimate of every account together. */
  combinedEstimate(): CombinedEstimateResponse {
    const { display, rates } = this.conversion()
    const accounts = this.stores.accounts.list()
    const byCurrency = new Map<string, { income: number; lines: Map<Category, { monthly: number; fixed: number }> }>()
    const included: CombinedEstimateResponse['accounts'] = []
    const leftOut: CombinedEstimateResponse['leftOut'] = []
    let committedCount = 0
    let averageDays: number | null = null
    for (const account of accounts) {
      if (!canConvert(account.currency, display, rates)) {
        leftOut.push({ accountId: account.id, currency: account.currency, reason: 'no-rate' })
        continue
      }
      const analysis = this.analysisFor(account.id)
      if (analysis === undefined) continue
      const { estimate } = analysis
      included.push({ accountId: account.id, currency: account.currency, converted: account.currency !== display })
      let group = byCurrency.get(account.currency)
      if (group === undefined) byCurrency.set(account.currency, (group = { income: 0, lines: new Map() }))
      group.income += estimate.incomeMinor
      for (const l of estimate.lines) {
        const sum = group.lines.get(l.category) ?? { monthly: 0, fixed: 0 }
        sum.monthly += l.monthlyMinor
        sum.fixed += l.fixedMinor
        group.lines.set(l.category, sum)
      }
      committedCount += estimate.committedCount
      if (estimate.averageDays !== null) averageDays = Math.max(averageDays ?? 0, estimate.averageDays)
    }
    // Summed per currency first and converted once per currency and category, so rounding
    // happens as rarely as possible; the totals are then the sums of the lines shown.
    let incomeMinor = 0
    const lines = new Map<Category, { monthly: number; fixed: number }>()
    for (const [currency, group] of byCurrency) {
      const convert = (n: number) => convertMinor(n, currency, display, rates) ?? 0
      incomeMinor += convert(group.income)
      for (const [category, sum] of group.lines) {
        const line = lines.get(category) ?? { monthly: 0, fixed: 0 }
        line.monthly += convert(sum.monthly)
        line.fixed += convert(sum.fixed)
        lines.set(category, line)
      }
    }
    const sorted = [...lines]
      .map(([category, l]) => ({ category, monthlyMinor: l.monthly, fixedMinor: l.fixed }))
      .filter((l) => l.monthlyMinor > 0)
      .sort((a, b) => b.monthlyMinor - a.monthlyMinor || (a.category < b.category ? -1 : 1))
    const spendMinor = sorted.reduce((n, l) => n + l.monthlyMinor, 0)
    const committedMinor = sorted.reduce((n, l) => n + l.fixedMinor, 0)
    return {
      currency: display,
      rates: this.ratesShown(rates, accounts.map((a) => a.currency), display),
      today: this.deps.clock.today(),
      incomeMinor,
      spendMinor,
      committedMinor,
      committedCount,
      dayToDayMinor: spendMinor - committedMinor,
      averageDays,
      lines: sorted,
      accounts: included,
      leftOut,
    }
  }

  // Transactions

  transactions(query: TransactionQuery): TransactionPage {
    const page = this.queries.transactions(query)
    return { ...page, combined: this.convertTotals(page.totals) }
  }

  /** null withdraws the user's choice (an undo): the merchant's category applies again. */
  setTransactionCategory(transactionId: string, category: Category | null): Outcome<Transaction> {
    const before = this.stores.transactions.get(transactionId)
    if (before === undefined) return fail('not-found')
    const after = (
      category === null ? this.stores.transactions.clearCategory(transactionId) : this.stores.transactions.setCategory(transactionId, category)
    ) as Transaction
    this.emit({ type: 'transactions.changed', accountIds: [after.accountId] })
    this.analyse([after.accountId])
    return { ok: true, value: after }
  }

  // Merchants

  patchMerchant(merchantId: string, patch: MerchantPatch): Outcome<MerchantSummary> {
    if (this.stores.merchants.get(merchantId) === undefined) return fail('not-found')
    const now = this.deps.clock.now()
    const accounts = this.queries.accountsOfMerchants([merchantId])
    let recategorised = 0
    // One transaction for the three parts, so a failure leaves the merchant as it was.
    this.db.transaction(() => {
      if (patch.name !== undefined) this.merchants.rename(merchantId, patch.name, now)
      if (patch.notes !== undefined) this.merchants.setNotes(merchantId, patch.notes, now)
      if (patch.category !== undefined) {
        const change = patch.category === null ? this.merchants.clearCategory(merchantId, now) : this.merchants.setCategory(merchantId, patch.category, now)
        recategorised = change?.transactionsChanged ?? 0
      }
    })()
    this.emit({ type: 'merchants.changed', merchantIds: [merchantId] })
    if (recategorised > 0) this.emit({ type: 'transactions.changed', accountIds: accounts })
    // The category and the name feed the analysis (spend by category, alert texts carry the name).
    if (patch.category !== undefined || patch.name !== undefined) this.analyse(accounts)
    return { ok: true, value: this.queries.merchant(merchantId) as MerchantSummary }
  }

  mergeMerchants(keepId: string, mergedId: string): Outcome<MerchantSummary> {
    if (keepId === mergedId) return fail('invalid', 'mergedId: a merchant cannot be merged into itself')
    if (this.stores.merchants.get(keepId) === undefined || this.stores.merchants.get(mergedId) === undefined) return fail('not-found')
    const accounts = this.queries.accountsOfMerchants([keepId, mergedId])
    this.merchants.merge(keepId, mergedId, this.deps.clock.now())
    this.emit({ type: 'merchants.changed', merchantIds: [keepId, mergedId] })
    if (accounts.length > 0) this.emit({ type: 'transactions.changed', accountIds: accounts })
    this.analyse(accounts)
    return { ok: true, value: this.queries.merchant(keepId) as MerchantSummary }
  }

  detachAlias(merchantId: string, key: string): Outcome<{ merchant: MerchantSummary; detached: MerchantSummary }> {
    const owner = this.stores.merchants.get(merchantId)
    if (owner === undefined) return fail('not-found')
    if (!owner.aliases.includes(key)) return fail('not-found', 'key: not an alias of this merchant')
    const accounts = this.queries.accountsOfMerchants([merchantId])
    const change = this.merchants.detachAlias(merchantId, key, this.deps.clock.now())
    if (change === undefined) return fail('not-found')
    this.emit({ type: 'merchants.changed', merchantIds: [merchantId, change.merchant.id] })
    if (accounts.length > 0) this.emit({ type: 'transactions.changed', accountIds: accounts })
    this.analyse(accounts)
    return {
      ok: true,
      value: { merchant: this.queries.merchant(merchantId) as MerchantSummary, detached: this.queries.merchant(change.merchant.id) as MerchantSummary },
    }
  }

  // Recurring series and alerts

  setSeriesIgnored(seriesId: string, ignored: boolean): Outcome<Recurring> {
    const now = this.deps.clock.now()
    const result = ignored ? this.alertService.ignoreSeries(seriesId, now) : this.alertService.unignoreSeries(seriesId, now)
    if (!result.ok) return fail(result.reason)
    if (!result.changed) return { ok: true, value: result.record }
    this.emit({ type: 'recurring.changed', accountIds: [result.record.accountId] })
    this.analyse([result.record.accountId])
    return { ok: true, value: this.stores.recurring.get(seriesId) ?? result.record }
  }

  setAlertStatus(alertId: string, status: 'open' | 'dismissed'): Outcome<Alert> {
    const now = this.deps.clock.now()
    const result = status === 'dismissed' ? this.alertService.dismiss(alertId, now) : this.alertService.reopen(alertId, now)
    if (!result.ok) return fail(result.reason, result.reason === 'not-allowed' ? 'A resolved alert cannot be dismissed or reopened' : undefined)
    if (result.changed) this.emit({ type: 'alerts.changed', accountIds: [result.record.accountId] })
    return { ok: true, value: result.record }
  }

  // Bank profiles

  deleteProfile(profileId: string): Outcome<null> {
    const profile = this.stores.bankProfiles.get(profileId)
    if (profile === undefined) return fail('not-found')
    if (profile.origin !== 'user') return fail('not-allowed', 'Shipped profiles cannot be deleted')
    const bound = this.stores.accounts.list().filter((a) => a.bankProfileId === profileId).map((a) => a.id)
    this.stores.bankProfiles.delete(profileId)
    this.emit({ type: 'bank-profiles.changed', profileIds: [profileId] })
    if (bound.length > 0) this.emit({ type: 'accounts.changed', accountIds: bound })
    return { ok: true, value: null }
  }

  /** The settings the analysis reads changed: every account is run again. */
  settingsChanged(before: Pick<Settings, 'safetyBufferMinor' | 'displayCurrency'>, after: Pick<Settings, 'safetyBufferMinor' | 'displayCurrency'>): void {
    if (before.safetyBufferMinor !== after.safetyBufferMinor || before.displayCurrency !== after.displayCurrency) this.analyseAll()
    if (before.displayCurrency !== after.displayCurrency) this.deps.onCurrenciesChanged?.()
  }

  private conversion(): { display: string; rates: ExchangeRates | null } {
    return { display: this.deps.settings().displayCurrency, rates: this.deps.rates?.() ?? null }
  }

  /**
   * The rates a combined figure shows: those of every currency concerned, whether or not it was
   * counted (the interface converts a balance being typed in with them). Null when every
   * currency is the display currency, or no rates are stored.
   */
  private ratesShown(rates: ExchangeRates | null, currencies: readonly string[], display: string): ExchangeRates | null {
    if (rates === null || currencies.every((c) => c === display)) return null
    return ratesFor(rates, [...currencies, display])
  }

  private combinedTotal(accounts: readonly AccountSummary[]): CombinedTotal {
    const { display, rates } = this.conversion()
    const counted: CombinedTotal['accounts'] = []
    const leftOut: CombinedTotal['leftOut'] = []
    let amountMinor = 0
    for (const a of accounts) {
      if (a.balance === null) {
        leftOut.push({ accountId: a.id, currency: a.currency, reason: 'no-balance' })
        continue
      }
      // A card's balance is what is owed, negative: it lowers the total as a debt does.
      const converted = convertMinor(a.balance.amountMinor, a.currency, display, rates)
      if (converted === undefined) {
        leftOut.push({ accountId: a.id, currency: a.currency, reason: 'no-rate' })
        continue
      }
      amountMinor += converted
      counted.push({ accountId: a.id, currency: a.currency, balanceMinor: a.balance.amountMinor, amountMinor: converted, converted: a.currency !== display })
    }
    return { currency: display, rates: this.ratesShown(rates, accounts.map((a) => a.currency), display), amountMinor, accounts: counted, leftOut }
  }

  private convertTotals(totals: TransactionPage['totals']): ConvertedTotals {
    const { display, rates } = this.conversion()
    let inMinor = 0
    let outMinor = 0
    const convertedCurrencies: string[] = []
    const leftOutCurrencies: string[] = []
    for (const t of totals) {
      const i = convertMinor(t.inMinor, t.currency, display, rates)
      const o = convertMinor(t.outMinor, t.currency, display, rates)
      if (i === undefined || o === undefined) {
        leftOutCurrencies.push(t.currency)
        continue
      }
      inMinor += i
      outMinor += o
      if (t.currency !== display) convertedCurrencies.push(t.currency)
    }
    return {
      currency: display,
      rates: this.ratesShown(rates, totals.map((t) => t.currency), display),
      inMinor,
      outMinor,
      convertedCurrencies,
      leftOutCurrencies,
    }
  }

  private summary(account: Account, today: string, stats: AccountStats | undefined): AccountSummary {
    const balance = this.balances.currentBalance(account.id, today)
    return {
      ...account,
      balance:
        balance === undefined
          ? null
          : { date: balance.date, amountMinor: balance.amountMinor, anchorDate: balance.anchor.date, anchorSource: balance.anchor.source },
      firstTransactionDate: stats?.first ?? null,
      lastTransactionDate: stats?.last ?? null,
      lastDataDate: this.queries.lastDataDate(account.id, today),
      transactionCount: stats?.count ?? 0,
      numberEnding: numberEnding(account.externalId),
    }
  }

  private runOptions(): RunOptions {
    const { safetyBufferMinor, displayCurrency } = this.deps.settings()
    return { today: this.deps.clock.today(), now: this.deps.clock.now(), settings: { safetyBufferMinor, displayCurrency } }
  }

  private accountsAddedOrRemoved(): void {
    this.deps.onAccountsChanged?.()
    this.deps.onCurrenciesChanged?.()
  }

  private userProfileIds(): Set<string> {
    return new Set(this.stores.bankProfiles.list('user').map((p) => p.id))
  }

  private notifyResolvable(reason: ResolveReason): void {
    for (const listener of this.resolveListeners) {
      try {
        listener(reason)
      } catch (e) {
        this.deps.log(`retry of waiting files failed: ${e instanceof Error ? e.name : 'error'}`)
      }
    }
  }

  private emit(event: CoreEvent): void {
    this.deps.emit(event)
  }
}

/** The last four letters or digits of an account number, for "••• 4417". */
export function numberEnding(externalId: string | null): string | null {
  const plain = (externalId ?? '').replace(/[^0-9A-Za-z]/g, '')
  return plain === '' ? null : plain.slice(-4)
}

/** The API's answers in the importer's terms. */
function importOptions(answers: ImportAnswers): Omit<ImportOptions, 'source' | 'now'> {
  const out: Omit<ImportOptions, 'source' | 'now'> = {}
  if (answers.accountId !== undefined) out.accountId = answers.accountId
  if (answers.newAccount !== undefined) {
    const { name, type, institution } = answers.newAccount
    out.newAccount = { name, ...(type === undefined ? {} : { type }), ...(institution === undefined ? {} : { institution }) }
  }
  if (answers.currency !== undefined) out.currency = answers.currency
  if (answers.dateOrder !== undefined) out.dateOrder = answers.dateOrder
  if (answers.profileId !== undefined) out.profileId = answers.profileId
  if (answers.profile !== undefined) {
    const { profile, name, institution, country } = answers.profile
    out.profile = {
      profile,
      ...(name === undefined ? {} : { name }),
      ...(institution === undefined ? {} : { institution }),
      ...(country === undefined ? {} : { country }),
    }
  }
  return out
}

function summarise(result: ImportResult, input: ImportInput): ImportSummary {
  const base = { source: input.source, filename: input.filename ?? null, status: result.status }
  switch (result.status) {
    case 'imported':
      return {
        ...base,
        runId: result.run.id,
        format: result.run.format,
        accountIds: result.accounts.map((a) => a.accountId),
        newCount: result.run.newCount,
        knownCount: result.run.knownCount,
        conflictCount: result.run.conflictCount,
        needs: [],
        errorCode: null,
      }
    case 'failed':
      return { ...base, runId: result.run.id, format: result.run.format, accountIds: [], newCount: 0, knownCount: 0, conflictCount: 0, needs: [], errorCode: result.error.code }
    case 'needs-profile':
      return { ...base, runId: result.run.id, format: 'csv', accountIds: [], newCount: 0, knownCount: 0, conflictCount: 0, needs: [], errorCode: null }
    case 'needs-input':
      return { ...base, runId: null, format: result.format, accountIds: [], newCount: 0, knownCount: 0, conflictCount: 0, needs: result.needs, errorCode: null }
  }
}
