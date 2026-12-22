// Bank statements attached to emails (spec §7.1 item 3): which attachment is one, fetching it, and
// handing its bytes to the importer as the watched folder does.
//
// The state of an attachment (`statement`; null: a name and nothing more, never fetched):
//
//   stored      from a bank          pending, or failed (file-too-large) when it is listed as too large
//               from anyone else     offered
//   pending     imported             imported, with its run
//               same bytes in Aide   imported, with the run that brought them
//               import undone before offered: only a click brings it back
//               unknown columns, or a question                needs-answer
//               refused              failed, with the importer's code or one of STATEMENT_ERRORS
//               not fetched          pending: tried again when the mailbox is next up to date, and
//                                    failed (download-failed) after MAX_TRIES
//               no longer a bank     offered
//   offered, failed, dismissed   a click   imported, needs-answer or failed; offered when not fetched
//   needs-answer  the answers, a profile saved, or the same bytes imported elsewhere    imported
//   imported    undone               offered
//   any but imported   "Not now", "Skip this file"   dismissed; a click still imports it
//
// Only `pending` moves by itself, and only the storing of a new email sets it.
//
// The import and the attachment's new state are one database transaction: a stop leaves a
// statement either pending or imported. The bytes are never written: those of a statement that
// waits for an answer stay in memory (WAITING_BYTES at most), and are fetched again when needed.
import { createHash } from 'node:crypto'
import type { AttachmentStatement, CoreEvent, CsvPreviewRequest, CsvPreviewResult, ImportAnswers, ImportResult, MailboxErrorCode, StatementError } from '@aide/shared'
import type { Db } from '../../db/open.js'
import { MAX_STATEMENT_BYTES } from '../../money/parsers/common.js'
import type { MoneyService, ResolveReason } from '../../money/service.js'
import { MailConnectorError } from '../connector/index.js'
import type { AttachmentRecord, EmailScope, MailStores, StatementRef } from '../stores/index.js'
import type { MailSync } from '../sync/index.js'
import { isOverLimit, labelOf, looksLikeStatementFile } from './candidate.js'

const MAX_TRIES = 3
const WAITING_BYTES = 2 * MAX_STATEMENT_BYTES

export type StatementRefusal =
  | { ok: false; reason: 'not-found' }
  /** Not an attachment that may be a statement, or already imported. */
  | { ok: false; reason: 'not-allowed' }
  /** The email is no longer in the inbox, so its attachment cannot be fetched. */
  | { ok: false; reason: 'gone' }
  /** Nothing was fetched and nothing changed: it can be asked again. `code` says why. */
  | { ok: false; reason: 'unavailable'; code: MailboxErrorCode }
  /** The attachment is now `failed` with this error. */
  | { ok: false; reason: 'refused'; error: StatementError }

export interface StatementsDeps {
  db: Db
  emails: MailStores['emails']
  money: Pick<MoneyService, 'importFile' | 'importOf' | 'wasUndone' | 'stillNeedsProfile' | 'previewCsv' | 'stores'>
  withConnection: MailSync['withConnection']
  isBank: (address: string | null) => boolean
  emit: (event: CoreEvent) => void
  log: (line: string) => void
}

interface File {
  bytes: Uint8Array
  hash: string
}

type Fetched = ({ ok: true } & File) | Extract<StatementRefusal, { reason: 'not-found' | 'gone' | 'refused' }> | (Extract<StatementRefusal, { reason: 'unavailable' }> & { tried: boolean })

const unavailable = (code: MailboxErrorCode, tried: boolean) => ({ ok: false, reason: 'unavailable', code, tried }) as const
const keyOf = ({ emailId, index }: Pick<StatementRef, 'emailId' | 'index'>) => `${emailId}:${index}`
const state = (s: AttachmentStatement['state'], importRunId: string | null = null): AttachmentStatement => ({ state: s, importRunId, error: null })
const failed = (error: string, importRunId: string | null = null): AttachmentStatement => ({ state: 'failed', importRunId, error })

export class Statements {
  /** One thing at a time per mailbox, in the order asked. */
  private readonly queues = new Map<string, Promise<unknown>>()
  /** Mailboxes whose pending statements are already queued. */
  private readonly queued = new Set<string>()
  /** Failed fetches of pending statements. Not kept over a restart, which is a reason to try again. */
  private readonly tries = new Map<string, number>()
  /** Of statements waiting for an answer, the oldest first. */
  private readonly waiting = new Map<string, File & { mailboxId: string }>()
  private stopped = false

  constructor(private readonly deps: StatementsDeps) {}

  /** Resolves once nothing runs. The sync must be stopped too: it ends a fetch under way. */
  async stop(): Promise<void> {
    this.stopped = true
    await Promise.all(this.queues.values())
    this.waiting.clear()
  }

  /**
   * Marks the attachments that may be statements, in the caller's transaction. `isNew`: just
   * stored, so a bank's are to import. For stored emails whose sender's rules changed, a bank's
   * are offered and no more: importing old mail takes a click. Returns the mailboxes changed.
   */
  mark(of: EmailScope, isNew: boolean): string[] {
    const { emails, isBank } = this.deps
    const mailboxIds = new Set<string>()
    for (const a of emails.attachments(of)) {
      const next = this.marked(a, isBank(a.fromAddress), isNew)
      if (next === undefined) continue
      emails.setStatement(a.emailId, a.index, next)
      mailboxIds.add(a.mailboxId)
    }
    return [...mailboxIds]
  }

  private marked(a: AttachmentRecord, fromBank: boolean, isNew: boolean): AttachmentStatement | undefined {
    if (a.statement !== null) return a.statement.state === 'pending' && !fromBank ? state('offered') : undefined
    if (!looksLikeStatementFile(a, fromBank)) return undefined
    // From anyone else, a large file is not worth a word.
    if (isOverLimit(a.size)) return fromBank ? failed('file-too-large') : undefined
    return state(fromBank && isNew ? 'pending' : 'offered')
  }

  /** Imports what a mailbox has pending, as soon as its connection is free. */
  resume(mailboxId: string): void {
    if (this.stopped || this.queued.has(mailboxId) || this.deps.emails.pendingStatements(mailboxId).length === 0) return
    this.queued.add(mailboxId)
    void this.enqueue(mailboxId, async () => {
      this.queued.delete(mailboxId)
      for (const ref of this.deps.emails.pendingStatements(mailboxId)) {
        if (this.stopped || !(await this.importPending(ref))) return
      }
    }).catch((error: unknown) => this.log(`import stopped (${error instanceof Error ? error.name : 'error'})`))
  }

  /**
   * Imports a statement because the user asked, with their answers if it needed any. When the same
   * bytes are in Aide already, the result is the run that brought them, with no account.
   */
  import(emailId: string, index: number, answers?: ImportAnswers): Promise<{ ok: true; value: ImportResult } | StatementRefusal> {
    return this.asked(emailId, index, async (ref, file) => {
      const current = this.stateOf(ref)
      if (current === undefined) return { ok: false, reason: 'not-found' }
      if (!this.mayImport(current)) return { ok: false, reason: 'not-allowed' }
      const known = answers === undefined ? this.deps.money.importOf(file.hash) : undefined
      if (known === undefined) return { ok: true, value: this.take(ref, file, answers) }
      this.set(ref, state('imported', known.id))
      return { ok: true, value: { status: 'imported', run: known, accounts: [], conflicts: [], warnings: known.warnings, bankProfileId: known.bankProfileId } }
    })
  }

  /** Reads a statement with a profile being edited. Nothing is written. */
  preview(emailId: string, index: number, request: CsvPreviewRequest): Promise<{ ok: true; value: CsvPreviewResult } | StatementRefusal> {
    return this.asked(emailId, index, async (ref, file) => {
      if (this.stateOf(ref)?.state === 'needs-answer') this.keep(ref, file)
      return { ok: true, value: this.deps.money.previewCsv(file.bytes, request) }
    })
  }

  /** "Not now", or "Skip this file". */
  dismiss(emailId: string, index: number): { ok: true } | Extract<StatementRefusal, { reason: 'not-found' | 'not-allowed' }> {
    const ref = this.deps.emails.statementRef(emailId, index)
    if (ref === undefined) return { ok: false, reason: 'not-found' }
    const current = this.stateOf(ref)
    if (current == null || current.state === 'imported') return { ok: false, reason: 'not-allowed' }
    if (current.state !== 'dismissed') this.set(ref, state('dismissed', current.importRunId))
    return { ok: true }
  }

  /** A profile was saved, or a file imported some other way: what waits for an answer may not need it any more. */
  retryWaiting(reason: ResolveReason): void {
    if (this.stopped) return
    for (const ref of this.deps.emails.waitingStatements()) {
      // Later: this can be called in the middle of an import.
      void this.enqueue(ref.mailboxId, async () => {
        const current = this.stateOf(ref)
        if (this.stopped || current?.state !== 'needs-answer') return
        const run = current.importRunId === null ? undefined : this.deps.money.stores.importRuns.get(current.importRunId)
        const known = this.knownRun(this.waiting.get(keyOf(ref))?.hash ?? run?.fileHash ?? null)
        if (known !== undefined) return this.set(ref, state('imported', known))
        if (reason !== 'profiles' || run?.status !== 'needs-profile') return
        const file = await this.fetch(ref)
        if (file.ok && !this.stopped && this.stateOf(ref)?.state === 'needs-answer') this.take(ref, file)
      }).catch((error: unknown) => this.log(`retry stopped (${error instanceof Error ? error.name : 'error'})`))
    }
  }

  importUndone(importRunId: string): void {
    const mailboxIds = this.deps.emails.offerAgain(importRunId)
    if (mailboxIds.length > 0) this.deps.emit({ type: 'mail.changed', mailboxIds })
  }

  /** Its mail is deleted: nothing of it stays in memory. */
  forgetMailbox(mailboxId: string): void {
    for (const [key, w] of this.waiting) if (w.mailboxId === mailboxId) this.waiting.delete(key)
  }

  // One statement

  /** False when the mailbox cannot be reached now: the others would fare no better. */
  private async importPending(ref: StatementRef): Promise<boolean> {
    const isPending = () => this.stateOf(ref)?.state === 'pending'
    if (!isPending()) return true
    if (!this.isStillFromBank(ref)) {
      this.set(ref, state('offered'))
      return true
    }
    const file = await this.fetch(ref)
    // The user may have acted on it meanwhile.
    if (this.stopped || !isPending()) return !this.stopped
    if (!file.ok) {
      if (file.reason === 'refused') this.set(ref, failed(file.error))
      if (file.reason !== 'unavailable') return true
      if (!file.tried) return false
      this.countTry(ref)
      return true
    }
    const known = this.knownRun(file.hash)
    if (known !== undefined) {
      this.log('already imported')
      this.set(ref, state('imported', known))
    } else if (this.deps.money.wasUndone(file.hash)) this.set(ref, state('offered'))
    else {
      try {
        this.take(ref, file)
      } catch (error) {
        // The database, not the file.
        this.log(`import failed (${error instanceof Error ? error.name : 'error'})`)
        this.countTry(ref)
      }
    }
    return true
  }

  private countTry(ref: StatementRef): void {
    const count = (this.tries.get(keyOf(ref)) ?? 0) + 1
    this.tries.set(keyOf(ref), count)
    if (count < MAX_TRIES) return
    this.tries.delete(keyOf(ref))
    this.log('given up: not fetched')
    this.set(ref, failed('download-failed'))
  }

  private async asked<T>(emailId: string, index: number, act: (ref: StatementRef, file: File) => Promise<{ ok: true; value: T } | StatementRefusal>): Promise<{ ok: true; value: T } | StatementRefusal> {
    const ref = this.deps.emails.statementRef(emailId, index)
    if (ref === undefined) return { ok: false, reason: 'not-found' }
    return this.enqueue(ref.mailboxId, async (): Promise<{ ok: true; value: T } | StatementRefusal> => {
      if (this.stopped) return { ok: false, reason: 'unavailable', code: 'unreachable' }
      const current = this.stateOf(ref)
      if (current === undefined) return { ok: false, reason: 'not-found' }
      if (!this.mayImport(current)) return { ok: false, reason: 'not-allowed' }
      const file = await this.fetch(ref)
      if (this.stopped) return { ok: false, reason: 'unavailable', code: 'unreachable' }
      if (file.ok) return act(ref, file)
      if (file.reason === 'unavailable') return { ok: false, reason: 'unavailable', code: file.code }
      if (file.reason === 'refused' && this.stateOf(ref) != null) this.set(ref, failed(file.error))
      return file
    })
  }

  /** Whatever the user asks, only a statement is fetched, and never one whose import is still there. */
  private mayImport(current: AttachmentStatement | null): boolean {
    if (current === null) return false
    if (current.state !== 'imported' || current.importRunId === null) return true
    return this.deps.money.stores.importRuns.get(current.importRunId)?.accountIds.length === 0
  }

  /** The importer's answer, and the attachment's state with it. Throws when the database fails. */
  private take(ref: StatementRef, file: File, answers?: ImportAnswers): ImportResult {
    const { db, money, emails } = this.deps
    const filename = labelOf(ref.name)
    const result = db.transaction(() => {
      // Asking about the same columns twice would write a second run for one question.
      const known = answers === undefined ? money.stillNeedsProfile(file.bytes, file.hash) : undefined
      const outcome = known ?? money.importFile(file.bytes, { source: 'email', ...(filename !== undefined && { filename }), ...(answers !== undefined && { answers }) })
      const next = settled(outcome)
      // Answers that do not fit are the answers' fault: the question stays.
      if (outcome.status !== 'failed' || answers === undefined) emails.setStatement(ref.emailId, ref.index, next)
      return outcome
    })()
    this.tries.delete(keyOf(ref))
    if (this.stateOf(ref)?.state === 'needs-answer') this.keep(ref, file)
    else this.waiting.delete(keyOf(ref))
    this.log(result.status === 'imported' ? `imported (${result.run.newCount} new)` : result.status === 'failed' ? `refused (${result.error.code})` : `waiting (${result.status})`)
    this.deps.emit({ type: 'mail.changed', mailboxIds: [ref.mailboxId] })
    return result
  }

  private async fetch(ref: StatementRef): Promise<Fetched> {
    const kept = this.waiting.get(keyOf(ref))
    if (kept !== undefined) return { ok: true, bytes: kept.bytes, hash: kept.hash }
    if (isOverLimit(ref.size)) return { ok: false, reason: 'refused', error: 'file-too-large' }
    try {
      const got = await this.deps.withConnection(ref.mailboxId, async ({ connection, uidValidity, signal }) => {
        // Where it is now: its UID may have changed while this waited.
        const at = this.deps.emails.statementRef(ref.emailId, ref.index)
        if (at === undefined || at.part === null) return { ok: false, reason: 'not-found' } as const
        if (at.uidValidity !== uidValidity) return unavailable('server-error', false)
        return connection.fetchAttachment(at.uid, { part: at.part, name: at.name, size: at.size }, { signal, maxBytes: MAX_STATEMENT_BYTES })
      })
      if (got === null) return { ok: false, reason: 'gone' }
      if ('ok' in got) return got
      return { ok: true, bytes: got.bytes, hash: createHash('sha256').update(got.bytes).digest('hex') }
    } catch (error) {
      if (!(error instanceof MailConnectorError)) return unavailable('server-error', true)
      if (error.reason === 'part-too-large') return { ok: false, reason: 'refused', error: 'file-too-large' }
      if (error.reason === 'part-changed') return { ok: false, reason: 'refused', error: 'attachment-changed' }
      // Nothing was asked, or the server takes no request at all now: no fault of this attachment.
      return unavailable(error.code, error.reason !== 'not-connected' && error.reason !== 'busy')
    }
  }

  private keep(ref: StatementRef, { bytes, hash }: File): void {
    this.waiting.delete(keyOf(ref))
    this.waiting.set(keyOf(ref), { bytes, hash, mailboxId: ref.mailboxId })
    let total = 0
    for (const w of this.waiting.values()) total += w.bytes.length
    for (const [key, w] of this.waiting) {
      if (total <= WAITING_BYTES) break
      this.waiting.delete(key)
      total -= w.bytes.length
    }
  }

  private knownRun(hash: string | null): string | undefined {
    return hash === null ? undefined : this.deps.money.importOf(hash)?.id
  }

  private isStillFromBank(ref: StatementRef): boolean {
    return this.deps.isBank(this.deps.emails.attachments({ id: ref.emailId })[0]?.fromAddress ?? null)
  }

  /** Undefined when the email is no longer stored. */
  private stateOf(ref: StatementRef): AttachmentStatement | null | undefined {
    return this.deps.emails.attachments({ id: ref.emailId }).find((a) => a.index === ref.index)?.statement
  }

  private set(ref: StatementRef, next: AttachmentStatement): void {
    this.deps.emails.setStatement(ref.emailId, ref.index, next)
    if (next.state !== 'needs-answer') this.waiting.delete(keyOf(ref))
    this.deps.emit({ type: 'mail.changed', mailboxIds: [ref.mailboxId] })
  }

  private enqueue<T>(mailboxId: string, job: () => Promise<T>): Promise<T> {
    const next = (this.queues.get(mailboxId) ?? Promise.resolve()).then(job)
    const done = next.catch(() => {})
    this.queues.set(mailboxId, done)
    void done.then(() => {
      if (this.queues.get(mailboxId) === done) this.queues.delete(mailboxId)
    })
    return next
  }

  private log(line: string): void {
    this.deps.log(`mail statement: ${line}`)
  }
}

function settled(result: ImportResult): AttachmentStatement {
  switch (result.status) {
    case 'imported':
      return state('imported', result.run.id)
    case 'needs-profile':
      return state('needs-answer', result.run.id)
    case 'needs-input':
      return state('needs-answer')
    case 'failed':
      return failed(result.error.code, result.run.id)
  }
}
