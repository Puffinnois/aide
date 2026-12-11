import { randomUUID } from 'node:crypto'
import { AlertSchema, type Alert, type AlertKind, type AlertStatus } from '@aide/shared'
import type { Db } from '../../db/open.js'
import { json, type DistributiveOmit } from './rows.js'

/** An alert as the analysis finds it: everything but its identity and lifecycle. */
export type NewAlert = DistributiveOmit<Alert, 'id' | 'status' | 'createdAt' | 'updatedAt' | 'dismissedAt' | 'resolvedAt'>

const SELECT = `
  SELECT id, account_id AS accountId, kind, key, severity, status, data, transaction_ids AS transactionIds,
         created_at AS createdAt, updated_at AS updatedAt, dismissed_at AS dismissedAt, resolved_at AS resolvedAt
  FROM alerts`

const SEVERITY_ORDER = `CASE severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END`

function toAlert(row: unknown): Alert {
  const { data, transactionIds, ...columns } = row as Record<string, string | null> & { data: string; transactionIds: string }
  // Columns are spread last so the data payload can never overwrite identity or lifecycle.
  return AlertSchema.parse({ ...(json(data) as object), ...columns, transactionIds: json(transactionIds) })
}

function split(alert: NewAlert) {
  const { accountId, kind, key, severity, transactionIds, ...data } = alert
  return { accountId, kind, key, severity, transactionIds: JSON.stringify(transactionIds), data: JSON.stringify(data) }
}

/**
 * Alerts and their lifecycle: open, dismissed, resolved. At most one alert per key and account
 * is not resolved; a condition that returns after being resolved is a new row. Status changes
 * are idempotent, and a change that does not apply (dismissing a resolved alert) leaves the
 * alert as it is. They return undefined only when the alert does not exist.
 */
export class AlertStore {
  constructor(private readonly db: Db) {}

  /** Throws a SQLite constraint error if a live alert with this key already exists. */
  open(alert: NewAlert, now: string): Alert {
    const id = randomUUID()
    const a = split(alert)
    this.db
      .prepare(`
        INSERT INTO alerts (id, account_id, kind, key, severity, status, data, transaction_ids, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)
      `)
      .run(id, a.accountId, a.kind, a.key, a.severity, a.data, a.transactionIds, now, now)
    return this.get(id) as Alert
  }

  /** New figures for the same condition (a balance that moved). Status is left alone. */
  refresh(id: string, alert: NewAlert, now: string): Alert | undefined {
    const a = split(alert)
    this.db
      .prepare('UPDATE alerts SET kind = ?, severity = ?, data = ?, transaction_ids = ?, updated_at = ? WHERE id = ?')
      .run(a.kind, a.severity, a.data, a.transactionIds, now, id)
    return this.get(id)
  }

  get(id: string): Alert | undefined {
    const row = this.db.prepare(`${SELECT} WHERE id = ?`).get(id)
    return row === undefined ? undefined : toAlert(row)
  }

  /** The open or dismissed alert for a condition, if there is one. */
  findLive(accountId: string, key: string): Alert | undefined {
    const row = this.db
      .prepare(`${SELECT} WHERE account_id = ? AND key = ? AND status <> 'resolved'`)
      .get(accountId, key)
    return row === undefined ? undefined : toAlert(row)
  }

  /** Most severe first, then newest. */
  list(filter: { accountId?: string; statuses?: readonly AlertStatus[]; kinds?: readonly AlertKind[] } = {}): Alert[] {
    const clauses: string[] = []
    const params: unknown[] = []
    if (filter.accountId !== undefined) {
      clauses.push('account_id = ?')
      params.push(filter.accountId)
    }
    if (filter.statuses !== undefined) {
      clauses.push(`status IN (${filter.statuses.map(() => '?').join(', ') || 'NULL'})`)
      params.push(...filter.statuses)
    }
    if (filter.kinds !== undefined) {
      clauses.push(`kind IN (${filter.kinds.map(() => '?').join(', ') || 'NULL'})`)
      params.push(...filter.kinds)
    }
    const sql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    return this.db
      .prepare(`${SELECT} ${sql} ORDER BY ${SEVERITY_ORDER}, created_at DESC, rowid DESC`)
      .all(...params)
      .map(toAlert)
  }

  /**
   * Points every alert of an account that names series `fromId` (a missed payment, a price
   * change, a low balance's cause) at `toId` instead, whatever its status: the runner does this
   * before it deletes a series another one has absorbed, so no alert names a row that is gone.
   * A reference fix, not new figures: `updated_at` is left alone. Returns how many changed.
   */
  repointRecurring(accountId: string, fromId: string, toId: string): number {
    return this.db
      .prepare(`
        UPDATE alerts SET data = CASE
            WHEN json_extract(data, '$.recurringId') = ? THEN json_set(data, '$.recurringId', ?)
            ELSE json_set(data, '$.cause.recurringId', ?) END
        WHERE account_id = ? AND (json_extract(data, '$.recurringId') = ? OR json_extract(data, '$.cause.recurringId') = ?)
      `)
      .run(fromId, toId, toId, accountId, fromId, fromId).changes
  }

  dismiss(id: string, now: string): Alert | undefined {
    this.db
      .prepare(`UPDATE alerts SET status = 'dismissed', dismissed_at = ?, updated_at = ? WHERE id = ? AND status = 'open'`)
      .run(now, now, id)
    return this.get(id)
  }

  reopen(id: string, now: string): Alert | undefined {
    this.db
      .prepare(`UPDATE alerts SET status = 'open', dismissed_at = NULL, updated_at = ? WHERE id = ? AND status = 'dismissed'`)
      .run(now, id)
    return this.get(id)
  }

  resolve(id: string, now: string): Alert | undefined {
    this.db
      .prepare(`UPDATE alerts SET status = 'resolved', resolved_at = ?, updated_at = ? WHERE id = ? AND status <> 'resolved'`)
      .run(now, now, id)
    return this.get(id)
  }
}
