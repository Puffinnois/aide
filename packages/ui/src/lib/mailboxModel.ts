// The Mailboxes section and its dialogs, without React: what each mailbox's row says and offers,
// what is wrong with a form before it is sent, and which sentence each refusal becomes. The
// core's own messages are English for a log and are never read here.
import type { TFunction } from 'i18next'
import {
  MAIL_LIMITS,
  MAILBOX_API_ERRORS,
  MailboxCreateSchema,
  MailHostSchema,
  MailPortSchema,
  MailSettingsSchema,
  parseSender,
  type MailboxCreate,
  type MailboxErrorCode,
  type MailboxStatus,
  type MailboxSummary,
  type MailProvider,
  type MailSecurity,
  type MailSignInError,
} from '@aide/shared'
import { oneStop } from '../i18n/moneyAlerts'
import { CoreError } from './core'
import { fmtShort, iso } from './dates'

// ---------- problems ----------

/** Everything that can go wrong with adding or signing in to a mailbox, one sentence each. */
export type MailProblem =
  | MailboxErrorCode
  | MailSignInError
  | 'application-id-missing'
  | 'test-in-progress'
  /** The mailbox was removed meanwhile. */
  | 'mailbox-gone'
  /** The core no longer knows the sign-in: it restarted. */
  | 'sign-in-lost'
  /** The core itself does not answer. */
  | 'service-unreachable'
  | 'unknown'

const BY_API_CODE: Readonly<Record<string, MailProblem>> = {
  ...Object.fromEntries(Object.entries(MAILBOX_API_ERRORS).map(([reason, code]) => [code, reason as MailboxErrorCode])),
  MAIL_APPLICATION_ID_MISSING: 'application-id-missing',
  MAIL_TEST_IN_PROGRESS: 'test-in-progress',
  // The one conflict these requests can meet: see routes/mailboxes.ts.
  CONFLICT: 'already-added',
  NOT_FOUND: 'mailbox-gone',
  unreachable: 'service-unreachable',
}

/** The problem behind a failed request, or null when the user gave it up. */
export function mailProblem(err: unknown): MailProblem | null {
  if (!(err instanceof CoreError)) return 'unknown'
  if (err.code === 'aborted') return null
  return BY_API_CODE[err.code] ?? 'unknown'
}

/** Which field of the form a problem is about; the others are said under the form. */
export function problemField(problem: MailProblem): 'address' | 'password' | 'host' | null {
  switch (problem) {
    case 'wrong-password':
    case 'app-password-required':
      return 'password'
    case 'already-added':
      return 'address'
    case 'unreachable':
    case 'certificate-refused':
    case 'no-encryption':
      return 'host'
    default:
      return null
  }
}

/** The sentence for a problem. Some name the provider, and what to do there. `again`: signing in to a mailbox already added. */
export function problemText(t: TFunction, problem: MailProblem, provider: MailProvider, again = false): string {
  switch (problem) {
    case 'wrong-password':
      // Only passwords are refused this way, and Outlook has none here.
      return t(`mailboxes.problem.wrongPassword.${provider === 'outlook' ? 'other' : provider}`)
    case 'app-password-required':
      return t(`mailboxes.problem.appPassword.${provider === 'outlook' ? 'other' : provider}`)
    case 'imap-disabled':
      return t(`mailboxes.problem.imapDisabled.${provider === 'outlook' || provider === 'gmail' ? provider : 'other'}`)
    case 'unreachable':
      return t(`mailboxes.problem.unreachable.${provider === 'other' ? 'other' : 'known'}`)
    case 'cancelled':
      return t(`mailboxes.problem.cancelled.${again ? 'again' : 'new'}`)
    default:
      return t(`mailboxes.problem.${problem}`)
  }
}

// ---------- the list ----------

export type MailboxAction = 'sync' | 'try' | 'password' | 'signIn'

/** The one action a mailbox's state calls for, besides removing it. */
export function mailboxAction(m: Pick<MailboxSummary, 'status' | 'signInMode'>): MailboxAction | null {
  switch (m.status.state) {
    case 'up-to-date':
      return 'sync'
    case 'syncing':
      return null
    case 'cannot-connect':
      return 'try'
    case 'sign-in-needed':
      // The credential was not the problem: once IMAP is on again, the same one works.
      if (m.status.error === 'imap-disabled') return 'try'
      return m.signInMode === 'oauth' ? 'signIn' : 'password'
  }
}

export const STATE_TONE = {
  'up-to-date': 'good',
  syncing: 'accent',
  'sign-in-needed': 'warning',
  'cannot-connect': 'critical',
} as const satisfies Record<MailboxStatus['state'], string>

/** How far the first read is, in whole percent; null when there is nothing to show. */
export function progressPercent(status: MailboxStatus): number | null {
  if (status.state !== 'syncing' || status.progress === null || status.progress.total === 0) return null
  return Math.floor((100 * status.progress.done) / status.progress.total)
}

const MINUTE = 60_000

/** "last one 4 minutes ago". A moment just after `now` is now: the clock ticks every few seconds. */
export function lastMailText(t: TFunction, at: string, now: number, locale: string): string {
  const minutes = Math.floor((now - Date.parse(at)) / MINUTE)
  if (minutes < 1) return t('mailboxes.last.now')
  if (minutes < 60) return t('mailboxes.last.minutes', { count: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t('mailboxes.last.hours', { count: hours })
  return t('mailboxes.last.date', { date: fmtShort(iso(new Date(at)), locale) })
}

/** "Aide tries again in 5 minutes." */
function retryText(t: TFunction, retryAt: string | null, now: number): string {
  if (retryAt === null) return t('mailboxes.retry.none')
  const minutes = Math.ceil((Date.parse(retryAt) - now) / MINUTE)
  if (minutes <= 1) return t('mailboxes.retry.soon')
  if (minutes < 60) return t('mailboxes.retry.minutes', { count: minutes })
  return t('mailboxes.retry.hours', { count: Math.round(minutes / 60) })
}

/** "since Dec 19", or the time when that was today. */
function sinceText(t: TFunction, lastSyncedAt: string | null, now: number, locale: string): string {
  if (lastSyncedAt === null) return t('mailboxes.since.never')
  const at = new Date(lastSyncedAt)
  if (iso(at) !== iso(new Date(now))) return t('mailboxes.since.date', { date: fmtShort(iso(at), locale) })
  return t('mailboxes.since.time', { time: new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(at) })
}

export const formatCount = (n: number, locale: string): string => new Intl.NumberFormat(locale).format(n)

/** A mailbox's second line: how it is read, then what its state means. */
export const mailboxDetail = (t: TFunction, m: MailboxSummary, now: number, locale: string): string => oneStop(detail(t, m, now, locale))

function detail(t: TFunction, m: MailboxSummary, now: number, locale: string): string {
  const kept = t('mailboxes.kept', { count: m.emailCount, n: formatCount(m.emailCount, locale) })
  const how = m.provider === 'other' ? t('mailboxes.how.other', { host: m.host }) : t(`mailboxes.how.${m.provider}`)
  const { status } = m
  switch (status.state) {
    case 'up-to-date':
      return [how, kept, m.lastEmailAt === null ? t('mailboxes.arrives') : t('mailboxes.arrivesLast', { last: lastMailText(t, m.lastEmailAt, now, locale) })].join(' · ')
    case 'syncing': {
      const { progress } = status
      if (progress === null || progress.total === 0) return [how, t('mailboxes.checking')].join(' · ')
      const reading = t('mailboxes.reading', { days: m.backfillDays, done: formatCount(progress.done, locale), total: formatCount(progress.total, locale) })
      return [how, reading].join(' · ')
    }
    case 'sign-in-needed': {
      const since = sinceText(t, status.lastSyncedAt, now, locale)
      const stay = m.emailCount > 0 ? [t('mailboxes.stay', { count: m.emailCount, n: formatCount(m.emailCount, locale) })] : []
      const why = m.provider === 'other' && status.error === 'wrong-password' ? 'wrong-password-other' : status.error
      const act = status.error === 'imap-disabled' ? [t('mailboxes.why.imapThen')] : []
      return [t(`mailboxes.why.${why}`, { since }), ...act, ...stay].join(' ')
    }
    case 'cannot-connect':
      return [t(`mailboxes.unreached.${unreachedReason(status.error)}`, { host: m.host }), retryText(t, status.retryAt, now), `${kept}.`].join(' ')
  }
}

/** The failures that lead to "cannot connect" (core, sync/retry.ts); any other reads as an odd answer. */
function unreachedReason(error: MailboxErrorCode) {
  return error === 'unreachable' || error === 'certificate-refused' || error === 'no-encryption' ? error : 'server-error'
}

/** "4 mailboxes. One needs you to sign in again, and one cannot be reached right now." */
export function mailboxesSummary(t: TFunction, mailboxes: readonly Pick<MailboxSummary, 'status'>[]): string {
  const count = mailboxes.length
  const signIn = mailboxes.filter((m) => m.status.state === 'sign-in-needed').length
  const connect = mailboxes.filter((m) => m.status.state === 'cannot-connect').length
  const total = t('mailboxes.summary.total', { count })
  if (count === 1 && signIn + connect === 1) return `${total} ${t(signIn ? 'mailboxes.summary.onlySignIn' : 'mailboxes.summary.onlyConnect')}`
  if (signIn > 0 && connect > 0) {
    return `${total} ${t('mailboxes.summary.both', { signIn: t('mailboxes.summary.signIn', { count: signIn }), connect: t('mailboxes.summary.connectAfter', { count: connect }) })}`
  }
  if (signIn > 0) return `${total} ${t('mailboxes.summary.signIn', { count: signIn })}.`
  if (connect > 0) return `${total} ${t('mailboxes.summary.connect', { count: connect })}.`
  return total
}

// ---------- the forms ----------

export interface MailboxForm {
  address: string
  password: string
  host: string
  /** As typed. */
  port: string
  security: MailSecurity
}

export const EMPTY_FORM: MailboxForm = { address: '', password: '', host: '', port: '993', security: 'tls' }

const USUAL_PORT: Record<MailSecurity, string> = { tls: '993', starttls: '143' }

/** Changing the security moves the port with it, unless the user typed another one. */
export function withSecurity(form: MailboxForm, security: MailSecurity): MailboxForm {
  return { ...form, security, port: form.port.trim() === USUAL_PORT[form.security] ? USUAL_PORT[security] : form.port }
}

export type FieldProblem = 'address' | 'password' | 'passwordCharacters' | 'host' | 'hostForm' | 'port'
export type FieldProblems = Partial<Record<'address' | 'password' | 'host' | 'port', FieldProblem>>

export const isAddress = (text: string): boolean => text.trim().length <= MAIL_LIMITS.address && parseSender(text)?.kind === 'address'

/**
 * The password to send. Google shows an app password in four groups, and pasting it brings the
 * spaces along: they are not part of it. Any other password is sent exactly as typed.
 */
export function cleanPassword(provider: MailProvider, password: string): string {
  const joined = password.replace(/\s+/g, '')
  return provider === 'gmail' && /^[a-z]{16}$/i.test(joined) ? joined : password
}

/** The password alone: a mailbox already added is given a new one. */
export function checkPassword(password: string): FieldProblems {
  if (password === '') return { password: 'password' }
  return password.length > 1024 || /\p{Cc}/u.test(password) ? { password: 'passwordCharacters' } : {}
}

/** What can be told from the form alone, with the contract's own rules; empty when it can be sent. */
export function checkForm(provider: MailProvider, form: MailboxForm): FieldProblems {
  const problems = checkPassword(form.password)
  if (!isAddress(form.address)) problems.address = 'address'
  if (provider === 'other') {
    const host = form.host.trim().toLowerCase()
    if (host === '') problems.host = 'host'
    else if (!MailHostSchema.safeParse(host).success) problems.host = 'hostForm'
    if (parsePort(form.port) === null) problems.port = 'port'
  }
  return problems
}

export function parsePort(text: string): number | null {
  const parsed = /^\d{1,5}$/.test(text.trim()) ? MailPortSchema.safeParse(Number(text)) : undefined
  return parsed?.success ? parsed.data : null
}

/** The request a checked form makes, or null when the contract would refuse it. */
export function mailboxCreate(provider: MailProvider, form: MailboxForm): MailboxCreate | null {
  const common = { provider, address: form.address, password: cleanPassword(provider, form.password) }
  const parsed = MailboxCreateSchema.safeParse(provider === 'other' ? { ...common, host: form.host, port: parsePort(form.port), security: form.security } : common)
  return parsed.success ? parsed.data : null
}

/** The application id as typed: null for Aide's own, undefined when it is not one. */
export function parseApplicationId(text: string): string | null | undefined {
  const id = text.trim().toLowerCase()
  if (id === '') return null
  const parsed = MailSettingsSchema.shape.microsoftClientId.safeParse(id)
  return parsed.success ? parsed.data : undefined
}

/** Where each provider's app passwords are made. Opened in the system's browser. */
export const APP_PASSWORD_PAGES = {
  gmail: 'https://myaccount.google.com/apppasswords',
  fastmail: 'https://app.fastmail.com/settings/security',
  icloud: 'https://account.apple.com/account/manage',
} as const satisfies Partial<Record<MailProvider, string>>

/** The host a link leads to, read from the link itself: what its label shows. */
export const hostOf = (url: string): string => new URL(url).host
