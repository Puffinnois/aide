import { randomUUID } from 'node:crypto'
import { TransactionSchema, type Category, type ImportFormat, type Transaction, type TransactionSource } from '@aide/shared'
import type Database from 'better-sqlite3-multiple-ciphers'
import type { Db } from '../../db/open.js'
import { page } from './rows.js'

export interface NewTransaction {
  accountId: string
  date: string
  amountMinor: number
  description: string
  fingerprint: string
  source: TransactionSource
  merchantId?: string | null
  category?: Category
  externalId?: string | null
  importRunId?: string | null
}

export interface TransactionFilter {
  accountId?: string
  /** Inclusive. */
  from?: string
  /** Inclusive. */
  to?: string
  merchantId?: string
  category?: Category
  importRunId?: string
}

/**
 * A stored transaction as deduplication reads it, with the format and profile of the import run
 * that wrote it (null for a manual row or a run since deleted). Read without validation: the
 * table's constraints already hold, and an import compares thousands of these.
 */
export interface DedupRow {
  id: string
  date: string
  amountMinor: number
  description: string
  externalId: string | null
  fingerprint: string
  format: ImportFormat | null
  bankProfileId: string | null
  /** 1 when the row is dated on or after the latest balance its run recorded for the account: the file's export day. */
  provisional: 0 | 1
}

/** A transaction as the analysis reads it. */
export interface AnalysisRow {
  id: string
  date: string
  amountMinor: number
  description: string
  merchantId: string | null
  category: Category
}

const DEDUP_SELECT = `
  SELECT t.id, t.date, t.amount_minor AS amountMinor, t.description, t.external_id AS externalId, t.fingerprint,
         r.format, r.bank_profile_id AS bankProfileId,
         coalesce(t.date >= (SELECT max(b.date) FROM balance_anchors b
                             WHERE b.import_run_id = t.import_run_id AND b.account_id = t.account_id), 0) AS provisional
  FROM transactions t LEFT JOIN import_runs r ON r.id = t.import_run_id`

const SELECT = `
  SELECT id, account_id AS accountId, date, amount_minor AS amountMinor, description, merchant_id AS merchantId,
         category, category_by_user AS categoryByUser, external_id AS externalId, fingerprint, source,
         import_run_id AS importRunId, created_at AS createdAt
  FROM transactions`

function toTransaction(row: unknown): Transaction {
  const r = row as Record<string, unknown>
  return TransactionSchema.parse({ ...r, categoryByUser: r['categoryByUser'] === 1 })
}

function where(filter: TransactionFilter): { sql: string; params: unknown[] } {
  const clauses: string[] = []
  const params: unknown[] = []
  const add = (sql: string, value: unknown) => {
    clauses.push(sql)
    params.push(value)
  }
  if (filter.accountId !== undefined) add('account_id = ?', filter.accountId)
  if (filter.from !== undefined) add('date >= ?', filter.from)
  if (filter.to !== undefined) add('date <= ?', filter.to)
  if (filter.merchantId !== undefined) add('merchant_id = ?', filter.merchantId)
  if (filter.category !== undefined) add('category = ?', filter.category)
  if (filter.importRunId !== undefined) add('import_run_id = ?', filter.importRunId)
  return { sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params }
}

export class TransactionStore {
  private addStatement: Database.Statement | undefined

  constructor(private readonly db: Db) {}

  /**
   * insert() for the importer: the statement is prepared once per store and the row is not read
   * back, so a 5,000-row file costs 5,000 executions and nothing more. Returns the new id.
   * Throws a SQLite constraint error if the fingerprint is already known in the account.
   */
  add(input: NewTransaction, now: string): string {
    this.addStatement ??= this.db.prepare(`
      INSERT INTO transactions (id, account_id, date, amount_minor, description, merchant_id, category,
                                external_id, fingerprint, source, import_run_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const id = randomUUID()
    this.addStatement.run(
      id,
      input.accountId,
      input.date,
      input.amountMinor,
      input.description,
      input.merchantId ?? null,
      input.category ?? 'other',
      input.externalId ?? null,
      input.fingerprint,
      input.source,
      input.importRunId ?? null,
      now,
    )
    return id
  }

  /** Every row of an account booked from `from` to `to` inclusive, oldest first (index on account and date). */
  dedupCandidates(accountId: string, from: string, to: string): DedupRow[] {
    return this.db
      .prepare(`${DEDUP_SELECT} WHERE t.account_id = ? AND t.date >= ? AND t.date <= ? ORDER BY t.date, t.rowid`)
      .all(accountId, from, to) as DedupRow[]
  }

  /** Every row of an account carrying one of these bank ids, whatever its date. */
  withExternalIds(accountId: string, externalIds: readonly string[]): DedupRow[] {
    if (externalIds.length === 0) return []
    return this.db
      .prepare(`${DEDUP_SELECT} WHERE t.account_id = ? AND t.external_id IN (SELECT value FROM json_each(?)) ORDER BY t.date, t.rowid`)
      .all(accountId, JSON.stringify(externalIds)) as DedupRow[]
  }

  /**
   * Bank ids stored on more than one row of an account. Such an id names no single transaction
   * (some banks give every row of an export the same one), so it is not an identity.
   */
  repeatedExternalIds(accountId: string): Set<string> {
    const ids = this.db
      .prepare('SELECT external_id FROM transactions WHERE account_id = ? AND external_id IS NOT NULL GROUP BY external_id HAVING count(*) > 1')
      .pluck()
      .all(accountId) as string[]
    return new Set(ids)
  }

  /** Throws a SQLite constraint error if the fingerprint is already known in the account. */
  insert(input: NewTransaction, now: string): Transaction {
    const id = randomUUID()
    this.db
      .prepare(`
        INSERT INTO transactions (id, account_id, date, amount_minor, description, merchant_id, category,
                                  external_id, fingerprint, source, import_run_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        input.accountId,
        input.date,
        input.amountMinor,
        input.description,
        input.merchantId ?? null,
        input.category ?? 'other',
        input.externalId ?? null,
        input.fingerprint,
        input.source,
        input.importRunId ?? null,
        now,
      )
    return this.get(id) as Transaction
  }

  get(id: string): Transaction | undefined {
    const row = this.db.prepare(`${SELECT} WHERE id = ?`).get(id)
    return row === undefined ? undefined : toTransaction(row)
  }

  findByFingerprint(accountId: string, fingerprint: string): Transaction | undefined {
    const row = this.db.prepare(`${SELECT} WHERE account_id = ? AND fingerprint = ?`).get(accountId, fingerprint)
    return row === undefined ? undefined : toTransaction(row)
  }

  /** Every row carrying this bank id. Usually one; some banks reuse ids. */
  findByExternalId(accountId: string, externalId: string): Transaction[] {
    return this.db
      .prepare(`${SELECT} WHERE account_id = ? AND external_id = ? ORDER BY date, rowid`)
      .all(accountId, externalId)
      .map(toTransaction)
  }

  /** Newest first, for display. */
  list(filter: TransactionFilter = {}, paging: { limit?: number; offset?: number } = {}): Transaction[] {
    const { sql, params } = where(filter)
    const { limit, offset } = page(paging)
    return this.db
      .prepare(`${SELECT} ${sql} ORDER BY date DESC, rowid DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset)
      .map(toTransaction)
  }

  count(filter: TransactionFilter = {}): number {
    const { sql, params } = where(filter)
    return this.db.prepare(`SELECT count(*) FROM transactions ${sql}`).pluck().get(...params) as number
  }

  /** Oldest first, in the order they were recorded within a day: the order analysis reads them in. */
  forAccount(accountId: string, range: { from?: string; to?: string } = {}): Transaction[] {
    const { sql, params } = where({ accountId, ...range })
    return this.db.prepare(`${SELECT} ${sql} ORDER BY date, rowid`).all(...params).map(toTransaction)
  }

  /**
   * Every row of an account as the analysis reads it, unvalidated: the table's constraints
   * already hold, and the runner reads tens of thousands of these after every import.
   */
  forAnalysis(accountId: string): AnalysisRow[] {
    return this.db
      .prepare(`
        SELECT id, date, amount_minor AS amountMinor, description, merchant_id AS merchantId, category
        FROM transactions WHERE account_id = ? ORDER BY date, rowid
      `)
      .all(accountId) as AnalysisRow[]
  }

  /** First and last booking dates of an account, or undefined when it has none. */
  span(accountId: string): { first: string; last: string } | undefined {
    const row = this.db
      .prepare('SELECT min(date) AS first, max(date) AS last FROM transactions WHERE account_id = ?')
      .get(accountId) as { first: string | null; last: string | null }
    return row.first === null || row.last === null ? undefined : { first: row.first, last: row.last }
  }

  /** Sum of amounts booked after `after` and up to and including `upTo`. Integer arithmetic in SQLite. */
  sumBetween(accountId: string, after: string, upTo: string): number {
    return this.db
      .prepare('SELECT coalesce(sum(amount_minor), 0) FROM transactions WHERE account_id = ? AND date > ? AND date <= ?')
      .pluck()
      .get(accountId, after, upTo) as number
  }

  /** The user's own choice for one transaction; merchant recategorisation will leave it alone. */
  setCategory(id: string, category: Category): Transaction | undefined {
    this.db.prepare('UPDATE transactions SET category = ?, category_by_user = 1 WHERE id = ?').run(category, id)
    return this.get(id)
  }

  /** Withdraws the user's choice: the transaction takes its merchant's category again, as an import gives it. */
  clearCategory(id: string): Transaction | undefined {
    this.db
      .prepare(`
        UPDATE transactions SET category_by_user = 0,
          category = coalesce((SELECT m.category FROM merchants m WHERE m.id = transactions.merchant_id), 'other')
        WHERE id = ?`)
      .run(id)
    return this.get(id)
  }

  /**
   * Applies a merchant's category to its transactions, except those the user categorised one by
   * one. Returns how many actually changed, so a repeat applies nothing and counts zero.
   */
  applyMerchantCategory(merchantId: string, category: Category): number {
    return this.db
      .prepare('UPDATE transactions SET category = ? WHERE merchant_id = ? AND category_by_user = 0 AND category <> ?')
      .run(category, merchantId, category).changes
  }

  setMerchant(id: string, merchantId: string | null): Transaction | undefined {
    this.db.prepare('UPDATE transactions SET merchant_id = ? WHERE id = ?').run(merchantId, id)
    return this.get(id)
  }
}
