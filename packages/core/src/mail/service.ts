// The one place where the mail pieces are put together for the API, beside MoneyService: triage of
// what the sync stores, the user's corrections and rules, and the statements attached to emails.
//
// Events say what changed, with ids, once per action, after it is written, and only if something
// was. Each action that changes a rule or a switch sorts the mail it concerns again in its own
// transaction, so no list ever shows the one without the other.
import {
  parseSender,
  type Contact,
  type ContactPatch,
  type ContactPut,
  type CoreEvent,
  type CsvPreviewRequest,
  type CsvPreviewResult,
  type EmailCorrection,
  type EmailSummary,
  type FeedbackAction,
  type ImportanceSettings,
  type ImportanceSettingsPatch,
  type ImportAnswers,
  type ImportResult,
  type Sender,
  type Triage,
} from '@aide/shared'
import type { Clock } from '../clock.js'
import type { Db } from '../db/open.js'
import type { MoneyService, Outcome } from '../money/service.js'
import { MailQueries } from './queries.js'
import { Statements, type StatementRefusal } from './statements/index.js'
import type { ContactFields, EmailScope, MailStores } from './stores/index.js'
import type { MailSync } from './sync/index.js'
import { correctionOf, isBank, rulesFor, triage, type Correction } from './triage/index.js'

export interface MailServiceDeps {
  db: Db
  stores: MailStores
  money: MoneyService
  clock: Clock
  /** MailSync's. */
  withConnection: MailSync['withConnection']
  emit: (event: CoreEvent) => void
  log: (line: string) => void
}

const notFound = { ok: false, reason: 'not-found' } as const
const same = (a: Triage, b: Triage): boolean => a.group === b.group && a.stage === b.stage && a.reason === b.reason && a.category === b.category
const ruleOf = (c: Contact | undefined) => ({ override: c?.override ?? null, role: c?.role ?? null })

export class MailService {
  readonly stores: MailStores
  readonly queries: MailQueries
  private readonly statements: Statements
  private readonly unsubscribe: (() => void)[]

  constructor(private readonly deps: MailServiceDeps) {
    const { db, stores, money, clock, withConnection, emit, log } = deps
    this.stores = stores
    this.queries = new MailQueries(stores, money, clock)
    this.statements = new Statements({
      db,
      emails: stores.emails,
      money,
      withConnection,
      isBank: (address) => isBank(stores.contacts.forAddress(address)),
      emit,
      log,
    })
    this.unsubscribe = [money.onResolvable((reason) => this.statements.retryWaiting(reason)), money.onImportUndone((id) => this.statements.importUndone(id))]
  }

  // With the sync

  /** Sorts all mail again: what a version of Aide that sorted otherwise, or a failure, left behind. */
  start(): void {
    try {
      this.changed(this.deps.db.transaction(() => this.sort('all'))())
    } catch (error) {
      // The mail stays as it was sorted.
      this.deps.log(`mail: not sorted at the start (${error instanceof Error ? error.name : 'error'})`)
    }
  }

  /** Resolves once nothing runs or writes. Await the sync's own stop with it: it ends a fetch under way. */
  async stop(): Promise<void> {
    for (const unsubscribe of this.unsubscribe) unsubscribe()
    await this.statements.stop()
  }

  /** MailSync's hook, in the transaction that stores the emails. */
  readonly onStored = (emailIds: readonly string[]): void => {
    this.sort({ ids: emailIds })
    this.statements.mark({ ids: emailIds }, true)
  }

  /** To call with each event of the sync: pending statements go on when mail came, or a mailbox is up to date again. */
  follow(event: CoreEvent): void {
    if (event.type === 'mail.synced') this.statements.resume(event.mailboxId)
    else if (event.type === 'mailbox.status' && event.status?.state === 'up-to-date') this.statements.resume(event.mailboxId)
  }

  /** To call once a mailbox is deleted. */
  mailboxRemoved(mailboxId: string): void {
    this.statements.forgetMailbox(mailboxId)
  }

  // One email

  setHandled(emailId: string, handled: boolean): Outcome<EmailSummary> {
    const before = this.stores.emails.summary(emailId)
    if (before === undefined) return notFound
    this.stores.emails.setHandled(emailId, handled, this.deps.clock.now())
    const after = this.stores.emails.summary(emailId) as EmailSummary
    if (after.status !== before.status) this.changed([after.mailboxId])
    return { ok: true, value: after }
  }

  /** "Show it anyway", "This was not important", and the withdrawal of either. */
  correct(emailId: string, action: EmailCorrection['action']): Outcome<EmailSummary> {
    const { emails, feedback } = this.stores
    const before = emails.summary(emailId)
    if (before === undefined) return notFound
    const correction: Correction | null = action === 'show' ? 'shown' : action === 'hide' ? 'hidden' : null
    if (correctionOf(before.triage) !== correction) {
      this.deps.db.transaction(() => {
        this.sort({ id: emailId }, { correction })
        feedback.add({ action: `${action}-email`, emailId, sender: before.from.address?.toLowerCase() ?? null, before: before.triage }, this.deps.clock.now())
      })()
      this.changed([before.mailboxId])
    }
    return { ok: true, value: emails.summary(emailId) as EmailSummary }
  }

  // Senders and their rules

  /** "Always show this sender", "Never show", "This sender is a bank", for an address or a domain. */
  setRule({ sender: input, emailId, ...fields }: ContactPut): Outcome<Contact> {
    const sender = parseSender(input)
    if (sender === undefined) return { ok: false, reason: 'invalid', message: 'sender: expected an address or a domain' }
    if (emailId !== undefined && this.stores.emails.summary(emailId) === undefined) return notFound
    return { ok: true, value: this.writeContact(sender, fields, emailId) }
  }

  updateContact(contactId: string, fields: ContactPatch): Outcome<Contact> {
    const contact = this.stores.contacts.get(contactId)
    return contact === undefined ? notFound : { ok: true, value: this.writeContact(contact, fields) }
  }

  /** "Remove rule". What the user said of single messages stays. */
  removeContact(contactId: string): Outcome<null> {
    const contact = this.stores.contacts.get(contactId)
    if (contact === undefined) return notFound
    const mailboxIds = this.deps.db.transaction(() => {
      const actions = this.actionsBetween(contact, undefined)
      this.stores.contacts.delete(contactId)
      for (const action of actions) this.stores.feedback.add({ action, sender: contact.value }, this.deps.clock.now())
      return actions.length === 0 ? [] : this.applyRules(contact)
    })()
    this.deps.emit({ type: 'contacts.changed', contactIds: [contactId] })
    this.changed(mailboxIds)
    return { ok: true, value: null }
  }

  private writeContact(sender: Sender, given: ContactFields, emailId?: string): Contact {
    const { contacts, emails, feedback } = this.stores
    const { db, clock, emit } = this.deps
    const known = contacts.find(sender)
    const email = emailId === undefined ? undefined : emails.summary(emailId)
    const fields: ContactFields = { ...given }
    // Set from an email, the rule shows who it is about.
    if (fields.name === undefined && !known?.name && sender.kind === 'address' && email?.from.address?.toLowerCase() === sender.value && email.from.name !== null) {
      fields.name = email.from.name
    }
    const isSame = known !== undefined && (['name', 'override', 'role', 'notes'] as const).every((k) => fields[k] === undefined || fields[k] === known[k])
    if (isSame) return known

    const { contact, mailboxIds } = db.transaction(() => {
      const contact = contacts.put({ kind: sender.kind, value: sender.value }, fields, clock.now())
      const actions = this.actionsBetween(known, contact)
      for (const action of actions) {
        feedback.add({ action, emailId: emailId ?? null, contactId: contact.id, sender: contact.value, before: email?.triage ?? null }, clock.now())
      }
      const mailboxIds = actions.length === 0 ? [] : this.applyRules(sender)
      // Said from a message the user had sorted the other way: the later word holds for it too.
      const opposite = actions.includes('always-show-sender') ? 'hidden' : actions.includes('never-show-sender') ? 'shown' : undefined
      if (email !== undefined && opposite !== undefined && correctionOf(email.triage) === opposite) mailboxIds.push(...this.sort({ id: email.id }, { correction: null }))
      return { contact, mailboxIds }
    })()
    emit({ type: 'contacts.changed', contactIds: [contact.id] })
    this.changed(mailboxIds)
    return contact
  }

  private actionsBetween(before: Contact | undefined, after: Contact | undefined): FeedbackAction[] {
    const [from, to] = [ruleOf(before), ruleOf(after)]
    const actions: FeedbackAction[] = []
    if (from.override !== to.override) actions.push(to.override === null ? 'clear-sender-override' : `${to.override}-sender`)
    if (from.role !== to.role) actions.push(to.role === null ? 'unmark-bank' : 'mark-bank')
    return actions
  }

  private applyRules(sender: Sender): string[] {
    const { kind, value } = sender
    const of = { sender: { kind, value } }
    return [...this.sort(of), ...this.statements.mark(of, false)]
  }

  // The category switches

  updateImportance(patch: ImportanceSettingsPatch): ImportanceSettings {
    const { settings } = this.stores
    const mailboxIds = this.deps.db.transaction(() => {
      settings.updateImportance(patch, this.deps.clock.now())
      return this.sort('all')
    })()
    this.changed(mailboxIds)
    return settings.importance()
  }

  // Statements

  /**
   * "Import this statement", with the answers a first try asked for. `markAsBank` sets the rule
   * first, for the sender's address, and it stays whatever becomes of the import.
   */
  async importStatement(emailId: string, index: number, { answers, markAsBank }: { answers?: ImportAnswers | undefined; markAsBank?: boolean | undefined } = {}): Promise<{ ok: true; value: ImportResult } | StatementRefusal> {
    if (markAsBank === true) {
      const attachment = this.stores.emails.attachments({ id: emailId }).find((a) => a.index === index)
      if (attachment === undefined) return notFound
      if (attachment.statement === null || attachment.fromAddress === null) return { ok: false, reason: 'not-allowed' }
      if (!this.setRule({ sender: attachment.fromAddress, role: 'bank', emailId }).ok) return { ok: false, reason: 'not-allowed' }
    }
    return this.statements.import(emailId, index, answers)
  }

  /** The column check's preview. Writes nothing. */
  previewStatement(emailId: string, index: number, request: CsvPreviewRequest): Promise<{ ok: true; value: CsvPreviewResult } | StatementRefusal> {
    return this.statements.preview(emailId, index, request)
  }

  /** "Not now", or "Skip this file". */
  dismissStatement(emailId: string, index: number): Outcome<EmailSummary> {
    const outcome = this.statements.dismiss(emailId, index)
    return outcome.ok ? { ok: true, value: this.stores.emails.summary(emailId) as EmailSummary } : outcome
  }

  // Triage

  /**
   * Works out where these emails go and writes what changed, in the caller's transaction. What
   * the user said of a single message is kept, unless `correction` replaces it. Returns the
   * mailboxes of the emails that changed.
   */
  private sort(of: EmailScope, { correction }: { correction?: Correction | null } = {}): string[] {
    const { contacts, emails, settings } = this.stores
    const rules = new Map(contacts.list({ rules: true }).map((c) => [c.value, c]))
    const { show } = settings.importance()
    const mailboxIds = new Set<string>()
    const changes: { id: string; triage: Triage }[] = []
    for (const { id, mailboxId, fromAddress: from, headers, triage: before } of emails.triageInputs(of)) {
      const after = triage({ from, headers, rules: rulesFor(from, rules), show, correction: correction === undefined ? correctionOf(before) : correction })
      if (same(before, after)) continue
      changes.push({ id, triage: after })
      mailboxIds.add(mailboxId)
    }
    emails.setTriages(changes)
    return [...mailboxIds]
  }

  private changed(mailboxIds: readonly string[]): void {
    if (mailboxIds.length > 0) this.deps.emit({ type: 'mail.changed', mailboxIds: [...new Set(mailboxIds)] })
  }
}
