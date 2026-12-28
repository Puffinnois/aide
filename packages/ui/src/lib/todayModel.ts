// What Today and the navigation show from the money and the mail data, worked out without React so the tests
// run without a browser. Same response shapes for live and sample data, as in ./moneyModel.
import type { TFunction } from 'i18next'
import { addDays, type Alert, type EmailSummary, type MailboxSummary, type MailOverview, type Recurring } from '@aide/shared'
import { fmtShort, iso } from './dates'
import { mailboxAction } from './mailboxModel'
import { fullTime, senderName, shorten, subjectOf } from './mailModel'
import { isSampleReminder } from './store'
import type { Reminder } from './types'

/** The Money badge: alerts still open, the same count as Money's "Needs a look · N". */
export function openAlertCount(items: readonly Pick<Alert, 'status'>[]): number {
  return items.filter((a) => a.status === 'open').length
}

/** One entry of "Coming up": a payment a recurring series expects, or a reminder falling due. */
export type ComingUpItem =
  | { kind: 'payment'; id: string; date: string; name: string; amountMinor: number; currency: string }
  | { kind: 'reminder'; id: string; date: string; name: string; sample: boolean }

export interface ComingUpOptions {
  /** Days ahead a payment is listed: today and the `horizon` days after it. */
  horizon?: number
  /** Days ahead a reminder counts as coming up; late ones always do. */
  reminderHorizon?: number
  limit?: number
}

/**
 * The next few things on the calendar, soonest first: payments of live series (not overdue ones,
 * which are alerts; not ignored or ended ones) expected from today on, and open reminders due soon.
 */
export function comingUp(
  recurring: readonly Recurring[],
  reminders: readonly Reminder[],
  currencies: ReadonlyMap<string, string>,
  today: string,
  { horizon = 14, reminderHorizon = 2, limit = 4 }: ComingUpOptions = {},
): ComingUpItem[] {
  const last = addDays(today, horizon)
  const payments: ComingUpItem[] = recurring
    .filter((r) => r.state === 'active' && r.nextExpectedDate >= today && r.nextExpectedDate <= last)
    .map((r) => ({
      kind: 'payment',
      id: r.id,
      date: r.nextExpectedDate,
      name: r.merchantName,
      amountMinor: r.usualAmountMinor,
      currency: currencies.get(r.accountId) ?? '',
    }))
  const dueBy = addDays(today, reminderHorizon)
  const due: ComingUpItem[] = reminders
    .filter((r) => !r.done && r.due <= dueBy)
    .map((r) => ({ kind: 'reminder', id: r.id, date: r.due, name: r.title, sample: isSampleReminder(r) }))
  return [...due, ...payments]
    .filter((i) => i.kind === 'reminder' || i.currency !== '')
    .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))
    .slice(0, limit)
}

const SEVERITY = { critical: 0, warning: 1, info: 2 }

/** The money alerts Today lists under "Needs your attention": open ones, most severe first. */
export function attentionAlerts(items: readonly Alert[], limit = 4): Alert[] {
  return items
    .filter((a) => a.status === 'open')
    .sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity] || b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit)
}

// ---------- mail ----------

type MailboxNeed = Pick<MailboxSummary, 'status' | 'signInMode' | 'provider' | 'address'>

/** A mailbox nothing more arrives from until the user signs in again; the others cannot be reached. */
const needsSignIn = (m: MailboxNeed) => m.status.state === 'sign-in-needed' && m.status.error !== 'imap-disabled'

/**
 * The briefing's sentence about mail: "3 emails from senders you always show are waiting, and one
 * mailbox needs you to sign in again." Null when there is nothing to say.
 */
export function mailBrief(t: TFunction, { dataMode, toRead, needAttention }: Pick<MailOverview, 'dataMode' | 'toRead' | 'needAttention'>): string | null {
  const count = toRead.important
  const mail = count === 0 ? null : t(dataMode === 'sample' ? 'today.brief.mailSample' : 'today.brief.mail', { count })
  const total = needAttention.length
  const signIn = needAttention.filter(needsSignIn).length
  const mailbox =
    total === 0
      ? null
      : signIn === total
        ? t('today.brief.signIn', { count: total })
        : needAttention.every((m) => m.status.state === 'cannot-connect')
          ? t('today.brief.connect', { count: total })
          : t('today.brief.attention', { count: total })
  if (mail !== null && mailbox !== null) return t('today.brief.both', { mail, mailbox })
  const part = mail ?? mailbox
  return part === null ? null : t('today.brief.one', { part: part.charAt(0).toLocaleUpperCase() + part.slice(1) })
}

export interface MailboxRow {
  id: string
  title: string
  detail: string
  /** Signing in again is what it needs; anything else is seen in Settings. */
  signIn: boolean
}

/** A "Check" row for a mailbox that needs the user, or that cannot be reached. */
export function mailboxRow(t: TFunction, m: MailboxNeed & Pick<MailboxSummary, 'id'>, locale: string): MailboxRow {
  const { address, status } = m
  const action = mailboxAction(m)
  const title =
    status.state === 'cannot-connect'
      ? t('today.mailbox.connect', { address })
      : action === 'signIn'
        ? t('today.mailbox.signIn', { address })
        : action === 'password'
          ? t(m.provider === 'other' ? 'today.mailbox.passwordOther' : 'today.mailbox.password', { address })
          : t('today.mailbox.imap', { address })
  const detail = status.lastSyncedAt === null ? t('today.mailbox.never') : t('today.mailbox.since', { date: fmtShort(iso(new Date(status.lastSyncedAt)), locale) })
  return { id: m.id, title, detail, signIn: action === 'signIn' || action === 'password' }
}

/** "Claire Lemaire: Two documents missing", then "Today at 09:12 · a sender you always show". */
export function mailRow(t: TFunction, e: EmailSummary, now: number, locale: string, sample: boolean): { title: string; detail: string } {
  const imported = e.attachments.find((a) => a.statement?.state === 'imported')?.statement
  const count = imported?.newCount
  const { reason } = e.triage
  const why = imported
    ? count === undefined
      ? t('today.mailReason.statementGone')
      : t('today.mailReason.statement', { count })
    : t(`today.mailReason.${reason === 'sender-bank' || reason === 'shown-by-user' ? reason : 'sender-always-show'}`)
  return {
    title: t('today.mailTitle', { from: senderName(t, e.from), subject: shorten(subjectOf(t, e.subject), 120) }),
    detail: t(sample ? 'today.mailDetailSample' : 'today.mailDetail', { when: fullTime(t, e.receivedAt, now, locale), reason: why }),
  }
}
