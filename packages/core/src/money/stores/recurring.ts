import { randomUUID } from 'node:crypto'
import { RecurringSchema, type Cadence, type Category, type Recurring, type RecurringState } from '@aide/shared'
import type { Db } from '../../db/open.js'

export interface RecurringInput {
  accountId: string
  key: string
  merchantId: string
  category: Category
  cadence: Cadence
  usualAmountMinor: number
  lastAmountMinor: number
  previousAmountMinor: number | null
  firstDate: string
  lastDate: string
  nextExpectedDate: string
  occurrences: number
  state: RecurringState
}

const SELECT = `
  SELECT r.id, r.account_id AS accountId, r.key, r.merchant_id AS merchantId, m.name AS merchantName, r.category,
         r.cadence, r.usual_amount_minor AS usualAmountMinor, r.last_amount_minor AS lastAmountMinor,
         r.previous_amount_minor AS previousAmountMinor, r.first_date AS firstDate, r.last_date AS lastDate,
         r.next_expected_date AS nextExpectedDate, r.occurrences, r.state,
         r.created_at AS createdAt, r.updated_at AS updatedAt
  FROM recurring r JOIN merchants m ON m.id = r.merchant_id`

const toRecurring = (row: unknown): Recurring => RecurringSchema.parse(row)

export class RecurringStore {
  constructor(private readonly db: Db) {}

  /**
   * Writes a detected series, matched on its key within the account. A series the user marked
   * `ignored` stays ignored when it is detected again.
   */
  upsert(input: RecurringInput, now: string): Recurring {
    this.db
      .prepare(`
        INSERT INTO recurring (id, account_id, key, merchant_id, category, cadence, usual_amount_minor, last_amount_minor,
                               previous_amount_minor, first_date, last_date, next_expected_date, occurrences, state,
                               created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (account_id, key) DO UPDATE SET
          merchant_id = excluded.merchant_id, category = excluded.category, cadence = excluded.cadence,
          usual_amount_minor = excluded.usual_amount_minor, last_amount_minor = excluded.last_amount_minor,
          previous_amount_minor = excluded.previous_amount_minor, first_date = excluded.first_date,
          last_date = excluded.last_date, next_expected_date = excluded.next_expected_date,
          occurrences = excluded.occurrences,
          state = CASE WHEN recurring.state = 'ignored' THEN 'ignored' ELSE excluded.state END,
          updated_at = excluded.updated_at
      `)
      .run(
        randomUUID(),
        input.accountId,
        input.key,
        input.merchantId,
        input.category,
        input.cadence,
        input.usualAmountMinor,
        input.lastAmountMinor,
        input.previousAmountMinor,
        input.firstDate,
        input.lastDate,
        input.nextExpectedDate,
        input.occurrences,
        input.state,
        now,
        now,
      )
    return this.findByKey(input.accountId, input.key) as Recurring
  }

  get(id: string): Recurring | undefined {
    const row = this.db.prepare(`${SELECT} WHERE r.id = ?`).get(id)
    return row === undefined ? undefined : toRecurring(row)
  }

  findByKey(accountId: string, key: string): Recurring | undefined {
    const row = this.db.prepare(`${SELECT} WHERE r.account_id = ? AND r.key = ?`).get(accountId, key)
    return row === undefined ? undefined : toRecurring(row)
  }

  /** Soonest expected first. */
  list(filter: { accountId?: string; states?: readonly RecurringState[] } = {}): Recurring[] {
    const clauses: string[] = []
    const params: unknown[] = []
    if (filter.accountId !== undefined) {
      clauses.push('r.account_id = ?')
      params.push(filter.accountId)
    }
    if (filter.states !== undefined) {
      clauses.push(`r.state IN (${filter.states.map(() => '?').join(', ') || 'NULL'})`)
      params.push(...filter.states)
    }
    const sql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    return this.db.prepare(`${SELECT} ${sql} ORDER BY r.next_expected_date, r.key`).all(...params).map(toRecurring)
  }

  setState(id: string, state: RecurringState, now: string): Recurring | undefined {
    this.db.prepare('UPDATE recurring SET state = ?, updated_at = ? WHERE id = ?').run(state, now, id)
    return this.get(id)
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM recurring WHERE id = ?').run(id).changes > 0
  }
}
