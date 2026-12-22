// Requests and responses of the mail API (stage 3), with the conventions of money-api.ts: strict
// requests, query values as strings. Emails are the one list paged by a cursor and not by an
// offset, since new mail arrives between two pages. The records are in mail.ts.
//
// A password travels one way. MailboxCreateSchema and MailboxPatchSchema are the only schemas
// with a field for one, and both are requests; no response and no event can carry it. The
// Microsoft sign-in never passes a code or a token through here either.
import { z } from 'zod'
import { IdSchema, ImportRunSchema } from './finance.js'
import {
  BackfillDaysSchema,
  ContactRoleSchema,
  ContactSchema,
  EmailSchema,
  EmailSummarySchema,
  ImportanceSettingsSchema,
  MAIL_LIMITS,
  MailboxErrorCodeSchema,
  MailboxSchema,
  MailHostSchema,
  MailPortSchema,
  MailProviderSchema,
  MailSecuritySchema,
  MailSettingsSchema,
  parseSender,
  SenderOverrideSchema,
  SignInModeSchema,
  TriageGroupSchema,
  type MailboxErrorCode,
} from './mail.js'
import type { ApiErrorCode } from './contract.js'
import { IsoDateSchema, TimestampSchema } from './dates.js'
import { CsvPreviewRequestSchema, ImportAnswersSchema, PagingQuerySchema } from './money-api.js'

const Count = z.number().int().nonnegative()
const listOf = <T extends z.ZodType>(item: T) => z.strictObject({ items: z.array(item) })
const hasChange = (p: object) => Object.values(p).some((v) => v !== undefined)

// Mailboxes

export const MailboxSummarySchema = MailboxSchema.extend({
  /** Every email kept, whatever its status: what removing the mailbox would delete. */
  emailCount: Count,
  /** When the newest one was received. */
  lastEmailAt: TimestampSchema.nullable(),
})
export type MailboxSummary = z.infer<typeof MailboxSummarySchema>

export const MailboxListSchema = listOf(MailboxSummarySchema)
export type MailboxList = z.infer<typeof MailboxListSchema>

/** How a mailbox of each provider is added. */
export const MailPresetSchema = z.strictObject({
  provider: MailProviderSchema,
  signInMode: SignInModeSchema,
  /** Null for `other`, whose server the user types in. */
  server: z.strictObject({ host: MailHostSchema, port: MailPortSchema, security: MailSecuritySchema }).nullable(),
})
export type MailPreset = z.infer<typeof MailPresetSchema>

export const MailPresetListSchema = listOf(MailPresetSchema)
export type MailPresetList = z.infer<typeof MailPresetListSchema>

// Overview

export const MAIL_OVERVIEW_LATEST = 3

/** What the Inbox header, its badge and Today show, in one answer. */
export const MailOverviewSchema = z.strictObject({
  /** Mail's own data mode: `sample` until the first mailbox exists. */
  dataMode: z.enum(['sample', 'live']),
  mailboxes: z.strictObject({ total: Count, upToDate: Count }),
  /** Those that need the user, or that cannot be reached: "Check" items on Today. */
  needAttention: z.array(MailboxSummarySchema),
  /** When the newest email of any mailbox was received. */
  lastEmailAt: TimestampSchema.nullable(),
  /** Neither handled nor gone. */
  toRead: z.strictObject({ important: Count, unsorted: Count }),
  /** The newest important ones still to read, for Today: MAIL_OVERVIEW_LATEST at most. */
  latestImportant: z.array(EmailSummarySchema),
  /** Received in the last `filteredDays` days. */
  filtered: Count,
  filteredDays: z.number().int().positive(),
  /** Where that period starts: as `since`, it makes the filtered list hold exactly those. */
  filteredSince: TimestampSchema,
  /** Mail of each category in the same period, shown or filtered: the figures beside the switches. */
  categories: z.strictObject({ newsletter: Count, promotion: Count, automated: Count }),
})
export type MailOverview = z.infer<typeof MailOverviewSchema>

// Adding, changing and removing a mailbox

const AddressInput = z
  .string()
  .trim()
  .max(MAIL_LIMITS.address)
  .refine((s) => parseSender(s)?.kind === 'address', 'Expected an email address')
/** Write-only. Control characters are refused: no password has them, and they could end a protocol line. */
const PasswordInput = z.string().min(1).max(1024).regex(/^\P{Cc}+$/u, 'Has a control character')
const HostInput = z.string().trim().toLowerCase().pipe(MailHostSchema)

/**
 * Adds a mailbox read with a password. The connection is tried first: a failure answers one of
 * the MAIL_* codes and nothing is saved. Outlook is added by a sign-in (MailSignInStart).
 */
export const MailboxCreateSchema = z.discriminatedUnion('provider', [
  z.strictObject({ provider: z.enum(['gmail', 'fastmail', 'icloud']), address: AddressInput, password: PasswordInput }),
  z.strictObject({
    provider: z.literal('other'),
    address: AddressInput,
    password: PasswordInput,
    host: HostInput,
    port: MailPortSchema,
    security: MailSecuritySchema,
  }),
])
export type MailboxCreate = z.infer<typeof MailboxCreateSchema>

/**
 * A new password, or a new server for an `other` mailbox. Tried before it is saved, as above. A
 * change of server needs the password typed again, so a stored one is never sent somewhere new.
 * `backfillDays` alone needs no password: with more days, the older mail is read; with fewer,
 * what was read stays. The address cannot change: another one is another mailbox.
 */
export const MailboxPatchSchema = z
  .strictObject({
    password: PasswordInput.optional(),
    host: HostInput.optional(),
    port: MailPortSchema.optional(),
    security: MailSecuritySchema.optional(),
    backfillDays: BackfillDaysSchema.optional(),
  })
  .refine(hasChange, 'Nothing to change')
  .refine(
    ({ password, host, port, security }) => password !== undefined || !hasChange({ host, port, security }),
    'A change of server needs the password again',
  )
export type MailboxPatch = z.infer<typeof MailboxPatchSchema>

/** Removing a mailbox deletes its mail, cursor and secret: `DELETE …?confirm=true`, else 400 CONFIRMATION_REQUIRED. */
export const MailboxDeleteQuerySchema = z.strictObject({ confirm: z.literal('true') })
export type MailboxDeleteQuery = z.infer<typeof MailboxDeleteQuerySchema>

export const MailboxDeletedSchema = z.strictObject({ mailboxId: IdSchema, emailsDeleted: Count })
export type MailboxDeleted = z.infer<typeof MailboxDeletedSchema>

/** The code a refused add or update answers with, for each reason a mailbox cannot be read. */
export const MAILBOX_API_ERRORS = {
  'wrong-password': 'MAIL_WRONG_PASSWORD',
  'app-password-required': 'MAIL_APP_PASSWORD_REQUIRED',
  'sign-in-expired': 'MAIL_SIGN_IN_EXPIRED',
  'imap-disabled': 'MAIL_IMAP_DISABLED',
  'certificate-refused': 'MAIL_CERTIFICATE_REFUSED',
  'no-encryption': 'MAIL_NO_ENCRYPTION',
  unreachable: 'MAIL_UNREACHABLE',
  'server-error': 'MAIL_SERVER_ERROR',
} as const satisfies Record<MailboxErrorCode, ApiErrorCode>

// The Microsoft sign-in

/** Where a Microsoft sign-in starts. The shell opens this page and no other for it. */
export const MICROSOFT_AUTHORIZE_URL = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize'
/** That page with encoded parameters, and nothing a browser could read as another address. */
const AUTHORIZE_URL = /^https:\/\/login\.microsoftonline\.com\/common\/oauth2\/v2\.0\/authorize\?[\w%&=.~*+-]+$/

/**
 * Signs in to a new Outlook mailbox, whose address the user types, or again to an existing one.
 * Aide does not ask Microsoft who signed in: that would be one permission more.
 */
export const MailSignInStartSchema = z
  .strictObject({
    provider: z.literal('outlook'),
    address: AddressInput.optional(),
    mailboxId: IdSchema.optional(),
  })
  .refine((s) => (s.address === undefined) !== (s.mailboxId === undefined), 'Expected an address or a mailbox')
export type MailSignInStart = z.infer<typeof MailSignInStartSchema>

export const MailSignInErrorSchema = z.enum([
  /** The user closed or refused Microsoft's page, or pressed Cancel. */
  'cancelled',
  'timed-out',
  /** Microsoft refused the request, or its answer was not the one expected. */
  'refused',
  /** The mail server refused the sign-in for this address: it was most likely made with another account. */
  'other-account',
  /** This account is already added. */
  'already-added',
  ...MailboxErrorCodeSchema.options,
])
export type MailSignInError = z.infer<typeof MailSignInErrorSchema>

/**
 * One sign-in, from the moment the browser is to open until it ends. The core's own listener
 * receives Microsoft's answer; the interface only watches the state.
 */
export const MailSignInSchema = z.discriminatedUnion('state', [
  z.strictObject({
    id: IdSchema,
    state: z.literal('waiting'),
    /** The page to open in the system browser. */
    authorizeUrl: z.string().max(4096).regex(AUTHORIZE_URL, "Expected Microsoft's sign-in page"),
    expiresAt: TimestampSchema,
  }),
  z.strictObject({ id: IdSchema, state: z.literal('done'), mailboxId: IdSchema }),
  z.strictObject({ id: IdSchema, state: z.literal('failed'), error: MailSignInErrorSchema }),
])
export type MailSignIn = z.infer<typeof MailSignInSchema>

// Emails

/** The place after an email of the list, by when it was received, then by id. Pass it back as it came. */
export const EmailCursorSchema = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, 'Expected the nextCursor of a page')

/**
 * Newest first. Emails gone from the server are never listed. "To read" is two lists, each with
 * its own pages: `group=important&status=open`, then `group=unsorted&status=open`.
 */
export const EmailQuerySchema = PagingQuerySchema.pick({ limit: true }).extend({
  cursor: EmailCursorSchema.optional(),
  /** Received at this moment or later. */
  since: TimestampSchema.optional(),
  group: TriageGroupSchema.optional(),
  mailboxId: IdSchema.optional(),
  status: z.enum(['open', 'handled']).optional(),
})
export type EmailQuery = z.infer<typeof EmailQuerySchema>

export const EmailPageSchema = z.strictObject({
  items: z.array(EmailSummarySchema),
  /** Of the whole list, not of the page. */
  total: Count,
  limit: Count,
  /** For the next page; null on the last one. Mail that arrives meanwhile moves nothing: it is before the first page. */
  nextCursor: EmailCursorSchema.nullable(),
})
export type EmailPage = z.infer<typeof EmailPageSchema>

export const EmailDetailSchema = z.strictObject({
  email: EmailSchema,
  /** What applies to its sender, the most specific first: the address, its domain, the domains that one is under. */
  contacts: z.array(ContactSchema),
  /**
   * The import run of each statement attachment that has one, with its figures, its accounts and,
   * when it failed, its error. The dates are those of the transactions it added; null when it
   * added none.
   */
  imports: z.array(z.strictObject({ index: Count, run: ImportRunSchema, firstDate: IsoDateSchema.nullable(), lastDate: IsoDateSchema.nullable() })),
})
export type EmailDetail = z.infer<typeof EmailDetailSchema>

/** "Mark as handled", and its undo. Kept in Aide only: nothing changes in the mailbox. */
export const EmailPatchSchema = z.strictObject({ handled: z.boolean() })
export type EmailPatch = z.infer<typeof EmailPatchSchema>

/**
 * Corrects where one message went: `show` ("Show it anyway"), `hide` ("This was not important"),
 * or `reset`, which withdraws the correction. A rule for the sender is a contact instead.
 */
export const EmailCorrectionSchema = z.strictObject({ action: z.enum(['show', 'hide', 'reset']) })
export type EmailCorrection = z.infer<typeof EmailCorrectionSchema>

/** Imports a statement attachment, with the answers a first try asked for. Answers an ImportResult. */
export const EmailStatementImportSchema = z.strictObject({
  answers: ImportAnswersSchema.optional(),
  /** "Import, and mark the sender as a bank". */
  markAsBank: z.boolean().optional(),
})
export type EmailStatementImport = z.infer<typeof EmailStatementImportSchema>

/** Reads a statement attachment with a profile being edited, and writes nothing. Answers a CsvPreviewResult. */
export const EmailStatementPreviewSchema = CsvPreviewRequestSchema

// Contacts

/** Every contact with a rule, or every one with `all=true`. */
export const ContactQuerySchema = z.strictObject({ all: z.enum(['true', 'false']).transform((v) => v === 'true').optional() })
export type ContactQuery = z.infer<typeof ContactQuerySchema>

export const ContactListSchema = listOf(ContactSchema)
export type ContactList = z.infer<typeof ContactListSchema>

const rule = {
  override: SenderOverrideSchema.nullable().optional(),
  role: ContactRoleSchema.nullable().optional(),
  name: z.string().trim().min(1).max(MAIL_LIMITS.name).nullable().optional(),
}

/**
 * Sets a rule for a sender: "always show", "never show", "bank". A sender that already has a
 * contact keeps the fields left out, so pressing the same button twice changes nothing.
 */
export const ContactPutSchema = z
  .strictObject({
    /** An address, or a domain. */
    sender: z.string().max(MAIL_LIMITS.address).refine((s) => parseSender(s) !== undefined, 'Expected an address or a domain'),
    ...rule,
    /** The email the rule was set from, for the feedback record. */
    emailId: IdSchema.optional(),
  })
  .refine((c) => c.override !== undefined || c.role !== undefined, 'No rule given')
export type ContactPut = z.infer<typeof ContactPutSchema>

export const ContactPatchSchema = z.strictObject({ ...rule, notes: z.string().max(2000).nullable().optional() }).refine(hasChange, 'Nothing to change')
export type ContactPatch = z.infer<typeof ContactPatchSchema>

// Settings

export const ImportanceSettingsPatchSchema = z
  .strictObject({ show: ImportanceSettingsSchema.shape.show.partial() })
  .refine((p) => hasChange(p.show), 'Nothing to change')
export type ImportanceSettingsPatch = z.infer<typeof ImportanceSettingsPatchSchema>

export const MailSettingsPatchSchema = MailSettingsSchema.partial().refine(hasChange, 'Nothing to change')
export type MailSettingsPatch = z.infer<typeof MailSettingsPatchSchema>
