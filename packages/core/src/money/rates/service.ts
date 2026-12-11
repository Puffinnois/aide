// When to fetch exchange rates, and the stored set (spec §7.8, §2 principle 1).
//
// - Only when an account is in a currency other than the display currency. With every account
//   in the display currency nothing is fetched, ever.
// - At most one successful fetch per local day. A failed one (offline, an HTTP error, a refused
//   document) is logged and tried again an hour later; the last stored rates stay in use.
// - Checked when the core starts, when accounts are added or removed, when the display currency
//   changes, and on every tick of the core's day timer, which is how "an hour later" and "the
//   next day" come round. Nothing waits for it: requests read the stored set and never fetch.
import { ExchangeRatesSchema, type Currency, type ExchangeRates } from '@aide/shared'
import type { Clock } from '../../clock.js'
import type { Db } from '../../db/open.js'
import { fetchEcbRates, type FetchLike, type RatesResult } from './ecb.js'

export const RETRY_AFTER_MS = 60 * 60 * 1000

export interface RatesServiceDeps {
  db: Db
  /** Null: never fetch (tests, and any core started without a network). */
  fetch: FetchLike | null
  clock: Clock
  displayCurrency: () => Currency
  log: (line: string) => void
  /** New rates were stored. */
  onChanged: (rates: ExchangeRates) => void
}

interface FetchRow {
  attemptedAt: string
  succeededOn: string | null
  error: string | null
}

export class RatesService {
  private cached: ExchangeRates | null | undefined
  private running: Promise<void> | undefined
  private readonly stopping = new AbortController()

  constructor(private readonly deps: RatesServiceDeps) {}

  /** The stored rates, or null before the first successful fetch. */
  current(): ExchangeRates | null {
    if (this.cached !== undefined) return this.cached
    const rows = this.deps.db
      .prepare(`SELECT currency, rate, date FROM exchange_rates WHERE source = 'ecb' ORDER BY currency`)
      .all() as { currency: string; rate: string; date: string }[]
    const first = rows[0]
    this.cached =
      first === undefined
        ? null
        : ExchangeRatesSchema.parse({ source: 'ecb', date: first.date, base: 'EUR', rates: Object.fromEntries(rows.map((r) => [r.currency, r.rate])) })
    return this.cached
  }

  /** Whether any account is in a currency other than the display currency. */
  needed(): boolean {
    return this.deps.db.prepare('SELECT 1 FROM accounts WHERE currency <> ? LIMIT 1').pluck().get(this.deps.displayCurrency()) !== undefined
  }

  /** Whether a fetch would run now: a fetch function, a currency that needs it, and not done or failed too recently. */
  due(): boolean {
    if (this.deps.fetch === null || !this.needed()) return false
    const last = this.lastFetch()
    if (last === undefined) return true
    if (last.succeededOn === this.deps.clock.today()) return false
    return Date.parse(this.deps.clock.now()) - Date.parse(last.attemptedAt) >= RETRY_AFTER_MS || last.error === null
  }

  /**
   * Fetches when due, else does nothing. Never rejects; one fetch at a time (a call during one
   * returns the same promise). The promise is for tests and for a clean stop.
   */
  refreshIfDue(): Promise<void> {
    if (this.running !== undefined) return this.running
    if (this.stopping.signal.aborted) return Promise.resolve()
    let isDue: boolean
    try {
      isDue = this.due()
    } catch (e) {
      this.deps.log(`exchange rates: check failed (${e instanceof Error ? e.name : 'error'})`)
      return Promise.resolve()
    }
    if (!isDue) return Promise.resolve()
    const fetchFn = this.deps.fetch as FetchLike
    this.running = (async () => {
      const today = this.deps.clock.today()
      let result: RatesResult
      try {
        result = await fetchEcbRates(fetchFn, today, { signal: this.stopping.signal })
      } catch {
        result = { ok: false, code: 'network-error' }
      }
      // Stopping: the database is about to close, and an aborted fetch is not a failure to record.
      if (this.stopping.signal.aborted) return
      try {
        this.record(result, today)
      } catch (e) {
        this.deps.log(`exchange rates: could not be stored (${e instanceof Error ? e.name : 'error'})`)
      }
    })().finally(() => {
      this.running = undefined
    })
    return this.running
  }

  /** Resolves once a fetch in progress has finished. */
  async idle(): Promise<void> {
    await this.running
  }

  /** Aborts a fetch in progress and refuses new ones. Resolves once nothing runs. */
  async stop(): Promise<void> {
    this.stopping.abort()
    await this.running
  }

  private record(result: RatesResult, today: string): void {
    const now = this.deps.clock.now()
    const db = this.deps.db
    const upsert = db.prepare(`
      INSERT INTO exchange_rate_fetches (source, attempted_at, succeeded_on, error) VALUES ('ecb', ?, ?, ?)
      ON CONFLICT (source) DO UPDATE SET attempted_at = excluded.attempted_at,
        succeeded_on = coalesce(excluded.succeeded_on, exchange_rate_fetches.succeeded_on), error = excluded.error
    `)
    if (!result.ok) {
      upsert.run(now, null, result.code)
      const detail = result.detail === undefined ? '' : ` ${result.detail}`
      this.deps.log(`exchange rates: fetch failed (${result.code}${detail}); keeping the last stored rates, trying again in an hour`)
      return
    }
    const before = this.current()
    const changed = !sameRates(before, result.rates)
    db.transaction(() => {
      upsert.run(now, today, null)
      if (!changed) return
      db.prepare(`DELETE FROM exchange_rates WHERE source = 'ecb'`).run()
      const insert = db.prepare(`INSERT INTO exchange_rates (source, currency, rate, date, fetched_at) VALUES ('ecb', ?, ?, ?, ?)`)
      for (const [currency, rate] of Object.entries(result.rates.rates)) insert.run(currency, rate, result.rates.date, now)
    })()
    this.cached = undefined
    this.deps.log(`exchange rates: ${Object.keys(result.rates.rates).length} rates of ${result.rates.date} from the ECB${changed ? '' : ', unchanged'}`)
    if (changed) this.deps.onChanged(result.rates)
  }

  private lastFetch(): FetchRow | undefined {
    return this.deps.db
      .prepare(`SELECT attempted_at AS attemptedAt, succeeded_on AS succeededOn, error FROM exchange_rate_fetches WHERE source = 'ecb'`)
      .get() as FetchRow | undefined
  }
}

function sameRates(a: ExchangeRates | null, b: ExchangeRates): boolean {
  if (a === null || a.date !== b.date) return false
  const keys = Object.keys(b.rates)
  return Object.keys(a.rates).length === keys.length && keys.every((k) => a.rates[k] === b.rates[k])
}
