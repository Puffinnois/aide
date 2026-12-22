import { randomUUID } from 'node:crypto'
import { FeedbackSchema, type Feedback } from '@aide/shared'
import type { Db } from '../../db/open.js'
import { json, page } from '../../money/stores/rows.js'

export type NewFeedback = Pick<Feedback, 'action'> & Partial<Omit<Feedback, 'id' | 'action' | 'createdAt'>>

const SELECT = `SELECT id, action, email_id AS emailId, contact_id AS contactId, sender, before, created_at AS createdAt FROM feedback`

function toFeedback(row: unknown): Feedback {
  const r = row as Record<string, string | null>
  return FeedbackSchema.parse({ ...r, before: json(r['before'] ?? null) })
}

/** Every correction the user made. Only added to: nothing here changes or removes a row. */
export class FeedbackStore {
  constructor(private readonly db: Db) {}

  add(input: NewFeedback, now: string): Feedback {
    const record = FeedbackSchema.parse({ emailId: null, contactId: null, sender: null, before: null, ...input, id: randomUUID(), createdAt: now })
    this.db
      .prepare('INSERT INTO feedback (id, action, email_id, contact_id, sender, before, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(record.id, record.action, record.emailId, record.contactId, record.sender, record.before && JSON.stringify(record.before), now)
    return record
  }

  /** Newest first. */
  list(paging: { limit?: number; offset?: number } = {}): Feedback[] {
    const { limit, offset } = page(paging)
    return this.db.prepare(`${SELECT} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`).all(limit, offset).map(toFeedback)
  }
}
