import { randomUUID } from 'node:crypto'
import { MailboxSummarySchema, type Mailbox, type MailboxStatus, type MailboxSummary } from '@aide/shared'
import type { Db } from '../../db/open.js'

export type NewMailbox = Pick<Mailbox, 'provider' | 'address' | 'signInMode' | 'host' | 'port' | 'security' | 'backfillDays'>
/** Fields left out, or undefined, are kept as they are. */
export type MailboxChanges = { [K in 'host' | 'port' | 'security' | 'backfillDays']?: Mailbox[K] | undefined }

/** Where sync got to in the inbox. Core only: the interface sees the status. */
export interface MailboxCursor {
  uidValidity: number
  /** The highest UID seen; 0 when the inbox was empty. */
  lastUid: number
}

const SELECT = `
  SELECT m.id, m.provider, m.address, m.sign_in_mode AS signInMode, m.host, m.port, m.security, m.backfill_days AS backfillDays,
         m.state, m.error, m.retry_at AS retryAt, m.progress_done AS progressDone, m.progress_total AS progressTotal,
         m.last_synced_at AS lastSyncedAt, m.created_at AS createdAt, m.updated_at AS updatedAt,
         (SELECT count(*) FROM emails WHERE mailbox_id = m.id) AS emailCount,
         (SELECT max(received_at) FROM emails WHERE mailbox_id = m.id) AS lastEmailAt
  FROM mailboxes m`

function toMailbox(row: unknown): MailboxSummary {
  const { state, error, retryAt, progressDone, progressTotal, lastSyncedAt, ...rest } = row as Record<string, unknown>
  const status = {
    state,
    lastSyncedAt,
    ...(state === 'syncing' && { progress: progressTotal === null ? null : { done: progressDone, total: progressTotal } }),
    ...(state === 'sign-in-needed' && { error }),
    ...(state === 'cannot-connect' && { error, retryAt }),
  }
  return MailboxSummarySchema.parse({ ...rest, status })
}

/** Mailboxes with their sync state and cursor. A password or token is never here: see SecretStore. */
export class MailboxStore {
  constructor(private readonly db: Db) {}

  /** Starts as `syncing`. Throws a SQLite constraint error if the address is already added. */
  create(input: NewMailbox, now: string): MailboxSummary {
    const id = randomUUID()
    this.db
      .prepare(`
        INSERT INTO mailboxes (id, provider, address, sign_in_mode, host, port, security, backfill_days, state, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'syncing', ?, ?)
      `)
      .run(id, input.provider, input.address, input.signInMode, input.host, input.port, input.security, input.backfillDays, now, now)
    return this.get(id) as MailboxSummary
  }

  get(id: string): MailboxSummary | undefined {
    const row = this.db.prepare(`${SELECT} WHERE m.id = ?`).get(id)
    return row === undefined ? undefined : toMailbox(row)
  }

  findByAddress(address: string): MailboxSummary | undefined {
    const row = this.db.prepare(`${SELECT} WHERE m.address = ? COLLATE NOCASE`).get(address)
    return row === undefined ? undefined : toMailbox(row)
  }

  /** In the order they were added. */
  list(): MailboxSummary[] {
    return this.db.prepare(`${SELECT} ORDER BY m.created_at, m.rowid`).all().map(toMailbox)
  }

  count(): number {
    return this.db.prepare('SELECT count(*) FROM mailboxes').pluck().get() as number
  }

  /** The user's changes. With none, only `updatedAt` moves: a new password is kept elsewhere. */
  update(id: string, { host, port, security, backfillDays }: MailboxChanges, now: string): MailboxSummary | undefined {
    this.db
      .prepare(`
        UPDATE mailboxes SET host = coalesce(?, host), port = coalesce(?, port), security = coalesce(?, security),
          backfill_days = coalesce(?, backfill_days), updated_at = ? WHERE id = ?
      `)
      .run(host ?? null, port ?? null, security ?? null, backfillDays ?? null, now, id)
    return this.get(id)
  }

  /** Sync bookkeeping, not an edit: `updatedAt` is left alone. */
  setStatus(id: string, status: MailboxStatus): MailboxSummary | undefined {
    const progress = status.state === 'syncing' ? status.progress : null
    this.db
      .prepare(`
        UPDATE mailboxes SET state = ?, error = ?, retry_at = ?, progress_done = ?, progress_total = ?, last_synced_at = ? WHERE id = ?
      `)
      .run(
        status.state,
        'error' in status ? status.error : null,
        status.state === 'cannot-connect' ? status.retryAt : null,
        progress?.done ?? null,
        progress?.total ?? null,
        status.lastSyncedAt,
        id,
      )
    return this.get(id)
  }

  /** Undefined until the inbox was opened once (or when the mailbox does not exist). */
  cursor(id: string): MailboxCursor | undefined {
    return this.db
      .prepare('SELECT uid_validity AS uidValidity, last_uid AS lastUid FROM mailboxes WHERE id = ? AND uid_validity IS NOT NULL')
      .get(id) as MailboxCursor | undefined
  }

  setCursor(id: string, cursor: MailboxCursor): void {
    this.db.prepare('UPDATE mailboxes SET uid_validity = ?, last_uid = ? WHERE id = ?').run(cursor.uidValidity, cursor.lastUid, id)
  }

  /** When the first read ended; null while it is under way. */
  backfilledAt(id: string): string | null {
    return (this.db.prepare('SELECT backfilled_at FROM mailboxes WHERE id = ?').pluck().get(id) as string | null | undefined) ?? null
  }

  /** null starts the first read over, after a change of UID validity. */
  setBackfilled(id: string, at: string | null): void {
    this.db.prepare('UPDATE mailboxes SET backfilled_at = ? WHERE id = ?').run(at, id)
  }

  /**
   * Removes the mailbox with its emails, its cursor and its secrets. Contacts, feedback and
   * imported transactions stay. Returns how many emails went, or undefined if it does not exist.
   */
  delete(id: string): { emailsDeleted: number } | undefined {
    return this.db.transaction(() => {
      const emailsDeleted = this.db.prepare('SELECT count(*) FROM emails WHERE mailbox_id = ?').pluck().get(id) as number
      return this.db.prepare('DELETE FROM mailboxes WHERE id = ?').run(id).changes > 0 ? { emailsDeleted } : undefined
    })()
  }
}
