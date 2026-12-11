import { randomUUID } from 'node:crypto'
import { BalanceAnchorSchema, type BalanceAnchor, type BalanceSource } from '@aide/shared'
import type { Db } from '../../db/open.js'

export interface NewBalanceAnchor {
  accountId: string
  date: string
  amountMinor: number
  source: BalanceSource
  importRunId?: string | null
}

const SELECT = `
  SELECT id, account_id AS accountId, date, amount_minor AS amountMinor, source, import_run_id AS importRunId,
         created_at AS createdAt
  FROM balance_anchors`

export class BalanceAnchorStore {
  constructor(private readonly db: Db) {}

  /**
   * Records an anchor. The same figure for the same day and source is kept once, so re-importing
   * a statement adds nothing; `created` says whether this call added it.
   */
  add(input: NewBalanceAnchor, now: string): { anchor: BalanceAnchor; created: boolean } {
    const { changes } = this.db
      .prepare(`
        INSERT INTO balance_anchors (id, account_id, date, amount_minor, source, import_run_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (account_id, date, source, amount_minor) DO NOTHING
      `)
      .run(randomUUID(), input.accountId, input.date, input.amountMinor, input.source, input.importRunId ?? null, now)
    const row = this.db
      .prepare(`${SELECT} WHERE account_id = ? AND date = ? AND source = ? AND amount_minor = ?`)
      .get(input.accountId, input.date, input.source, input.amountMinor)
    return { anchor: BalanceAnchorSchema.parse(row), created: changes > 0 }
  }

  /** A typed-in balance replaces any earlier typed-in figure for the same day. */
  setManual(accountId: string, date: string, amountMinor: number, now: string): BalanceAnchor {
    return this.db.transaction(() => {
      this.db.prepare(`DELETE FROM balance_anchors WHERE account_id = ? AND date = ? AND source = 'manual'`).run(accountId, date)
      return this.add({ accountId, date, amountMinor, source: 'manual' }, now).anchor
    })()
  }

  get(id: string): BalanceAnchor | undefined {
    const row = this.db.prepare(`${SELECT} WHERE id = ?`).get(id)
    return row === undefined ? undefined : BalanceAnchorSchema.parse(row)
  }

  /** Oldest first. */
  forAccount(accountId: string): BalanceAnchor[] {
    return this.db
      .prepare(`${SELECT} WHERE account_id = ? ORDER BY date, created_at, rowid`)
      .all(accountId)
      .map((row) => BalanceAnchorSchema.parse(row))
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM balance_anchors WHERE id = ?').run(id).changes > 0
  }
}
