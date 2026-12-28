// The sample mailbox: invented emails in the shapes the core answers with, so the Inbox and Today
// have one rendering path. Kept in memory only: what the user does to it is gone with the window.
// Without React, so that the tests run without a browser.
import {
  parseSender,
  UNSORTED,
  type Attachment,
  type Contact,
  type ContactPut,
  type Email,
  type EmailCorrection,
  type EmailDetail,
  type EmailSummary,
  type ImportanceSettings,
  type MailCategory,
  type MailLink,
  type MailOverview,
  type Triage,
} from '@aide/shared'
import type { EmailParams } from './core'
import { fmtLong, inDays, startOfToday } from './dates'

/** What headers would prove of a real message. */
type Proof = { category: MailCategory; reason: Extract<Triage, { stage: 0 }>['reason'] }

interface Sample {
  id: string
  from: string
  address: string
  subject: string
  hoursAgo: number
  body: string
  proof?: Proof
  links?: MailLink[]
  attachments?: Attachment[]
  /** The reminder the reader offers for this email. */
  reminder?: { title: string; dueInDays: number }
}

export interface SampleEmail extends Omit<Email, 'triage' | 'snippet'> {
  proof: Proof | null
  correction: 'shown' | 'hidden' | null
  reminder?: Sample['reminder']
}

export interface SampleMail {
  /** When it was made, in milliseconds: its emails count their age from then. */
  startedAt: number
  emails: readonly SampleEmail[]
  contacts: readonly Contact[]
  show: ImportanceSettings['show']
}

const FILTERED_DAYS = 30
const HOUR = 3_600_000
const MAILBOX_ID = 'sample'

const NEWSLETTER: Proof = { category: 'newsletter', reason: 'list-unsubscribe' }
const PROMOTION: Proof = { category: 'promotion', reason: 'bulk-precedence' }
const AUTOMATED: Proof = { category: 'automated', reason: 'no-reply-address' }

// Sample mail is content, written in English whatever the interface language.
function samples(): Sample[] {
  const day = (n: number) => fmtLong(inDays(n), 'en')
  const toSaturday = (6 - startOfToday().getDay() + 7) % 7 || 7
  return [
    {
      id: 'e1',
      from: 'Aegis Insurance',
      address: 'billing@aegis-insurance.example',
      subject: 'Payment unsuccessful: action needed',
      hoursAgo: 3,
      body: `Hello,\n\nWe were unable to collect your monthly premium of 46.20 for policy HM-204418. Your card on file was declined.\n\nPlease update your payment method or pay manually before ${day(5)} to keep your home cover active. After that date the policy is suspended.\n\nAegis Insurance Billing`,
      links: [{ label: 'Your policy', url: 'https://clients.aegis-insurance.example/policy', host: 'clients.aegis-insurance.example' }],
      reminder: { title: 'Pay Aegis Insurance premium (46.20)', dueInDays: 1 },
    },
    {
      id: 'e2',
      from: 'Camille Roy',
      address: 'camille.roy@royaccounting.example',
      subject: 'Two documents missing for your tax return',
      hoursAgo: 5,
      body: `Hi,\n\nI'm finalising your return and I'm still missing two things:\n\n1. Your annual interest statement from the bank\n2. The receipt for the charitable donation you mentioned in March\n\nCould you send both by ${day(4)}? After that I can't guarantee we file before the deadline.\n\nThanks,\nCamille`,
      reminder: { title: 'Send interest statement + donation receipt to Camille', dueInDays: 3 },
    },
    {
      id: 'e3',
      from: 'Belmont Property Mgmt',
      address: 'tenants@belmont-pm.example',
      subject: 'Rent adjustment from 1 January',
      hoursAgo: 20,
      body: `Dear tenant,\n\nIn line with the annual index review, your monthly rent changes from 1,180.00 to 1,215.00 starting 1 January.\n\nIf you pay by standing order, please update the amount before the January payment.\n\nBelmont Property Management`,
      attachments: [{ index: 0, name: 'Rent-notice.pdf', type: 'application/pdf', size: 188_416, statement: null }],
      reminder: { title: 'Update rent standing order to 1,215', dueInDays: 20 },
    },
    {
      id: 'e4',
      from: 'Northwind Labs HR',
      address: 'hr@northwindlabs.example',
      subject: 'Benefits enrolment closes this week',
      hoursAgo: 26,
      body: `Hi all,\n\nA reminder that the benefits enrolment window closes on ${day(4)} at 18:00. If you do nothing, your current selections roll over, except the commuter benefit, which must be re-elected every year.\n\nHR Team`,
      reminder: { title: 'Re-elect commuter benefit in HR portal', dueInDays: 2 },
    },
    {
      id: 'e5',
      from: 'Your Bank',
      address: 'security@yourbank.example',
      subject: 'New sign-in to your account',
      hoursAgo: 49,
      body: `We noticed a sign-in to your online banking from a new device (Windows, Vilnius, LT).\n\nIf this was you, no action is needed. If not, change your password and contact us immediately.`,
      reminder: { title: 'Call bank: unknown sign-in + 249.00 charge', dueInDays: 0 },
    },
    {
      id: 'e6',
      from: 'Léa Martin',
      address: 'lea.martin@mail.example',
      subject: 'Dinner Saturday?',
      hoursAgo: 7,
      body: `Hey! We're getting a few people together Saturday around 19:30 at ours. Are you in? Let me know by Thursday so I can sort food.\n\nLéa`,
      reminder: { title: 'Dinner at Léa’s, 19:30', dueInDays: toSaturday },
    },
    {
      id: 'e7',
      from: 'Streamly',
      address: 'no-reply@streamly.example',
      subject: 'An update to your plan price',
      hoursAgo: 150,
      body: `Your Standard plan is now 15.99 per month (previously 13.49). The new price applies from your latest billing date. You can change or cancel your plan anytime in Account settings.`,
      proof: AUTOMATED,
      reminder: { title: 'Decide whether to keep Streamly at 15.99', dueInDays: 7 },
    },
    {
      id: 'e8',
      from: 'Okafor Dental',
      address: 'appointments@okafordental.example',
      subject: 'Appointment confirmed',
      hoursAgo: 30,
      body: `Your check-up with Dr. Okafor is confirmed for ${day(9)} at 09:30. Please arrive 10 minutes early. To reschedule, reply at least 24 hours before.`,
      reminder: { title: 'Dentist: Dr. Okafor, 09:30', dueInDays: 9 },
    },
    {
      id: 'e9',
      from: 'Parcelo',
      address: 'no-reply@parcelo.example',
      subject: 'Your parcel is out for delivery',
      hoursAgo: 2,
      body: 'Your parcel from Volt Electronics is out for delivery today between 13:00 and 17:00.',
      proof: AUTOMATED,
    },
    {
      id: 'e10',
      from: 'The Daily Digest',
      address: 'hello@dailydigest.example',
      subject: '5 things to know this morning',
      hoursAgo: 6,
      body: 'Markets, tech and the story everyone is talking about today…',
      proof: NEWSLETTER,
    },
    {
      id: 'e11',
      from: 'Atelier Nord',
      address: 'news@ateliernord.example',
      subject: '48 hours only: 30% off everything',
      hoursAgo: 9,
      body: 'Our winter sale starts now. Use code WINTER30 at checkout.',
      proof: PROMOTION,
    },
    {
      id: 'e12',
      from: 'CodeHost',
      address: 'notifications@codehost.example',
      subject: '[dynamic-cv] Dependency update available',
      hoursAgo: 12,
      body: 'A dependency in your repository has a new minor version available.',
      proof: { category: 'automated', reason: 'auto-generated' },
    },
    {
      id: 'e13',
      from: 'Pulse Fitness',
      address: 'members@pulsefitness.example',
      subject: 'New class schedule for December',
      hoursAgo: 28,
      body: 'Check out the new spin and yoga slots this December.',
      proof: NEWSLETTER,
    },
    {
      id: 'e14',
      from: 'Glide Rides',
      address: 'promo@gliderides.example',
      subject: 'We miss you: 20% off your next 3 rides',
      hoursAgo: 52,
      body: 'Come back and ride with 20% off, valid this week only.',
      proof: PROMOTION,
    },
  ]
}

function contact(id: string, value: string, name: string | null, rule: Pick<Contact, 'override' | 'role'>, at: string): Contact {
  return { id, kind: value.includes('@') ? 'address' : 'domain', value, name, ...rule, notes: null, createdAt: at, updatedAt: at }
}

/** The mailbox as it starts, as if its emails had arrived over the last days. */
export function startSampleMail(now: number): SampleMail {
  const at = new Date(now).toISOString()
  return {
    startedAt: now,
    emails: samples().map(({ id, from, address, subject, hoursAgo, body, proof = null, links = [], attachments = [], reminder }) => {
      const receivedAt = new Date(now - hoursAgo * HOUR).toISOString()
      return {
        id,
        mailboxId: MAILBOX_ID,
        messageId: null,
        from: { name: from, address },
        to: [],
        cc: [],
        subject,
        receivedAt,
        sentAt: receivedAt,
        text: body,
        textTruncated: false,
        links,
        attachments,
        status: 'open',
        proof,
        correction: null,
        ...(reminder && { reminder }),
      }
    }),
    contacts: [
      contact('c1', 'camille.roy@royaccounting.example', 'Camille Roy', { override: 'always-show', role: null }, at),
      contact('c2', 'aegis-insurance.example', null, { override: 'always-show', role: null }, at),
      contact('c3', 'security@yourbank.example', 'Your Bank', { override: null, role: 'bank' }, at),
    ],
    show: { newsletter: false, promotion: false, automated: true },
  }
}

// ---------- reading it, in the core's shapes ----------

/** The rules for an address, the most specific first, as the core orders them. */
function rulesFor(address: string | null, contacts: readonly Contact[]): Contact[] {
  const value = address?.toLowerCase() ?? ''
  const domain = value.slice(value.lastIndexOf('@') + 1)
  return contacts
    .filter((c) => (c.kind === 'address' ? c.value === value : domain === c.value || domain.endsWith(`.${c.value}`)))
    .sort((a, b) => Number(b.kind === 'address') - Number(a.kind === 'address') || b.value.length - a.value.length)
}

/** The core's order of decision (core, mail/triage/triage.ts), for the sample's few cases. */
function triageOf(e: SampleEmail, { contacts, show }: SampleMail): Triage {
  const category = e.proof?.category ?? null
  const ruled = rulesFor(e.from.address, contacts).find((c) => c.override !== null || c.role === 'bank')
  if (e.correction === 'hidden') return { stage: 1, group: 'filtered', reason: 'hidden-by-user', category }
  if (e.correction === 'shown') return { stage: 1, group: ruled !== undefined && ruled.override !== 'never-show' ? 'important' : 'unsorted', reason: 'shown-by-user', category }
  if (ruled?.override === 'always-show') return { stage: 1, group: 'important', reason: 'sender-always-show', category }
  if (ruled?.override === 'never-show') return { stage: 1, group: 'filtered', reason: 'sender-never-show', category }
  if (ruled !== undefined) return { stage: 1, group: 'important', reason: 'sender-bank', category }
  if (e.proof === null) return UNSORTED
  return { stage: 0, group: show[e.proof.category] ? 'unsorted' : 'filtered', ...e.proof }
}

function toEmail(e: SampleEmail, mail: SampleMail): Email {
  const { proof: _p, correction: _c, reminder: _r, ...email } = e
  return { ...email, snippet: e.text.replace(/\s+/g, ' ').slice(0, 200), triage: triageOf(e, mail) }
}

const toSummary = ({ id, mailboxId, from, subject, receivedAt, snippet, attachments, triage, status }: Email): EmailSummary => ({ id, mailboxId, from, subject, receivedAt, snippet, attachments, triage, status })

/** A whole list: the sample is short enough to need no pages. */
export function sampleEmails(mail: SampleMail, { group, status }: Pick<EmailParams, 'group' | 'status'> = {}): EmailSummary[] {
  return mail.emails
    .map((e) => toSummary(toEmail(e, mail)))
    .filter((e) => (group === undefined || e.triage.group === group) && (status === undefined || e.status === status))
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
}

export function sampleDetail(mail: SampleMail, id: string): EmailDetail | undefined {
  const e = mail.emails.find((x) => x.id === id)
  return e && { email: toEmail(e, mail), contacts: rulesFor(e.from.address, mail.contacts), imports: [] }
}

export const sampleReminder = (mail: SampleMail, id: string): Sample['reminder'] => mail.emails.find((e) => e.id === id)?.reminder

export function sampleOverview(mail: SampleMail): MailOverview {
  const important = sampleEmails(mail, { group: 'important', status: 'open' })
  const of = (c: MailCategory) => mail.emails.filter((e) => e.proof?.category === c).length
  return {
    dataMode: 'sample',
    mailboxes: { total: 0, upToDate: 0 },
    needAttention: [],
    lastEmailAt: null,
    toRead: { important: important.length, unsorted: sampleEmails(mail, { group: 'unsorted', status: 'open' }).length },
    latestImportant: important.slice(0, 3),
    filtered: sampleEmails(mail, { group: 'filtered' }).length,
    filteredDays: FILTERED_DAYS,
    filteredSince: new Date(mail.startedAt - FILTERED_DAYS * 24 * HOUR).toISOString(),
    categories: { newsletter: of('newsletter'), promotion: of('promotion'), automated: of('automated') },
  }
}

// ---------- acting on it ----------

const withEmail = (mail: SampleMail, id: string, patch: Partial<SampleEmail>): SampleMail => ({ ...mail, emails: mail.emails.map((e) => (e.id === id ? { ...e, ...patch } : e)) })

export const setSampleHandled = (mail: SampleMail, id: string, handled: boolean): SampleMail => withEmail(mail, id, { status: handled ? 'handled' : 'open' })

export const correctSample = (mail: SampleMail, id: string, action: EmailCorrection['action']): SampleMail =>
  withEmail(mail, id, { correction: action === 'show' ? 'shown' : action === 'hide' ? 'hidden' : null })

/** As the core's: the fields left out keep what the contact had. */
export function putSampleContact(mail: SampleMail, body: ContactPut, at: string): SampleMail {
  const sender = parseSender(body.sender)
  if (sender === undefined) return mail
  const known = mail.contacts.find((c) => c.value === sender.value)
  const next: Contact = {
    ...(known ?? contact(`c-${sender.value}`, sender.value, null, { override: null, role: null }, at)),
    ...(body.override !== undefined && { override: body.override }),
    ...(body.role !== undefined && { role: body.role }),
    ...(body.name !== undefined && { name: body.name }),
    updatedAt: at,
  }
  if (next.name === null && next.kind === 'address') next.name = mail.emails.find((e) => e.from.address === next.value)?.from.name ?? null
  return { ...mail, contacts: [...mail.contacts.filter((c) => c !== known), next] }
}

export const removeSampleContact = (mail: SampleMail, id: string): SampleMail => ({ ...mail, contacts: mail.contacts.filter((c) => c.id !== id) })

/** The contacts that are rules, as the core lists them. */
export const sampleRules = (mail: SampleMail): Contact[] =>
  mail.contacts.filter((c) => c.override !== null || c.role !== null).sort((a, b) => a.value.localeCompare(b.value))

export const patchSampleSwitches = (mail: SampleMail, show: Partial<ImportanceSettings['show']>): SampleMail => ({ ...mail, show: { ...mail.show, ...show } })
