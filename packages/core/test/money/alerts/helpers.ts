import { addMonths, type Category } from '@aide/shared'
import type { Db } from '../../../src/db/open.js'
import { runAnalysis, type AccountAnalysis, type RunDeps, type RunOptions } from '../../../src/money/analysis/index.js'
import type { MoneyStores } from '../../../src/money/stores/index.js'
import { moneyStores, T0 } from '../helpers.js'

const TABLES = ['accounts', 'transactions', 'balance_anchors', 'merchants', 'merchant_aliases', 'recurring', 'alerts'] as const

/** Every money row, in a stable order: two equal dumps mean nothing was written. */
export function dump(db: Db, accountId?: string): string {
  return JSON.stringify(
    TABLES.map((t) => {
      const scoped = accountId !== undefined && t !== 'merchants' && t !== 'merchant_aliases'
      const column = t === 'accounts' ? 'id' : 'account_id'
      const sql = `SELECT * FROM ${t}${scoped ? ` WHERE ${column} = ?` : ''} ORDER BY rowid`
      return [t, scoped ? db.prepare(sql).all(accountId) : db.prepare(sql).all()]
    }),
  )
}

export const totalChanges = (db: Db): number => db.prepare('SELECT total_changes()').pluck().get() as number

/** `count` monthly dates ending on `last`. */
export function months(last: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addMonths(last, -(count - 1 - i)))
}

export type World = ReturnType<typeof world>

/**
 * A migrated temporary database with one account, and helpers to add data the way an import
 * would (merchants created on first sight) and to run the analysis on a given day.
 */
export function world(options: { currency?: string; displayCurrency?: string; buffer?: number } = {}) {
  const stores = moneyStores()
  const account = stores.accounts.create({ name: 'Compte courant', currency: options.currency ?? 'EUR' }, T0)
  let n = 0
  const merchant = (name: string) => {
    const key = name.toLowerCase()
    return stores.merchants.findByKey(key) ?? stores.merchants.create({ key, name }, T0)
  }
  const add = (date: string, amountMinor: number, name: string, category: Category = 'other', accountId = account.id) =>
    stores.transactions.insert(
      { accountId, date, amountMinor, description: name, fingerprint: `fp-${n++}`, source: 'manual', merchantId: merchant(name).id, category },
      T0,
    )
  const series = (dates: readonly string[], amountMinor: number, name: string, category: Category = 'other', accountId = account.id) =>
    dates.map((d) => add(d, amountMinor, name, category, accountId))
  /** A statement balance: the account has data through this day. */
  const statement = (date: string, amountMinor: number, accountId = account.id) =>
    stores.anchors.add({ accountId, date, amountMinor, source: 'statement' }, T0).anchor
  /**
   * A statement balance that agrees with the transactions: the latest earlier anchor (or
   * `opening` before everything) plus the transactions since.
   */
  const close = (date: string, accountId = account.id, opening = 100000) => {
    const prior = stores.anchors.forAccount(accountId).filter((a) => a.date <= date).at(-1)
    const amount =
      prior === undefined
        ? opening + stores.transactions.sumBetween(accountId, '0000-01-01', date)
        : prior.amountMinor + stores.transactions.sumBetween(accountId, prior.date, date)
    return statement(date, amount, accountId)
  }
  const options_ = (today: string, extra: Partial<RunOptions> = {}): RunOptions => ({
    today,
    now: `${today}T12:00:00.000Z`,
    settings: { safetyBufferMinor: options.buffer ?? 0, displayCurrency: options.displayCurrency ?? 'EUR' },
    ...extra,
  })
  const run = (today: string, extra: Partial<RunOptions> = {}, deps: RunDeps = {}, accountId = account.id): AccountAnalysis => {
    const r = runAnalysis(stores.db, accountId, options_(today, extra), deps)
    if (r === undefined) throw new Error('unknown account')
    return r
  }
  /** Runs, then runs again on the same day and checks the second run wrote nothing at all. */
  const settle = (today: string, extra: Partial<RunOptions> = {}, accountId = account.id): AccountAnalysis => {
    const first = run(today, extra, {}, accountId)
    const before = dump(stores.db)
    const changes = totalChanges(stores.db)
    const second = run(today, extra, {}, accountId)
    if (second.changed || totalChanges(stores.db) !== changes || dump(stores.db) !== before) {
      throw new Error(`second run on ${today} changed something: ${JSON.stringify(second.changes)}`)
    }
    return first
  }
  const alertsOf = (kind: string, accountId = account.id) =>
    stores.alerts.list({ accountId }).filter((a) => a.kind === kind)
  return { ...stores, stores: stores as MoneyStores, account, merchant, add, series, statement, close, run, settle, options: options_, alertsOf }
}
