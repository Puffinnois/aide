import { randomUUID } from 'node:crypto'
import {
  AttachmentStatementSchema,
  EmailSchema,
  EmailSummarySchema,
  MAIL_CATEGORIES,
  MAIL_LIMITS,
  MailLinkSchema,
  TriageSchema,
  UNSORTED,
  type AttachmentStatement,
  type Email,
  type EmailSummary,
  type MailAddress,
  type MailCategory,
  type MailLink,
  type Sender,
  type Triage,
  type TriageGroup,
} from '@aide/shared'
import { z } from 'zod'
import type { Db } from '../../db/open.js'
import { json, page } from '../../money/stores/rows.js'
import { capBytes, clip, oneLine } from './text.js'

/** The headers triage stage 0 may read again later (spec §8.3). The others are not kept. */
export const TRIAGE_HEADERS = [
  'list-unsubscribe',
  'list-unsubscribe-post',
  'list-id',
  'list-post',
  'precedence',
  'auto-submitted',
  'x-auto-response-suppress',
  'feedback-id',
] as const
export type TriageHeader = (typeof TRIAGE_HEADERS)[number]
export type TriageHeaders = Partial<Record<TriageHeader, string>>
const TriageHeadersSchema = z.partialRecord(z.enum(TRIAGE_HEADERS), z.string())
const MAX_HEADER = 1000
/** The longest line a message may have: a longer Message-ID is not one. */
const MAX_MESSAGE_ID = 998

export interface NewAttachment {
  /** The IMAP body part, e.g. "2" or "1.3". */
  part: string | null
  name: string | null
  type: string
  size: number | null
  /** An image placed in the text. */
  inline?: boolean
  statement?: AttachmentStatement | null
}

/** A parsed message. Lengths need no care: the store cuts what is too long. Dates must be valid. */
export interface NewEmail {
  mailboxId: string
  uidValidity: number
  uid: number
  messageId: string | null
  from: MailAddress
  to?: readonly MailAddress[]
  cc?: readonly MailAddress[]
  subject: string
  sentAt: string | null
  receivedAt: string
  text: string
  /** The parser already cut the text. */
  textTruncated?: boolean
  /** The parser's choice of what a list row shows; the start of the text when it made none. */
  snippet?: string
  links?: readonly Omit<MailLink, 'host'>[]
  attachments?: readonly NewAttachment[]
  triageHeaders?: TriageHeaders
  triage?: Triage
}

export interface EmailFilter {
  group?: TriageGroup
  mailboxId?: string
  status?: 'open' | 'handled'
  /** An instant: received then or later. */
  since?: string
}

/** A place in the list, which nothing that is stored or changed later moves. */
export interface EmailPosition {
  receivedAt: string
  id: string
}

/** What triage needs of a stored message, to run again. */
export interface TriageInput {
  id: string
  mailboxId: string
  fromAddress: string | null
  headers: TriageHeaders
  triage: Triage
}

/** An attachment as the statement import reads it: where to fetch it on the server. */
export interface StatementRef {
  emailId: string
  mailboxId: string
  uidValidity: number
  uid: number
  index: number
  part: string | null
  name: string | null
  size: number | null
}

/** An attachment with what decides whether it is a statement to import. */
export interface AttachmentRecord {
  emailId: string
  mailboxId: string
  fromAddress: string | null
  index: number
  part: string | null
  name: string | null
  type: string
  size: number | null
  statement: AttachmentStatement | null
}

/** Some emails: these, those of a sender (a domain includes the domains under it), or every one. */
export type EmailScope = { id: string } | { ids: readonly string[] } | { sender: Sender } | 'all'

export interface EmailCounts {
  toRead: { important: number; unsorted: number }
  filtered: number
  categories: Record<MailCategory, number>
}

const HEAD = `
  e.id, e.mailbox_id AS mailboxId, e.from_name AS fromName, e.from_address AS fromAddress, e.subject, e.received_at AS receivedAt,
  e.snippet, e.triage_group AS triageGroup, e.triage_stage AS triageStage, e.triage_reason AS triageReason,
  e.triage_category AS triageCategory,
  CASE WHEN e.gone_at IS NOT NULL THEN 'gone' WHEN e.handled_at IS NOT NULL THEN 'handled' ELSE 'open' END AS status,
  (SELECT json_group_array(json_object('index', position, 'name', name, 'type', type, 'size', size,
            'inline', json(CASE inline WHEN 1 THEN 'true' ELSE 'false' END), 'statement',
            CASE WHEN statement_state IS NULL THEN NULL
                 ELSE json_object('state', statement_state, 'importRunId', import_run_id, 'error', statement_error) END) ORDER BY position)
   FROM email_attachments WHERE email_id = e.id) AS attachments`

const FULL = `
  ${HEAD}, e.message_id AS messageId, e.recipients_to AS recipientsTo, e.recipients_cc AS recipientsCc, e.sent_at AS sentAt,
  e.links, e.text_truncated AS textTruncated, e.text`

const TRIAGE_COLUMNS = `e.triage_group AS triageGroup, triage_stage AS triageStage, triage_reason AS triageReason, triage_category AS triageCategory`

type Row = Record<string, unknown>

const triageOf = (r: Row) => ({ group: r['triageGroup'], stage: r['triageStage'], reason: r['triageReason'], category: r['triageCategory'] })

function head(r: Row) {
  return {
    id: r['id'],
    mailboxId: r['mailboxId'],
    from: { name: r['fromName'], address: r['fromAddress'] },
    subject: r['subject'],
    receivedAt: r['receivedAt'],
    snippet: r['snippet'],
    attachments: json(r['attachments'] as string),
    triage: triageOf(r),
    status: r['status'],
  }
}

const toSummary = (row: unknown): EmailSummary => EmailSummarySchema.parse(head(row as Row))

function toEmail(row: unknown): Email {
  const r = row as Row
  return EmailSchema.parse({
    ...head(r),
    messageId: r['messageId'],
    to: json(r['recipientsTo'] as string),
    cc: json(r['recipientsCc'] as string),
    sentAt: r['sentAt'],
    text: r['text'],
    textTruncated: r['textTruncated'] === 1,
    links: json(r['links'] as string),
  })
}

function where(filter: EmailFilter): { sql: string; params: unknown[] } {
  const clauses = ['e.gone_at IS NULL']
  const params: unknown[] = []
  if (filter.group !== undefined) {
    clauses.push('e.triage_group = ?')
    params.push(filter.group)
  }
  if (filter.mailboxId !== undefined) {
    clauses.push('e.mailbox_id = ?')
    params.push(filter.mailboxId)
  }
  if (filter.since !== undefined) {
    clauses.push('e.received_at >= ?')
    params.push(instant(filter.since))
  }
  if (filter.status !== undefined) clauses.push(`e.handled_at IS ${filter.status === 'open' ? 'NULL' : 'NOT NULL'}`)
  return { sql: `WHERE ${clauses.join(' AND ')}`, params }
}

/** On `emails e`. */
function scope(of: EmailScope): { sql: string; params: unknown[] } {
  if (of === 'all') return { sql: 'TRUE', params: [] }
  if ('id' in of) return { sql: 'e.id = ?', params: [of.id] }
  if ('ids' in of) return { sql: 'e.id IN (SELECT value FROM json_each(?))', params: [JSON.stringify(of.ids)] }
  const { kind, value } = of.sender
  if (kind === 'address') return { sql: 'e.from_address = ?', params: [value] }
  // A dot before it: "notexample.org" is not under "example.org".
  return { sql: `(e.from_domain = ? OR substr(e.from_domain, -length(?)) = ?)`, params: [value, `.${value}`, `.${value}`] }
}

/** One spelling per instant, so they sort as text. Throws RangeError for a date that is not one. */
const instant = (s: string) => new Date(s).toISOString()

const address = (a: MailAddress): MailAddress => ({
  name: a.name === null ? null : clip(oneLine(a.name), MAIL_LIMITS.name) || null,
  address: a.address === null ? null : clip(oneLine(a.address), MAIL_LIMITS.address) || null,
})

const recipients = (list: readonly MailAddress[] = []) => JSON.stringify(list.slice(0, MAIL_LIMITS.recipients).map(address))

/** What follows the last @, or null for something that is not an address. */
export function domainOf(value: string | null): string | null {
  const domain = value === null || !value.includes('@') ? '' : value.slice(value.lastIndexOf('@') + 1)
  return domain || null
}

/** Only links the contract takes: a "javascript:" or malformed one is dropped, not stored. */
function links(list: readonly Omit<MailLink, 'host'>[] = []): string {
  const kept: MailLink[] = []
  for (const link of list) {
    if (kept.length === MAIL_LIMITS.links) break
    const label = link.label === null ? null : clip(oneLine(link.label), MAIL_LIMITS.linkLabel) || null
    const parsed = MailLinkSchema.safeParse({ label, url: link.url, host: URL.parse(link.url)?.hostname, ...(link.mismatch === true && { mismatch: true }) })
    if (parsed.success) kept.push(parsed.data)
  }
  return JSON.stringify(kept)
}

function headers(input: TriageHeaders = {}): string {
  const kept: TriageHeaders = {}
  for (const name of TRIAGE_HEADERS) {
    const value = input[name]
    if (value !== undefined) kept[name] = clip(value, MAX_HEADER)
  }
  return JSON.stringify(kept)
}

/**
 * Emails, with their triage result and attachments. What a sender controls (names, subject,
 * text, links, attachment names) is cut to MAIL_LIMITS here, so no message is too odd to store
 * or, once stored, to read back.
 */
export class EmailStore {
  constructor(private readonly db: Db) {}

  /** Throws a SQLite constraint error if this UID is already stored. Returns the new id. */
  insert(input: NewEmail, now: string): string {
    const id = randomUUID()
    const text = capBytes(input.text, MAIL_LIMITS.textBytes)
    const from = address(input.from)
    const fromAddress = from.address?.toLowerCase() ?? null
    const messageId = input.messageId?.trim() ?? ''
    const triage = TriageSchema.parse(input.triage ?? UNSORTED)
    this.db.transaction(() => {
      this.db
        .prepare(`
          INSERT INTO emails (id, mailbox_id, uid_validity, uid, message_id, from_name, from_address, from_domain, recipients_to,
                              recipients_cc, subject, sent_at, received_at, snippet, links, triage_headers, triage_group,
                              triage_stage, triage_reason, triage_category, created_at, text_truncated, text)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          id,
          input.mailboxId,
          input.uidValidity,
          input.uid,
          messageId === '' || messageId.length > MAX_MESSAGE_ID ? null : messageId,
          from.name,
          fromAddress,
          domainOf(fromAddress),
          recipients(input.to),
          recipients(input.cc),
          clip(oneLine(input.subject), MAIL_LIMITS.subject),
          input.sentAt === null ? null : instant(input.sentAt),
          instant(input.receivedAt),
          // The start is enough: collapsing the spaces of a whole message for one row is a waste.
          clip(oneLine((input.snippet ?? text.text).slice(0, MAIL_LIMITS.snippet * 10)), MAIL_LIMITS.snippet),
          links(input.links),
          headers(input.triageHeaders),
          triage.group,
          triage.stage,
          triage.reason,
          triage.category,
          now,
          text.cut || input.textTruncated === true ? 1 : 0,
          text.text,
        )
      const attach = this.db.prepare(`
        INSERT INTO email_attachments (email_id, position, part, name, type, size, inline, statement_state, import_run_id, statement_error)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      input.attachments?.slice(0, MAIL_LIMITS.attachments).forEach((a, index) => {
        const name = a.name === null ? null : clip(oneLine(a.name), MAIL_LIMITS.attachmentName) || null
        const s = a.statement ?? null
        attach.run(id, index, a.part, name, clip(a.type.toLowerCase(), 127), a.size, a.inline === true ? 1 : 0, s?.state ?? null, s?.importRunId ?? null, s?.error ?? null)
      })
    })()
    return id
  }

  get(id: string): Email | undefined {
    const row = this.db.prepare(`SELECT ${FULL} FROM emails e WHERE e.id = ?`).get(id)
    return row === undefined ? undefined : toEmail(row)
  }

  /** The email as a list shows it, gone or not. */
  summary(id: string): EmailSummary | undefined {
    const row = this.db.prepare(`SELECT ${HEAD} FROM emails e WHERE e.id = ?`).get(id)
    return row === undefined ? undefined : toSummary(row)
  }

  /** Newest first, without the text, from the start or after a place. Emails gone from the server are left out. */
  list(filter: EmailFilter = {}, { limit, after }: { limit?: number; after?: EmailPosition | undefined } = {}): EmailSummary[] {
    const { sql, params } = where(filter)
    return this.db
      .prepare(`SELECT ${HEAD} FROM emails e ${sql} ${after === undefined ? '' : 'AND (e.received_at, e.id) < (?, ?)'} ORDER BY e.received_at DESC, e.id DESC LIMIT ?`)
      .all(...params, ...(after === undefined ? [] : [instant(after.receivedAt), after.id]), page(limit === undefined ? {} : { limit }).limit)
      .map(toSummary)
  }

  count(filter: EmailFilter = {}): number {
    const { sql, params } = where(filter)
    return this.db.prepare(`SELECT count(*) FROM emails e ${sql}`).pluck().get(...params) as number
  }

  /** The figures of the overview. `since` bounds the filtered mail and the categories, not what is to read. */
  counts(since: string): EmailCounts {
    const from = instant(since)
    const categories = Object.fromEntries(MAIL_CATEGORIES.map((c) => [c, 0])) as Record<MailCategory, number>
    const rows = this.db
      .prepare(`SELECT triage_category AS c, count(*) AS n FROM emails WHERE gone_at IS NULL AND received_at >= ? AND triage_category IS NOT NULL GROUP BY 1`)
      .all(from) as { c: string; n: number }[]
    for (const { c, n } of rows) if (Object.hasOwn(categories, c)) categories[c as MailCategory] = n
    return {
      toRead: { important: this.count({ group: 'important', status: 'open' }), unsorted: this.count({ group: 'unsorted', status: 'open' }) },
      filtered: this.count({ group: 'filtered', since }),
      categories,
    }
  }

  // Sync

  /** The UIDs stored under this UID validity, gone ones included, lowest first. */
  uids(mailboxId: string, uidValidity: number): number[] {
    return this.db
      .prepare('SELECT uid FROM emails WHERE mailbox_id = ? AND uid_validity = ? ORDER BY uid')
      .pluck()
      .all(mailboxId, uidValidity) as number[]
  }

  /** The same without the gone ones. */
  liveUids(mailboxId: string, uidValidity: number): number[] {
    return this.db
      .prepare('SELECT uid FROM emails WHERE mailbox_id = ? AND uid_validity = ? AND gone_at IS NULL ORDER BY uid')
      .pluck()
      .all(mailboxId, uidValidity) as number[]
  }

  /** Whether some emails still have the UIDs of another UID validity. */
  hasUnmatched(mailboxId: string, uidValidity: number): boolean {
    return this.db.prepare('SELECT 1 FROM emails WHERE mailbox_id = ? AND uid_validity <> ? LIMIT 1').get(mailboxId, uidValidity) !== undefined
  }

  /**
   * After the server changed its UID validity: the stored email that is this message, by
   * Message-ID and Date header. One already moved to the new UIDs is not returned, so two copies
   * in the inbox stay two. Of several, one still in the inbox comes before one that had left it.
   */
  findMoved(mailboxId: string, message: { messageId: string; sentAt: string | null }, uidValidity: number): string | undefined {
    return this.db
      .prepare(`
        SELECT id FROM emails WHERE mailbox_id = ? AND message_id = ? AND sent_at IS ? AND uid_validity <> ?
        ORDER BY gone_at IS NOT NULL, rowid LIMIT 1
      `)
      .pluck()
      .get(mailboxId, message.messageId.trim(), message.sentAt === null ? null : instant(message.sentAt), uidValidity) as string | undefined
  }

  /**
   * The same for a message with no Message-ID: the sender's address, the subject and the Date
   * header must all be equal, on a stored email that has no Message-ID either. With no Date header,
   * the time the server received it must be equal; with one, it only chooses among several.
   */
  findMovedWithoutId(
    mailboxId: string,
    message: { from: MailAddress; subject: string; sentAt: string | null; receivedAt: string },
    uidValidity: number,
  ): string | undefined {
    const received = instant(message.receivedAt)
    return this.db
      .prepare(`
        SELECT id FROM emails WHERE mailbox_id = ? AND message_id IS NULL AND from_address IS ? AND subject = ? AND sent_at IS ?
          AND uid_validity <> ? AND (sent_at IS NOT NULL OR received_at = ?)
        ORDER BY gone_at IS NOT NULL, received_at <> ?, rowid LIMIT 1
      `)
      .pluck()
      .get(
        mailboxId,
        address(message.from).address?.toLowerCase() ?? null,
        clip(oneLine(message.subject), MAIL_LIMITS.subject),
        message.sentAt === null ? null : instant(message.sentAt),
        uidValidity,
        received,
        received,
      ) as string | undefined
  }

  /** Gives a stored email its new UID. It is in the inbox, so no longer gone. */
  move(id: string, at: { uidValidity: number; uid: number }): void {
    this.db.prepare('UPDATE emails SET uid_validity = ?, uid = ?, gone_at = NULL WHERE id = ?').run(at.uidValidity, at.uid, id)
  }

  /** Marks messages no longer in the inbox. Returns how many were not already. */
  markGone(mailboxId: string, uidValidity: number, uids: readonly number[], now: string): number {
    return this.db
      .prepare(`
        UPDATE emails SET gone_at = ? WHERE mailbox_id = ? AND uid_validity = ? AND gone_at IS NULL
          AND uid IN (SELECT value FROM json_each(?))
      `)
      .run(now, mailboxId, uidValidity, JSON.stringify(uids)).changes
  }

  /**
   * Ends a re-read after a change of UID validity: what was not found again, and was received
   * since the start of what is read, has left the inbox. Returns how many were not already gone.
   */
  markUnmatchedGone(mailboxId: string, uidValidity: number, since: string, now: string): number {
    return this.db
      .prepare('UPDATE emails SET gone_at = ? WHERE mailbox_id = ? AND uid_validity <> ? AND received_at >= ? AND gone_at IS NULL')
      .run(now, mailboxId, uidValidity, instant(since)).changes
  }

  /** The server has these in the inbox: those marked gone are back. Returns how many were. */
  markPresent(mailboxId: string, uidValidity: number, uids: readonly number[]): number {
    return this.db
      .prepare(`
        UPDATE emails SET gone_at = NULL WHERE mailbox_id = ? AND uid_validity = ? AND gone_at IS NOT NULL
          AND uid IN (SELECT value FROM json_each(?))
      `)
      .run(mailboxId, uidValidity, JSON.stringify(uids)).changes
  }

  // What the user and triage change

  /** Idempotent: the first time stays. */
  setHandled(id: string, handled: boolean, now: string): boolean {
    return this.db.prepare('UPDATE emails SET handled_at = CASE WHEN ? THEN coalesce(handled_at, ?) END WHERE id = ?').run(handled ? 1 : 0, now, id).changes > 0
  }

  setTriage(id: string, triage: Triage): boolean {
    return this.setTriages([{ id, triage }]) > 0
  }

  /** Returns how many of these emails there are. Not a transaction of its own. */
  setTriages(changes: readonly { id: string; triage: Triage }[]): number {
    const update = this.db.prepare('UPDATE emails SET triage_group = ?, triage_stage = ?, triage_reason = ?, triage_category = ? WHERE id = ?')
    let count = 0
    for (const { id, triage } of changes) {
      const t = TriageSchema.parse(triage)
      count += update.run(t.group, t.stage, t.reason, t.category, id).changes
    }
    return count
  }

  /** What triage reads of these emails. */
  triageInputs(of: EmailScope): TriageInput[] {
    const { sql, params } = scope(of)
    return (
      this.db
        .prepare(`SELECT e.id, e.mailbox_id AS mailboxId, e.from_address AS fromAddress, e.triage_headers AS headers, ${TRIAGE_COLUMNS} FROM emails e WHERE ${sql}`)
        .all(...params) as Row[]
    ).map((r) => ({
      id: r['id'] as string,
      mailboxId: r['mailboxId'] as string,
      fromAddress: r['fromAddress'] as string | null,
      headers: TriageHeadersSchema.parse(json(r['headers'] as string)),
      triage: TriageSchema.parse(triageOf(r)),
    }))
  }

  // Statement attachments

  /** The attachments of these emails, in order. */
  attachments(of: EmailScope): AttachmentRecord[] {
    const { sql, params } = scope(of)
    return (
      this.db
        .prepare(`
          SELECT a.email_id AS emailId, e.mailbox_id AS mailboxId, e.from_address AS fromAddress, a.position, a.part, a.name, a.type, a.size,
                 a.statement_state AS state, a.import_run_id AS importRunId, a.statement_error AS error
          FROM email_attachments a JOIN emails e ON e.id = a.email_id WHERE ${sql} ORDER BY a.email_id, a.position
        `)
        .all(...params) as Row[]
    ).map(({ position, state, importRunId, error, ...rest }) => ({
      ...(rest as Omit<AttachmentRecord, 'index' | 'statement'>),
      index: position as number,
      statement: state === null ? null : AttachmentStatementSchema.parse({ state, importRunId, error }),
    }))
  }

  setStatement(emailId: string, index: number, statement: AttachmentStatement | null): boolean {
    return (
      this.db
        .prepare('UPDATE email_attachments SET statement_state = ?, import_run_id = ?, statement_error = ? WHERE email_id = ? AND position = ?')
        .run(statement?.state ?? null, statement?.importRunId ?? null, statement?.error ?? null, emailId, index).changes > 0
    )
  }

  /** Where one attachment is on the server. */
  statementRef(emailId: string, index: number): StatementRef | undefined {
    return this.refs('a.email_id = ? AND a.position = ?', emailId, index)[0]
  }

  /** Statements from bank senders still to import, oldest first: a stop in between loses none. */
  pendingStatements(mailboxId: string): StatementRef[] {
    return this.refs(`a.statement_state = 'pending' AND e.gone_at IS NULL AND e.mailbox_id = ?`, mailboxId)
  }

  /** Statements read once, that wait for the user's answer. */
  waitingStatements(): StatementRef[] {
    return this.refs(`a.statement_state = 'needs-answer' AND e.gone_at IS NULL`)
  }

  /** The import was undone: its attachments are offered again. Returns their mailboxes. */
  offerAgain(importRunId: string): string[] {
    const mailboxIds = this.db
      .prepare('SELECT DISTINCT e.mailbox_id FROM email_attachments a JOIN emails e ON e.id = a.email_id WHERE a.import_run_id = ?')
      .pluck()
      .all(importRunId) as string[]
    this.db.prepare(`UPDATE email_attachments SET statement_state = 'offered', import_run_id = NULL, statement_error = NULL WHERE import_run_id = ?`).run(importRunId)
    return mailboxIds
  }

  private refs(condition: string, ...params: unknown[]): StatementRef[] {
    return this.db
      .prepare(`
        SELECT a.email_id AS emailId, e.mailbox_id AS mailboxId, e.uid_validity AS uidValidity, e.uid, a.position AS "index", a.part, a.name, a.size
        FROM email_attachments a JOIN emails e ON e.id = a.email_id WHERE ${condition} ORDER BY e.received_at, a.position
      `)
      .all(...params) as StatementRef[]
  }

  /**
   * The email each import run came from, for the import history. Runs from elsewhere are absent,
   * also when an email had the same file. Of several emails with it, the first received.
   */
  sourcesOf(importRunIds: readonly string[]): { importRunId: string; emailId: string; from: MailAddress }[] {
    const rows = this.db
      .prepare(`
        SELECT a.import_run_id AS importRunId, e.id AS emailId, e.from_name AS name, e.from_address AS address
        FROM email_attachments a JOIN emails e ON e.id = a.email_id JOIN import_runs r ON r.id = a.import_run_id
        WHERE r.id IN (SELECT value FROM json_each(?)) AND r.source = 'email'
        ORDER BY e.received_at, e.rowid, a.position
      `)
      .all(JSON.stringify(importRunIds)) as { importRunId: string; emailId: string; name: string | null; address: string | null }[]
    const first = rows.filter((r, i) => rows.findIndex((x) => x.importRunId === r.importRunId) === i)
    return first.map(({ name, address, ...ids }) => ({ ...ids, from: { name, address } }))
  }
}
