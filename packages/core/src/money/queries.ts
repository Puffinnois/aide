// Read-only queries the API needs and the stores do not answer: lists with free-text filters,
// paging and per-currency totals, and per-account figures. Every value is a bound parameter;
// rows are validated against the shared schemas on the way out, as the stores do.
import {
  DEFAULT_PAGE_LIMIT,
  MerchantSchema,
  TransactionListItemSchema,
  type CurrencyTotals,
  type MerchantPage,
  type MerchantQuery,
  type MerchantSummary,
  type MerchantTotal,
  type TransactionListItem,
  type TransactionPage,
  type TransactionQuery,
} from '@aide/shared'
import type { Db } from '../db/open.js'

export interface AccountStats {
  count: number
  first: string | null
  last: string | null
}

/** `%` and `_` in the user's words are literal. */
function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
}

function paging(query: { limit?: number | undefined; offset?: number | undefined }): { limit: number; offset: number } {
  return { limit: query.limit ?? DEFAULT_PAGE_LIMIT, offset: query.offset ?? 0 }
}

class Where {
  readonly clauses: string[] = []
  readonly params: unknown[] = []

  add(sql: string, ...values: unknown[]): void {
    this.clauses.push(sql)
    this.params.push(...values)
  }

  get sql(): string {
    return this.clauses.length > 0 ? `WHERE ${this.clauses.join(' AND ')}` : ''
  }
}

const TRANSACTION_COLUMNS = `
  t.id, t.account_id AS accountId, t.date, t.amount_minor AS amountMinor, t.description, t.merchant_id AS merchantId,
  t.category, t.category_by_user AS categoryByUser, t.external_id AS externalId, t.fingerprint, t.source,
  t.import_run_id AS importRunId, t.created_at AS createdAt,
  m.name AS merchantName, (t.category_by_user = 0 AND m.category IS NULL) AS uncategorised`

const MERCHANT_COLUMNS = `
  m.id, m.key, m.name, m.category, m.category_source AS categorySource,
  (SELECT json_group_array(key) FROM (SELECT key FROM merchant_aliases WHERE merchant_id = m.id ORDER BY key)) AS aliases,
  m.notes, m.created_at AS createdAt, m.updated_at AS updatedAt`

export class MoneyQueries {
  constructor(private readonly db: Db) {}

  /** Transaction count and date span of every account that has transactions. */
  accountStats(): Map<string, AccountStats> {
    const rows = this.db
      .prepare('SELECT account_id AS id, count(*) AS count, min(date) AS first, max(date) AS last FROM transactions GROUP BY account_id')
      .all() as (AccountStats & { id: string })[]
    return new Map(rows.map((r) => [r.id, { count: r.count, first: r.first, last: r.last }]))
  }

  accountStatsFor(accountId: string): AccountStats {
    return this.db
      .prepare('SELECT count(*) AS count, min(date) AS first, max(date) AS last FROM transactions WHERE account_id = ?')
      .get(accountId) as AccountStats
  }

  /**
   * The latest day the account has data for, up to `today`: its last transaction or balance
   * anchor, as the analysis reads it (Context.dataThrough).
   */
  lastDataDate(accountId: string, today: string): string | null {
    return this.db
      .prepare(`
        SELECT max(d) FROM (
          SELECT max(date) AS d FROM transactions WHERE account_id = ? AND date <= ?
          UNION ALL SELECT max(date) FROM balance_anchors WHERE account_id = ? AND date <= ?)`)
      .pluck()
      .get(accountId, today, accountId, today) as string | null
  }

  transactions(query: TransactionQuery): Omit<TransactionPage, 'combined'> {
    const where = new Where()
    if (query.accountId !== undefined) where.add('t.account_id = ?', query.accountId)
    if (query.from !== undefined) where.add('t.date >= ?', query.from)
    if (query.to !== undefined) where.add('t.date <= ?', query.to)
    if (query.merchantId !== undefined) where.add('t.merchant_id = ?', query.merchantId)
    if (query.category !== undefined) where.add('t.category = ?', query.category)
    if (query.importRunId !== undefined) where.add('t.import_run_id = ?', query.importRunId)
    if (query.minAmount !== undefined) where.add('t.amount_minor >= ?', query.minAmount)
    if (query.maxAmount !== undefined) where.add('t.amount_minor <= ?', query.maxAmount)
    if (query.q !== undefined) {
      const pattern = likePattern(query.q)
      where.add(`(t.description LIKE ? ESCAPE '\\' OR m.name LIKE ? ESCAPE '\\')`, pattern, pattern)
    }
    const from = 'FROM transactions t JOIN accounts a ON a.id = t.account_id LEFT JOIN merchants m ON m.id = t.merchant_id'
    const { limit, offset } = paging(query)
    const items = this.db
      .prepare(`SELECT ${TRANSACTION_COLUMNS} ${from} ${where.sql} ORDER BY t.date DESC, t.rowid DESC LIMIT ? OFFSET ?`)
      .all(...where.params, limit, offset)
      .map(toTransaction)
    const totals = this.db
      .prepare(`
        SELECT a.currency, count(*) AS count,
               coalesce(sum(CASE WHEN t.amount_minor > 0 THEN t.amount_minor END), 0) AS inMinor,
               coalesce(sum(CASE WHEN t.amount_minor < 0 THEN t.amount_minor END), 0) AS outMinor
        ${from} ${where.sql} GROUP BY a.currency ORDER BY a.currency`)
      .all(...where.params) as CurrencyTotals[]
    const total = totals.reduce((n, t) => n + t.count, 0)
    return { items, total, limit, offset, totals }
  }

  merchants(query: MerchantQuery): MerchantPage {
    const where = new Where()
    if (query.q !== undefined) {
      const pattern = likePattern(query.q)
      where.add(
        `(m.name LIKE ? ESCAPE '\\' OR m.key LIKE ? ESCAPE '\\'
          OR EXISTS (SELECT 1 FROM merchant_aliases x WHERE x.merchant_id = m.id AND x.key LIKE ? ESCAPE '\\'))`,
        pattern,
        pattern,
        pattern,
      )
    }
    if (query.category !== undefined) where.add('m.category = ?', query.category)
    if (query.uncategorised === true) where.add('m.category IS NULL')
    if (query.uncategorised === false) where.add('m.category IS NOT NULL')
    if (query.accountId !== undefined) {
      where.add('EXISTS (SELECT 1 FROM transactions x WHERE x.merchant_id = m.id AND x.account_id = ?)', query.accountId)
    }
    const { limit, offset } = paging(query)
    const total = this.db.prepare(`SELECT count(*) FROM merchants m ${where.sql}`).pluck().get(...where.params) as number
    const rows = this.db
      .prepare(`SELECT ${MERCHANT_COLUMNS} FROM merchants m ${where.sql} ORDER BY m.name, m.key LIMIT ? OFFSET ?`)
      .all(...where.params, limit, offset)
    return { items: this.summarise(rows), total, limit, offset }
  }

  merchant(id: string): MerchantSummary | undefined {
    const row = this.db.prepare(`SELECT ${MERCHANT_COLUMNS} FROM merchants m WHERE m.id = ?`).get(id)
    return row === undefined ? undefined : this.summarise([row])[0]
  }

  /** The accounts holding transactions of these merchants: whose analysis a merchant change touches. */
  accountsOfMerchants(merchantIds: readonly string[]): string[] {
    return this.db
      .prepare('SELECT DISTINCT account_id FROM transactions WHERE merchant_id IN (SELECT value FROM json_each(?)) ORDER BY account_id')
      .pluck()
      .all(JSON.stringify(merchantIds)) as string[]
  }

  /** The merchants an account's transactions name: whose figures deleting the account changes. */
  merchantsOfAccount(accountId: string): string[] {
    return this.db
      .prepare('SELECT DISTINCT merchant_id FROM transactions WHERE account_id = ? AND merchant_id IS NOT NULL ORDER BY merchant_id')
      .pluck()
      .all(accountId) as string[]
  }

  /** The merchants of the transactions an import added. */
  merchantsOfRun(importRunId: string): string[] {
    return this.db
      .prepare('SELECT DISTINCT merchant_id FROM transactions WHERE import_run_id = ? AND merchant_id IS NOT NULL ORDER BY merchant_id')
      .pluck()
      .all(importRunId) as string[]
  }

  /** The first and last dates of the transactions an import added; nulls when it added none. */
  datesOfRun(importRunId: string): { firstDate: string | null; lastDate: string | null } {
    return this.db
      .prepare('SELECT min(date) AS firstDate, max(date) AS lastDate FROM transactions WHERE import_run_id = ?')
      .get(importRunId) as { firstDate: string | null; lastDate: string | null }
  }

  /** The id of the latest run with this status for these exact bytes. */
  latestRunIdByHash(fileHash: string, status: 'needs-profile' | 'succeeded' | 'failed'): string | undefined {
    return this.db
      .prepare('SELECT id FROM import_runs WHERE file_hash = ? AND status = ? ORDER BY started_at DESC, rowid DESC LIMIT 1')
      .pluck()
      .get(fileHash, status) as string | undefined
  }

  /** When the latest bank profile was saved or changed, shipped ones included. */
  latestProfileChange(): string | undefined {
    return (this.db.prepare('SELECT max(updated_at) FROM bank_profiles').pluck().get() as string | null) ?? undefined
  }

  importRunCount(): number {
    return this.db.prepare('SELECT count(*) FROM import_runs').pluck().get() as number
  }

  private summarise(rows: unknown[]): MerchantSummary[] {
    const merchants = rows.map((row) => {
      const r = row as Record<string, string | null>
      return MerchantSchema.parse({ ...r, aliases: JSON.parse(r['aliases'] ?? '[]') })
    })
    if (merchants.length === 0) return []
    const totals = this.db
      .prepare(`
        SELECT t.merchant_id AS merchantId, a.currency, count(*) AS count, sum(t.amount_minor) AS totalMinor
        FROM transactions t JOIN accounts a ON a.id = t.account_id
        WHERE t.merchant_id IN (SELECT value FROM json_each(?))
        GROUP BY t.merchant_id, a.currency ORDER BY a.currency`)
      .all(JSON.stringify(merchants.map((m) => m.id))) as (MerchantTotal & { merchantId: string })[]
    const byMerchant = new Map<string, MerchantTotal[]>()
    for (const { merchantId, ...total } of totals) {
      const list = byMerchant.get(merchantId) ?? []
      list.push(total)
      byMerchant.set(merchantId, list)
    }
    return merchants.map((m) => {
      const list = byMerchant.get(m.id) ?? []
      return { ...m, transactionCount: list.reduce((n, t) => n + t.count, 0), totals: list }
    })
  }
}

function toTransaction(row: unknown): TransactionListItem {
  const r = row as Record<string, unknown>
  return TransactionListItemSchema.parse({ ...r, categoryByUser: r['categoryByUser'] === 1, uncategorised: r['uncategorised'] === 1 })
}
