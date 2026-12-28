// The records of the mail side (spec §6, §8): mailboxes, emails with their triage result,
// contacts with their rules, and feedback. No schema here has a field for a password or a token:
// a secret goes in through a request (mail-api.ts) and never comes out. The record schemas are
// strict, so one that slipped in is refused rather than passed on.
import { z } from 'zod'
import { TimestampSchema } from './dates.js'
import { IdSchema } from './finance.js'

const Count = z.number().int().nonnegative()

/** Limits on what is kept of a message. The core cuts longer values when it stores them. */
export const MAIL_LIMITS = {
  /** UTF-8 bytes of a message's text. */
  textBytes: 256 * 1024,
  subject: 1000,
  /** A person's name in a header. */
  name: 320,
  address: 320,
  /** Characters of the start of the text a list row shows. */
  snippet: 200,
  /** Addresses kept of each of To and Cc. */
  recipients: 100,
  attachments: 100,
  attachmentName: 255,
  links: 200,
  linkLabel: 300,
  linkUrl: 4096,
} as const

// Mailboxes

/** Which preset a mailbox was added with; `other` has its server typed in. */
export const MAIL_PROVIDERS = ['outlook', 'gmail', 'fastmail', 'icloud', 'other'] as const
export const MailProviderSchema = z.enum(MAIL_PROVIDERS)
export type MailProvider = z.infer<typeof MailProviderSchema>

/** `password`: a password or an app password. `oauth`: signed in with Microsoft in the browser. */
export const SignInModeSchema = z.enum(['oauth', 'password'])
export type SignInMode = z.infer<typeof SignInModeSchema>

/** Implicit TLS or STARTTLS. There is no unencrypted choice. */
export const MailSecuritySchema = z.enum(['tls', 'starttls'])
export type MailSecurity = z.infer<typeof MailSecuritySchema>

/** Why a mailbox cannot be read, as a code the interface puts into words. */
export const MAILBOX_ERROR_CODES = [
  'wrong-password',
  /** The provider wants an app password, not the account's own. */
  'app-password-required',
  /** The Microsoft sign-in was revoked or expired. */
  'sign-in-expired',
  /** IMAP is switched off for the account. */
  'imap-disabled',
  'certificate-refused',
  /** The server offers neither TLS nor STARTTLS. */
  'no-encryption',
  'unreachable',
  /** The server answered something unexpected. */
  'server-error',
] as const
export const MailboxErrorCodeSchema = z.enum(MAILBOX_ERROR_CODES)
export type MailboxErrorCode = z.infer<typeof MailboxErrorCodeSchema>

/** The first read of a mailbox: "320 of 870". */
export const SyncProgressSchema = z
  .strictObject({ done: Count, total: Count })
  .refine((p) => p.done <= p.total, 'More done than there is')
export type SyncProgress = z.infer<typeof SyncProgressSchema>

/** When the last sync that went through ended; null before the first. */
const lastSyncedAt = TimestampSchema.nullable()

export const MailboxStatusSchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('up-to-date'), lastSyncedAt }),
  /** `progress` during the first read only; null for a short catch-up, or before the count is known. */
  z.strictObject({ state: z.literal('syncing'), lastSyncedAt, progress: SyncProgressSchema.nullable() }),
  /** Nothing more arrives until the user acts. The mail already read stays. */
  z.strictObject({ state: z.literal('sign-in-needed'), lastSyncedAt, error: MailboxErrorCodeSchema }),
  /** Aide tries again by itself, at `retryAt` when that is planned. */
  z.strictObject({ state: z.literal('cannot-connect'), lastSyncedAt, error: MailboxErrorCodeSchema, retryAt: TimestampSchema.nullable() }),
])
export type MailboxStatus = z.infer<typeof MailboxStatusSchema>
export type MailboxState = MailboxStatus['state']

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?!$)|$)){4}$/

/**
 * A host name or an IPv4 address: never a URL, a path, a port or an IPv6 address. A name whose
 * last label is a number is refused unless it is a plain IPv4 address, since systems read
 * "2130706433", "0x7f.1" and "127.1" as addresses. Local and private ones are allowed: people run
 * mail servers on their own network, and what answers must still have a certificate for the name.
 */
export const MailHostSchema = z
  .string()
  .max(253)
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i, 'Expected a server name')
  .refine((host) => !/(?:^|\.)(?:\d+|0x[0-9a-f]*)$/i.test(host) || IPV4.test(host), 'Expected a server name or an IPv4 address')
export const MailPortSchema = z.number().int().min(1).max(65535)

/** How far back a mailbox is read when it is added. */
export const BackfillDaysSchema = z.union([z.literal(7), z.literal(30), z.literal(90)])
export type BackfillDays = z.infer<typeof BackfillDaysSchema>

const mailbox = {
  id: IdSchema,
  provider: MailProviderSchema,
  address: z.string().min(3).max(MAIL_LIMITS.address),
  signInMode: SignInModeSchema,
  host: MailHostSchema,
  port: MailPortSchema,
  security: MailSecuritySchema,
  /** How far back of the day it was added this mailbox is read: the setting as it was then, unless changed since. */
  backfillDays: BackfillDaysSchema,
  status: MailboxStatusSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
}

export const MailboxSchema = z.strictObject(mailbox)
export type Mailbox = z.infer<typeof MailboxSchema>

// Senders and rules

/** A rule is for one address, or for everyone at a domain and at the domains under it. */
export const SenderKindSchema = z.enum(['address', 'domain'])
export type SenderKind = z.infer<typeof SenderKindSchema>

export interface Sender {
  kind: SenderKind
  value: string
}

const LABEL = String.raw`[^\s@.,;:<>()"'\\/]+`
const DOMAIN = new RegExp(`^${LABEL}(?:\\.${LABEL})+$`, 'u')
// The local part is read loosely: real senders use characters the standard would quote.
const ADDRESS = new RegExp(`^[^\\s@<>",;]+@${LABEL}(?:\\.${LABEL})*$`, 'u')

/**
 * Reads what a user types as "address or domain": "Claire@Example.example" is an address,
 * "example.example" and "@example.example" are a domain. Lower-cased, as senders are compared.
 */
export function parseSender(input: string): Sender | undefined {
  const s = input.trim().toLowerCase()
  if (s.length > MAIL_LIMITS.address) return undefined
  if (ADDRESS.test(s)) return { kind: 'address', value: s }
  const domain = s.startsWith('@') ? s.slice(1) : s
  return DOMAIN.test(domain) ? { kind: 'domain', value: domain } : undefined
}

export const SenderOverrideSchema = z.enum(['always-show', 'never-show'])
export type SenderOverride = z.infer<typeof SenderOverrideSchema>

/** `bank`: a statement attached to this sender's mail is imported without asking. */
export const ContactRoleSchema = z.enum(['bank'])
export type ContactRole = z.infer<typeof ContactRoleSchema>

/** A sender Aide knows something about. The rules are the contacts with an override or a role. */
export const ContactSchema = z
  .strictObject({
    id: IdSchema,
    kind: SenderKindSchema,
    /** The address or the domain, lower-cased. */
    value: z.string().min(1).max(MAIL_LIMITS.address),
    name: z.string().min(1).max(MAIL_LIMITS.name).nullable(),
    override: SenderOverrideSchema.nullable(),
    role: ContactRoleSchema.nullable(),
    notes: z.string().max(2000).nullable(),
    createdAt: TimestampSchema,
    updatedAt: TimestampSchema,
  })
  .refine((c) => {
    const sender = parseSender(c.value)
    return sender?.kind === c.kind && sender.value === c.value
  }, 'The value is not a sender of this kind')
export type Contact = z.infer<typeof ContactSchema>

// Triage

/** The list a message is in. `unsorted` is where everything goes that nothing decided. */
export const TriageGroupSchema = z.enum(['important', 'unsorted', 'filtered'])
export type TriageGroup = z.infer<typeof TriageGroupSchema>

/** The kinds of mail headers can prove. Each has a switch in the importance settings. */
export const MAIL_CATEGORIES = ['newsletter', 'promotion', 'automated'] as const
export const MailCategorySchema = z.enum(MAIL_CATEGORIES)
export type MailCategory = z.infer<typeof MailCategorySchema>

/** What each stage can give as its reason. The interface puts the codes into words. */
export const HEADER_REASONS = [
  /** It has an unsubscribe header. */
  'list-unsubscribe',
  /** It was sent through a mailing list. */
  'list-id',
  /** It is marked as sent in bulk (Precedence). */
  'bulk-precedence',
  /** It is marked as an automatic reply (Auto-Submitted: auto-replied). */
  'auto-replied',
  /** It is marked as written by a program (Auto-Submitted: auto-generated). */
  'auto-generated',
  /** It comes from a no-reply address. */
  'no-reply-address',
] as const
export const RULE_REASONS = [
  'sender-always-show',
  'sender-never-show',
  'sender-bank',
  /** "Show it anyway", for this message only. */
  'shown-by-user',
  /** "This was not important", for this message only. */
  'hidden-by-user',
] as const

/**
 * Where a message went and why. Stage 0 reads the headers, stage 1 the user's rules (spec §8.3).
 * A message nothing said anything about is `unsorted` with no stage and no reason. One whose
 * category is switched to "show" is `unsorted` too, and keeps its category and reason.
 */
export const TriageSchema = z.discriminatedUnion('stage', [
  z.strictObject({ stage: z.null(), group: z.literal('unsorted'), reason: z.null(), category: z.null() }),
  z.strictObject({
    stage: z.literal(0),
    group: z.enum(['unsorted', 'filtered']),
    reason: z.enum(HEADER_REASONS),
    category: MailCategorySchema,
  }),
  z.strictObject({
    stage: z.literal(1),
    group: TriageGroupSchema,
    reason: z.enum(RULE_REASONS),
    /** Still what the headers prove: a newsletter the user always shows is a newsletter. */
    category: MailCategorySchema.nullable(),
  }),
])
export type Triage = z.infer<typeof TriageSchema>
export type TriageReason = NonNullable<Triage['reason']>

export const UNSORTED: Triage = { stage: null, group: 'unsorted', reason: null, category: null }

// Emails

/** One address of a header. Either part can be missing or odd: it is what the sender wrote. */
export const MailAddressSchema = z.strictObject({
  name: z.string().max(MAIL_LIMITS.name).nullable(),
  address: z.string().max(MAIL_LIMITS.address).nullable(),
})
export type MailAddress = z.infer<typeof MailAddressSchema>

/**
 * What became of an attachment that looks like a bank statement:
 * `pending`: from a bank sender, to be imported without asking, not done yet.
 * `offered`: from anyone else, imported only if the user says so.
 * `imported`: `importRunId` has the figures (null once that run is gone). It is the run of the
 *   folder or upload that brought the same file first, when there was one: see its `source`.
 * `needs-answer`: read, but the user must check the columns or answer a question first. Importing
 *   it again without answers tells which.
 * `failed`: refused, for the reason in `error` (an importer code, or one of the download's own).
 * `dismissed`: "Not now", or "Skip this file".
 */
export const StatementStateSchema = z.enum(['pending', 'offered', 'imported', 'needs-answer', 'failed', 'dismissed'])
export type StatementState = z.infer<typeof StatementStateSchema>

/** Why a statement is `failed`, beside the importer's own codes. */
export const STATEMENT_ERRORS = [
  /** Over the importer's limit. Not fetched when its listed size already says so. */
  'file-too-large',
  /** The server has something else than what the email listed. */
  'attachment-changed',
  /** The server did not give it, several times. */
  'download-failed',
] as const
export type StatementError = (typeof STATEMENT_ERRORS)[number]

export const AttachmentStatementSchema = z
  .strictObject({
    state: StatementStateSchema,
    importRunId: IdSchema.nullable(),
    error: z.string().regex(/^[a-z0-9-]{1,64}$/).nullable(),
    /** How many transactions that run added, when `imported` and the run is still there. */
    newCount: Count.optional(),
  })
  .refine((s) => (s.state === 'failed') === (s.error !== null), 'A failed statement has an error, and no other does')
export type AttachmentStatement = z.infer<typeof AttachmentStatementSchema>

/** An attachment by name, type and size. Its content is never kept. */
export const AttachmentSchema = z.strictObject({
  /** Its place in the message, from 0: how a request names it. */
  index: Count,
  /** A label only: never used to name or open a file. */
  name: z.string().max(MAIL_LIMITS.attachmentName).nullable(),
  /** The media type the sender declared, lower-cased: "application/pdf". */
  type: z.string().max(127),
  /** Bytes, when known. */
  size: Count.nullable(),
  /** An image the message places in its text (a logo, a signature): part of the text, not a file sent along. */
  inline: z.boolean().optional(),
  /** Null for an attachment that is not a statement. */
  statement: AttachmentStatementSchema.nullable(),
})
export type Attachment = z.infer<typeof AttachmentSchema>

/** A link of the message. The interface shows the real host beside the label. */
export const MailLinkSchema = z.strictObject({
  label: z.string().max(MAIL_LIMITS.linkLabel).nullable(),
  url: z.url({ protocol: /^https?$/ }).max(MAIL_LIMITS.linkUrl),
  /** Where the URL really leads, as a browser reads it (an international name in its "xn--" form). */
  host: z.string().min(1).max(MAIL_LIMITS.linkUrl),
  /** The label names another host than the one the URL leads to: worth a warning. */
  mismatch: z.boolean().optional(),
})
export type MailLink = z.infer<typeof MailLinkSchema>

/** `gone`: deleted or moved out of the inbox on the server, handled or not. Never listed. */
export const EmailStatusSchema = z.enum(['open', 'handled', 'gone'])
export type EmailStatus = z.infer<typeof EmailStatusSchema>

const emailHead = {
  id: IdSchema,
  mailboxId: IdSchema,
  from: MailAddressSchema,
  subject: z.string().max(MAIL_LIMITS.subject),
  /** When the server received it: what the lists are ordered by. */
  receivedAt: TimestampSchema,
  /** The start of the text, on one line. */
  snippet: z.string().max(MAIL_LIMITS.snippet),
  attachments: z.array(AttachmentSchema).max(MAIL_LIMITS.attachments),
  triage: TriageSchema,
  status: EmailStatusSchema,
}

/** An email as a list shows it. */
export const EmailSummarySchema = z.strictObject(emailHead)
export type EmailSummary = z.infer<typeof EmailSummarySchema>

export const EmailSchema = z.strictObject({
  ...emailHead,
  /** The Message-ID header, as sent. */
  messageId: z.string().min(1).nullable(),
  to: z.array(MailAddressSchema).max(MAIL_LIMITS.recipients),
  cc: z.array(MailAddressSchema).max(MAIL_LIMITS.recipients),
  /** The Date header: what the sender claims. */
  sentAt: TimestampSchema.nullable(),
  /** Plain text, at most MAIL_LIMITS.textBytes. Shown as text, never as HTML. */
  text: z.string(),
  /** The message was longer than that. */
  textTruncated: z.boolean(),
  links: z.array(MailLinkSchema).max(MAIL_LIMITS.links),
})
export type Email = z.infer<typeof EmailSchema>

// Settings

/**
 * The category switches: true shows that kind of mail (not sorted), false filters it out. A rule
 * for a sender always wins over them.
 */
export const ImportanceSettingsSchema = z.strictObject({
  show: z.strictObject({ newsletter: z.boolean(), promotion: z.boolean(), automated: z.boolean() } satisfies Record<MailCategory, z.ZodBoolean>),
})
export type ImportanceSettings = z.infer<typeof ImportanceSettingsSchema>

export const DEFAULT_IMPORTANCE: ImportanceSettings = { show: { newsletter: false, promotion: false, automated: true } }

export const MailSettingsSchema = z.strictObject({
  /** Used for the next mailbox added. */
  backfillDays: BackfillDaysSchema,
  /** The user's own Microsoft application id, or null for the one Aide ships. Not a secret. */
  microsoftClientId: z.uuid().nullable(),
})
export type MailSettings = z.infer<typeof MailSettingsSchema>

export const DEFAULT_MAIL_SETTINGS: MailSettings = { backfillDays: 30, microsoftClientId: null }

// Feedback

/** What the user corrected (spec §6, `feedback`). Recorded in stage 3, read from stage 4 on. */
export const FEEDBACK_ACTIONS = [
  'show-email',
  'hide-email',
  /** A correction of one message withdrawn. */
  'reset-email',
  'always-show-sender',
  'never-show-sender',
  'mark-bank',
  'unmark-bank',
  /** The sender's always or never show rule removed. */
  'clear-sender-override',
] as const
export const FeedbackActionSchema = z.enum(FEEDBACK_ACTIONS)
export type FeedbackAction = z.infer<typeof FeedbackActionSchema>

export const FeedbackSchema = z.strictObject({
  id: IdSchema,
  action: FeedbackActionSchema,
  /** The email it was said about; null when it was said in the settings, or the email is gone with its mailbox. */
  emailId: IdSchema.nullable(),
  contactId: IdSchema.nullable(),
  /** The address or domain concerned, kept when the email or the contact is not. */
  sender: z.string().min(1).max(MAIL_LIMITS.address).nullable(),
  /** What the correction replaced. */
  before: TriageSchema.nullable(),
  createdAt: TimestampSchema,
})
export type Feedback = z.infer<typeof FeedbackSchema>
