// The Inbox without React: the words for each reason and each statement, the lists as they are
// drawn, and what the header says. The core gives codes; the sentences are here and in ../i18n.
import type { TFunction } from 'i18next'
import {
  MAX_UPLOAD_BYTES,
  parseSender,
  STATEMENT_ERRORS,
  type Attachment,
  type AttachmentStatement,
  type Contact,
  type EmailSummary,
  type ImportRun,
  type MailAddress,
  type MailboxSummary,
  type MailOverview,
  type SenderOverride,
  type StatementError,
  type Triage,
} from '@aide/shared'
import { CoreError } from './core'
import { fmtShort, iso } from './dates'
import { importProblem, showsCode } from './importFlow'
import { lastMailText, mailboxesSummary } from './mailboxModel'

// ---------- words ----------

/** The name a sender gave, else the address. */
export const senderName = (t: TFunction, from: MailAddress): string => from.name?.trim() || from.address || t('inbox.unknownSender')

export const subjectOf = (t: TFunction, subject: string): string => subject.trim() || t('inbox.noSubject')

/** The first letters of the first two words that have one: a sender writes what they like in a name. */
export function initialsOf(name: string): string {
  const letters = name.split(/\s+/).flatMap((w) => w.match(/[\p{L}\p{N}]/u) ?? [])
  return letters.slice(0, 2).join('').toUpperCase() || '?'
}

/** The id of an email's row in the page: where the focus goes back to when the reader is left. */
export const rowId = (emailId: string): string => `mail-row-${emailId}`

/** Shortened to fit a toast, never in the middle of a character. */
export function shorten(text: string, max = 60): string {
  const chars = [...text]
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('').trimEnd()}…`
}

const clock = new Map<string, Intl.DateTimeFormat>()
/** "09:12", in both languages, as the design draws it. */
function timeOf(at: Date, locale: string): string {
  let f = clock.get(locale)
  if (!f) clock.set(locale, (f = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })))
  return f.format(at)
}

const daysBefore = (now: number, days: number) => {
  const d = new Date(now)
  d.setDate(d.getDate() - days)
  return iso(d)
}

/** The day of another year needs its year. */
function dateOf(day: string, now: number, locale: string): string {
  if (day.slice(0, 4) === iso(new Date(now)).slice(0, 4)) return fmtShort(day, locale)
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${day}T12:00:00`))
}

/** A row's time: "09:12" today, "Yesterday", "Dec 18". */
export function rowTime(t: TFunction, receivedAt: string, now: number, locale: string): string {
  const at = new Date(receivedAt)
  const day = iso(at)
  if (day === daysBefore(now, 0)) return timeOf(at, locale)
  return day === daysBefore(now, 1) ? t('inbox.time.yesterday') : dateOf(day, now, locale)
}

/** The reader's: "Today at 09:12". */
export function fullTime(t: TFunction, receivedAt: string, now: number, locale: string): string {
  const at = new Date(receivedAt)
  const day = iso(at)
  const time = timeOf(at, locale)
  if (day === daysBefore(now, 0)) return t('inbox.time.todayAt', { time })
  return day === daysBefore(now, 1) ? t('inbox.time.yesterdayAt', { time }) : t('inbox.time.dateAt', { date: dateOf(day, now, locale), time })
}

const PROVIDER_NAME = { outlook: 'Outlook', gmail: 'Gmail', fastmail: 'Fastmail', icloud: 'iCloud' } as const

/** "to your Outlook mailbox"; by its address when it is another server, or one of two of a provider. */
export function mailboxText(t: TFunction, mailboxId: string, mailboxes: readonly Pick<MailboxSummary, 'id' | 'provider' | 'address'>[]): string | null {
  const m = mailboxes.find((x) => x.id === mailboxId)
  if (m === undefined) return null
  if (m.provider === 'other' || mailboxes.filter((x) => x.provider === m.provider).length > 1) return t('inbox.reader.toAddress', { address: m.address })
  return t('inbox.reader.toProvider', { provider: PROVIDER_NAME[m.provider] })
}

// ---------- why a message is where it is ----------

/** The reader's pill, in a word or two. */
export function triagePill(t: TFunction, triage: Triage): string {
  if (triage.stage === 1) return t(`inbox.pill.${triage.reason}`)
  return triage.category === null ? t('inbox.pill.unsorted') : t(`inbox.category.${triage.category}`)
}

export const pillTone = ({ group }: Pick<Triage, 'group'>): 'accent' | 'info' => (group === 'important' ? 'accent' : 'info')

/** A filtered row's last line: "Newsletter · it has an unsubscribe header", "Hidden · you never show this sender". */
export function reasonLine(t: TFunction, triage: Triage): string | null {
  if (triage.reason === null) return null
  const what = triage.stage === 0 ? t(`inbox.category.${triage.category}`) : t(triage.group === 'filtered' ? 'inbox.hidden' : 'inbox.shown')
  return t('inbox.reasonIn', { what, reason: t(`inbox.reason.${triage.reason}`) })
}

/** The reader's banner: only where the user may want something else than what was decided. */
export function reasonBanner(t: TFunction, triage: Triage): { title: string; detail: string } | null {
  if (triage.stage === 0 && triage.group === 'filtered') return { title: t(`inbox.why.${triage.category}`), detail: t(`inbox.whyDetail.${triage.reason}`) }
  if (triage.stage !== 1) return null
  const { reason } = triage
  if (reason === 'sender-always-show' || reason === 'sender-bank') return null
  return { title: t(`inbox.why.${reason}`), detail: t(`inbox.whyDetail.${reason}`) }
}

// ---------- the header ----------

/** "3 emails from senders you always show. 14 more are not sorted, and 42 were filtered out as bulk mail." */
export function inboxLede(t: TFunction, { toRead: { important, unsorted }, filtered }: Pick<MailOverview, 'toRead' | 'filtered'>): string {
  if (important + unsorted + filtered === 0) return t('inbox.lede.nothing')
  const first = important > 0 ? t('inbox.lede.important', { count: important }) : unsorted > 0 ? t('inbox.lede.noImportant') : t('inbox.lede.nothing')
  const rest = unsorted === 0 ? null : t(important > 0 ? 'inbox.lede.more' : 'inbox.lede.unsorted', { count: unsorted })
  const out = filtered === 0 ? null : t(rest === null ? 'inbox.lede.filtered' : 'inbox.lede.filteredAfter', { count: filtered })
  if (rest !== null && out !== null) return `${first} ${t('inbox.lede.both', { unsorted: rest, filtered: out })}`
  return rest === null && out === null ? first : `${first} ${rest ?? out}.`
}

export const filteredLede = (t: TFunction, { filtered: count, filteredDays: days }: Pick<MailOverview, 'filtered' | 'filteredDays'>): string =>
  t(count === 0 ? 'inbox.lede.filteredTabNone' : 'inbox.lede.filteredTab', { count, days })

/** "2 mailboxes, up to date. Last new mail 4 minutes ago." */
export function mailboxesLine(t: TFunction, mailboxes: readonly Pick<MailboxSummary, 'status'>[], lastEmailAt: string | null, now: number, locale: string): string {
  const count = mailboxes.length
  const states = mailboxes.map((m) => m.status.state)
  const first = states.some((s) => s === 'sign-in-needed' || s === 'cannot-connect')
    ? mailboxesSummary(t, mailboxes)
    : t(states.includes('syncing') ? 'inbox.mailboxes.syncing' : 'inbox.mailboxes.upToDate', { count })
  if (lastEmailAt === null) return first
  // A date can end with a full stop of its own ("19 déc.").
  return `${first} ${t('inbox.mailboxes.last', { when: lastMailText(t, lastEmailAt, now, locale) }).replace(/\.\.$/, '.')}`
}

// ---------- the lists ----------

/** Newest first, then by id: the core's order. */
const newerFirst = (a: Pick<EmailSummary, 'id' | 'receivedAt'>, b: Pick<EmailSummary, 'id' | 'receivedAt'>) =>
  b.receivedAt.localeCompare(a.receivedAt) || b.id.localeCompare(a.id)

/**
 * A list with the emails the user just handled still in their place. The core leaves them out of
 * the "to read" lists; they stay, dimmed, until the user leaves the Inbox. What the list says of
 * an email it holds is the newer word.
 */
export function withHandled(items: readonly EmailSummary[], handled: readonly EmailSummary[], group: Triage['group']): EmailSummary[] {
  const known = new Set(items.map((e) => e.id))
  const kept = handled.filter((e) => e.triage.group === group && !known.has(e.id))
  return kept.length === 0 ? [...items] : [...items, ...kept].sort(newerFirst)
}

export const PAGE = 20

/** What "Show N more" says: every one left when a page is enough, else a page of them. Null when the list is whole. */
export function moreText(t: TFunction, total: number, shown: number, locale: string, page = PAGE): string | null {
  const rest = total - shown
  if (rest <= 0) return null
  const n = (x: number) => new Intl.NumberFormat(locale).format(x)
  return rest <= page ? t('inbox.more', { n: n(rest) }) : t('inbox.moreOf', { n: n(page), rest: n(rest) })
}

/** What a row's last line says, beside its sender, time and subject. */
export function rowDetail(t: TFunction, e: EmailSummary): string {
  if (e.triage.group === 'filtered') return reasonLine(t, e.triage) ?? e.snippet
  if (e.status === 'handled') return t('inbox.handled')
  const statement = e.attachments.map((a) => a.statement).find((s) => s !== null && (s.state === 'imported' || s.state === 'needs-answer' || s.state === 'failed'))
  switch (statement?.state) {
    case 'imported':
      return statement.newCount === undefined ? t('inbox.statementRow.importedGone') : t('inbox.statementRow.imported', { count: statement.newCount })
    case 'needs-answer':
      return t('inbox.statementRow.needsAnswer')
    case 'failed':
      return t('inbox.statementRow.failed')
    default:
      return e.snippet
  }
}

// ---------- the reader ----------

/** The text in paragraphs, each with its own line breaks. */
export const paragraphs = (text: string): string[] => text.replace(/\r\n?/g, '\n').split(/\n[^\S\n]*\n+/).filter((p) => p.trim() !== '')

/** Only a web address is ever a link: the contract says so already, and this is the last door. */
export const isWebLink = (url: string): boolean => /^https?:\/\//i.test(url) && URL.canParse(url)

const TYPE_NAME: Readonly<Record<string, string>> = {
  'application/pdf': 'PDF',
  'application/zip': 'ZIP',
  'application/msword': 'DOC',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'XLSX',
  'text/calendar': 'ICS',
  'message/rfc822': 'EML',
  'image/jpeg': 'JPG',
}

/** "PDF, 184 KB": the kind by the name's extension, which is what the user knows a file by. */
export function fileText(t: TFunction, { name, type, size }: Pick<Attachment, 'name' | 'type' | 'size'>, locale: string): string {
  const extension = /\.([a-z0-9]{2,5})$/i.exec(name ?? '')?.[1]
  const kind = extension?.toUpperCase() ?? TYPE_NAME[type] ?? (/^(?:image|audio|video)\/([a-z0-9]{2,5})$/.exec(type)?.[1]?.toUpperCase() || t('inbox.file.unknown'))
  return size === null ? kind : t('inbox.file.withSize', { kind, size: sizeText(t, size, locale) })
}

export function sizeText(t: TFunction, bytes: number, locale: string): string {
  const n = (x: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: x < 10 ? 1 : 0 }).format(x)
  if (bytes < 1024) return t('inbox.file.bytes', { n: n(bytes) })
  // 1023.6 KB would read "1,024 KB".
  if (bytes < 1023.5 * 1024) return t('inbox.file.kilobytes', { n: n(bytes / 1024) })
  return t('inbox.file.megabytes', { n: n(bytes / 1024 / 1024) })
}

export interface SenderRules {
  /** What the user said of this very address: what the buttons show and change. */
  own: Contact | null
  /** The rule of a domain that decides for want of one of the address's own. */
  domain: { value: string; rule: SenderOverride | 'bank' } | null
  /** Its statements are imported without asking, whichever rule says so. */
  isBank: boolean
}

/** `contacts`: those that apply to the sender, the most specific first (EmailDetail.contacts). */
export function senderRules(contacts: readonly Contact[], address: string | null): SenderRules {
  const own = contacts.find((c) => c.kind === 'address' && c.value === address?.toLowerCase()) ?? null
  const wide = contacts.find((c) => c.kind === 'domain' && (c.override !== null || c.role !== null))
  const decides = own?.override == null && own?.role == null
  const rule = wide?.override ?? wide?.role ?? null
  return { own, domain: wide && rule !== null && decides ? { value: wide.value, rule } : null, isBank: contacts.some((c) => c.role === 'bank') }
}

// ---------- statements ----------

const isOwnError = (code: string): code is StatementError => (STATEMENT_ERRORS as readonly string[]).includes(code)

/** Why a statement was not imported, in words. The importer's own codes read as they do for a file. */
export function statementErrorText(t: TFunction, code: string, locale: string): string {
  if (isOwnError(code)) return t(`inbox.statement.error.${code}`, { size: sizeText(t, MAX_UPLOAD_BYTES, locale) })
  const problem = importProblem(code)
  const sentence = t(`import.failed.reasons.${problem}`)
  return showsCode(problem) ? `${sentence} ${t('import.failed.code', { code })}` : sentence
}

/** Whether asking again can change anything: a file over the limit stays over it. */
export const canRetry = ({ state, error }: Pick<AttachmentStatement, 'state' | 'error'>): boolean => state === 'failed' && error !== 'file-too-large'

export type StatementProblem = 'gone' | 'mailbox' | 'changed' | 'service' | 'unknown'

/** Why a request about a statement failed. Null when the attachment itself now says it (`statement.error`). */
export function statementProblem(err: unknown): StatementProblem | null {
  if (!(err instanceof CoreError)) return 'unknown'
  switch (err.code) {
    case 'STATEMENT_REFUSED':
      return null
    case 'STATEMENT_GONE':
      return 'gone'
    case 'CONFLICT':
    case 'NOT_FOUND':
      return 'changed'
    case 'unreachable':
      return 'service'
    default:
      return err.code.startsWith('MAIL_') ? 'mailbox' : 'unknown'
  }
}

/** What an import added, as sentences. `accounts`: their names, joined; `date`: a day in words. */
export function importedText(
  t: TFunction,
  { run, firstDate, lastDate }: { run: Pick<ImportRun, 'source' | 'newCount' | 'knownCount' | 'conflictCount'>; firstDate: string | null; lastDate: string | null },
  accounts: string,
  date: (day: string) => string,
): string {
  const count = run.newCount
  const parts: string[] = []
  if (run.source === 'watched-folder' || run.source === 'upload') parts.push(t(`inbox.statement.elsewhere.${run.source}`))
  if (count === 0 || firstDate === null || lastDate === null) parts.push(t('inbox.statement.addedNone'))
  else if (firstDate === lastDate) parts.push(t('inbox.statement.addedOneDay', { count, accounts, date: date(firstDate) }))
  else parts.push(t('inbox.statement.added', { count, accounts, from: date(firstDate), to: date(lastDate) }))
  if (run.knownCount > 0) parts.push(t('inbox.statement.known', { count: run.knownCount }))
  if (run.conflictCount > 0) parts.push(t('inbox.statement.conflicts', { count: run.conflictCount }))
  // A French short date ends with a full stop of its own ("30 nov.").
  return parts.join(' ').replaceAll('..', '.')
}

// ---------- the importance settings ----------

export type RuleChoice = SenderOverride | 'bank'
export const RULE_CHOICES: readonly RuleChoice[] = ['always-show', 'never-show', 'bank']

/** What is wrong with the sender typed for a rule, or the sender itself. */
export function checkRuleSender(text: string): { problem: 'empty' | 'invalid' } | { sender: string } {
  if (text.trim() === '') return { problem: 'empty' }
  const sender = parseSender(text)
  return sender === undefined ? { problem: 'invalid' } : { sender: sender.value }
}

/** What a rule sets, and nothing else of what the sender's contact has. */
export const ruleFields = (choice: RuleChoice): { override: SenderOverride } | { role: 'bank' } => (choice === 'bank' ? { role: 'bank' } : { override: choice })

/** A contact can say two things: "always show", and "bank". */
export const rulesOf = (c: Pick<Contact, 'override' | 'role'>): RuleChoice[] => [...(c.override === null ? [] : [c.override]), ...(c.role === null ? [] : [c.role])]

/** A rule's second line: who it is about, and what a bank's is for. */
export function ruleNote(t: TFunction, c: Pick<Contact, 'kind' | 'name' | 'role'>): string | null {
  const who = c.name ?? (c.kind === 'domain' ? t('inbox.importance.domain') : null)
  if (c.role !== 'bank') return who
  return who === null ? t('inbox.importance.bankNoteAlone') : t('inbox.importance.noteIn', { who, note: t('inbox.importance.bankNote') })
}
