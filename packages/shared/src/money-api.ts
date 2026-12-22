// Requests and responses of the money API (stage 1). The records themselves are in finance.ts,
// bank-profile.ts and import.ts; this file holds what wraps them on the wire: query strings,
// bodies, lists with paging and totals, and the analysis answers.
//
// Conventions:
// - Request bodies and query strings are strict: an unknown field is a 400, not ignored.
// - Query values arrive as strings. The schemas parse them (so `z.input` is what a client sends
//   and `z.infer` what the core reads); lists are comma-separated ("status=open,dismissed").
// - Paged lists answer `{ items, total, limit, offset }`; `total` counts every match.
// - Amounts are integer minor units, never summed across currencies as they are: totals come per
//   currency, and combined figures are converted to the display currency first (rates.ts), with
//   the rates they used and what they left out.
import { z } from 'zod'
import { BankProfileOriginSchema, BankProfileSchema, CsvPreviewSchema, CsvProfileSchema } from './bank-profile.js'
import { IsoDateSchema } from './dates.js'
import {
  AccountSchema,
  AccountTypeSchema,
  AlertKindSchema,
  AlertSchema,
  AlertStatusSchema,
  BalanceAnchorSchema,
  BalanceSourceSchema,
  CategorySchema,
  ForecastSchema,
  IdSchema,
  ImportErrorSchema,
  ImportRunSchema,
  MerchantSchema,
  MonthlyEstimateLineSchema,
  MonthlyEstimateSchema,
  RecurringSchema,
  RecurringStateSchema,
  TransactionSchema,
} from './finance.js'
import { CurrencySchema, MinorSchema } from './money.js'
import { ExchangeRatesSchema } from './rates.js'
import { MailAddressSchema } from './mail.js'

const Count = z.number().int().nonnegative()

export const DEFAULT_PAGE_LIMIT = 100
export const MAX_PAGE_LIMIT = 1000

// Query-string parts

const QueryInt = (max: number) =>
  z
    .string()
    .regex(/^\d{1,9}$/, 'Expected a whole number')
    .transform(Number)
    .pipe(z.number().int().min(0).max(max))
const QueryMinor = z
  .string()
  .regex(/^-?\d{1,15}$/, 'Expected an amount in minor units')
  .transform(Number)
const QueryText = z.string().trim().min(1).max(100)
const QueryBool = z.enum(['true', 'false']).transform((v) => v === 'true')
/** A comma-separated list of enum values: "open,dismissed". */
function queryList<T extends z.ZodType<string, string>>(values: T) {
  return z
    .string()
    .transform((s) => s.split(',').map((v) => v.trim()))
    .pipe(z.array(values).min(1).max(20))
}

export const PagingQuerySchema = z.strictObject({
  limit: QueryInt(MAX_PAGE_LIMIT).optional(),
  offset: QueryInt(1_000_000_000).optional(),
})
export type PagingQuery = z.infer<typeof PagingQuerySchema>

const pageOf = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), total: Count, limit: Count, offset: Count })

const listOf = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item) })

/** A shipped profile's id ("fr/example-bank") or a user profile's UUID. */
export const BankProfileIdSchema = z.union([IdSchema, z.string().regex(/^[a-z]{2}\/[a-z0-9]+(?:-[a-z0-9]+)*$/)])

// Accounts

/** An account's balance today: the nearest anchor plus or minus the transactions between. */
export const AccountBalanceSchema = z.object({
  date: IsoDateSchema,
  amountMinor: MinorSchema,
  /** The anchor the figure rests on: a statement balance or one the user typed in. */
  anchorDate: IsoDateSchema,
  anchorSource: BalanceSourceSchema,
})
export type AccountBalance = z.infer<typeof AccountBalanceSchema>

export const AccountSummarySchema = AccountSchema.extend({
  /** Null until a statement or the user gives a balance: the interface can ask for one. */
  balance: AccountBalanceSchema.nullable(),
  firstTransactionDate: IsoDateSchema.nullable(),
  lastTransactionDate: IsoDateSchema.nullable(),
  /**
   * The latest day the account has data for, its last transaction or balance, at most today:
   * "updated Dec 9". The day the stale alert and missed payments are judged at.
   */
  lastDataDate: IsoDateSchema.nullable(),
  transactionCount: Count,
  /** The last four characters of the account number (`externalId`), for "••• 4417"; null without one. */
  numberEnding: z.string().min(1).max(4).nullable(),
})
export type AccountSummary = z.infer<typeof AccountSummarySchema>

/**
 * What a converted figure rests on. `rates` is null when nothing needed converting or no rates
 * are stored yet; otherwise it holds the rates used, for the currencies concerned only.
 */
const conversion = {
  /** The display currency. */
  currency: CurrencySchema,
  rates: ExchangeRatesSchema.nullable(),
}

/** Why an account is not in a combined figure. */
export const LeftOutReasonSchema = z.enum([
  /** No statement balance and none typed in. */
  'no-balance',
  /** Its currency is not the display currency and there is no rate for it (none fetched yet, offline). */
  'no-rate',
])
export type LeftOutReason = z.infer<typeof LeftOutReasonSchema>

export const LeftOutAccountSchema = z.object({ accountId: IdSchema, currency: CurrencySchema, reason: LeftOutReasonSchema })
export type LeftOutAccount = z.infer<typeof LeftOutAccountSchema>

/**
 * Every account's balance together, in the display currency (spec §7.8). A credit card's balance
 * counts as it is, a debt being negative. Accounts without a balance, or without a rate for their
 * currency, are left out and named, so the interface can say what the figure does not cover.
 */
export const CombinedTotalSchema = z.object({
  ...conversion,
  amountMinor: MinorSchema,
  /** The accounts counted, in the order of the account list. */
  accounts: z.array(
    z.object({
      accountId: IdSchema,
      currency: CurrencySchema,
      /** In the account's own currency. */
      balanceMinor: MinorSchema,
      /** In the display currency. */
      amountMinor: MinorSchema,
      /** False for an account already in the display currency. */
      converted: z.boolean(),
    }),
  ),
  leftOut: z.array(LeftOutAccountSchema),
})
export type CombinedTotal = z.infer<typeof CombinedTotalSchema>

export const AccountListSchema = listOf(AccountSummarySchema).extend({ total: CombinedTotalSchema })
export type AccountList = z.infer<typeof AccountListSchema>

const AccountName = z.string().trim().min(1).max(120)
const Institution = z.string().trim().min(1).max(120)

export const AccountCreateSchema = z.strictObject({
  name: AccountName,
  currency: CurrencySchema,
  type: AccountTypeSchema.optional(),
  institution: Institution.nullable().optional(),
})
export type AccountCreate = z.infer<typeof AccountCreateSchema>

export const AccountPatchSchema = z
  .strictObject({
    /** The user's own name; null gives the account back its default label (an undo, or an emptied name). */
    name: AccountName.nullable().optional(),
    type: AccountTypeSchema.optional(),
    institution: Institution.nullable().optional(),
  })
  .refine((p) => Object.values(p).some((v) => v !== undefined), 'Nothing to change')
export type AccountPatch = z.infer<typeof AccountPatchSchema>

/**
 * Deleting an account deletes its transactions, balances, recurring series and alerts with it,
 * and stage 1 has no undo, so the request must say so: `DELETE …?confirm=true`. Without it the
 * answer is 400 CONFIRMATION_REQUIRED and nothing is deleted.
 */
export const AccountDeleteQuerySchema = z.strictObject({ confirm: z.literal('true') })
export type AccountDeleteQuery = z.infer<typeof AccountDeleteQuerySchema>

export const AccountDeletedSchema = z.object({
  accountId: IdSchema,
  transactionsDeleted: Count,
})
export type AccountDeleted = z.infer<typeof AccountDeletedSchema>

/** A balance the user typed in: the balance at the end of `date`. Replaces an earlier typed-in one for that day. */
export const ManualBalanceSchema = z.strictObject({
  date: IsoDateSchema,
  amountMinor: MinorSchema,
})
export type ManualBalance = z.infer<typeof ManualBalanceSchema>

export const BalanceGapSchema = z.object({
  fromDate: IsoDateSchema,
  toDate: IsoDateSchema,
  /** First anchor plus the transactions after it up to the second anchor's day. */
  expectedMinor: MinorSchema,
  /** The second anchor. */
  actualMinor: MinorSchema,
  differenceMinor: MinorSchema,
  currency: CurrencySchema,
  /** Estimated length of the missing period, when there is a basis for one. */
  missingDays: z.number().int().positive().optional(),
  missingFrom: IsoDateSchema.optional(),
  missingTo: IsoDateSchema.optional(),
})
export type BalanceGapInfo = z.infer<typeof BalanceGapSchema>

export const AccountAnchorsSchema = z.object({
  accountId: IdSchema,
  /** Oldest first. */
  anchors: z.array(BalanceAnchorSchema),
  gaps: z.array(BalanceGapSchema),
})
export type AccountAnchors = z.infer<typeof AccountAnchorsSchema>

export const ManualBalanceResultSchema = z.object({
  anchor: BalanceAnchorSchema,
  account: AccountSummarySchema,
})
export type ManualBalanceResult = z.infer<typeof ManualBalanceResultSchema>

// Transactions

export const TransactionQuerySchema = PagingQuerySchema.extend({
  accountId: IdSchema.optional(),
  /** Inclusive. */
  from: IsoDateSchema.optional(),
  /** Inclusive. */
  to: IsoDateSchema.optional(),
  merchantId: IdSchema.optional(),
  category: CategorySchema.optional(),
  importRunId: IdSchema.optional(),
  /** Words found in the description or the merchant's name, case ignored. */
  q: QueryText.optional(),
  /** Signed, inclusive: minAmount=-5000 with maxAmount=0 is "money out up to 50.00". */
  minAmount: QueryMinor.optional(),
  maxAmount: QueryMinor.optional(),
})
export type TransactionQuery = z.infer<typeof TransactionQuerySchema>

/** The matching transactions of one currency, every page together. */
export const CurrencyTotalsSchema = z.object({
  currency: CurrencySchema,
  count: Count,
  /** Money in, zero or more. */
  inMinor: MinorSchema.nonnegative(),
  /** Money out, zero or less. */
  outMinor: MinorSchema.nonpositive(),
})
export type CurrencyTotals = z.infer<typeof CurrencyTotalsSchema>

/** A transaction as the list shows it: with its merchant's name, and whether anything categorised it. */
export const TransactionListItemSchema = TransactionSchema.extend({
  merchantName: z.string().min(1).nullable(),
  /** Neither the user, a rule nor the model gave it a category: its `other` is a placeholder. */
  uncategorised: z.boolean(),
})
export type TransactionListItem = z.infer<typeof TransactionListItemSchema>

/**
 * The matching transactions of every currency together, in the display currency. Currencies
 * without a rate are left out of the sums and named.
 */
export const ConvertedTotalsSchema = z.object({
  ...conversion,
  inMinor: MinorSchema.nonnegative(),
  outMinor: MinorSchema.nonpositive(),
  convertedCurrencies: z.array(CurrencySchema),
  leftOutCurrencies: z.array(CurrencySchema),
})
export type ConvertedTotals = z.infer<typeof ConvertedTotalsSchema>

export const TransactionPageSchema = pageOf(TransactionListItemSchema).extend({
  totals: z.array(CurrencyTotalsSchema),
  combined: ConvertedTotalsSchema,
})
export type TransactionPage = z.infer<typeof TransactionPageSchema>

/**
 * The user's own category for one transaction; recategorising its merchant leaves it alone after
 * this. null withdraws it: the transaction takes its merchant's category again (an undo).
 */
export const TransactionPatchSchema = z.strictObject({ category: CategorySchema.nullable() })
export type TransactionPatch = z.infer<typeof TransactionPatchSchema>

// Import

export const DateOrderSchema = z.enum(['day-first', 'month-first'])
export type DateOrder = z.infer<typeof DateOrderSchema>

/**
 * The answers an import can carry: everything a `needs-input` or `needs-profile` result asks for.
 * The same object is sent with an upload and to import a file waiting in the watched folder.
 */
export const ImportAnswersSchema = z
  .strictObject({
    /** The account the file goes to (a `needs-input` result's candidates). */
    accountId: IdSchema.optional(),
    /** A new account for a file without an account number, instead of `accountId`. */
    newAccount: z
      .strictObject({ name: AccountName, type: AccountTypeSchema.optional(), institution: Institution.optional() })
      .optional(),
    currency: CurrencySchema.optional(),
    /** QIF only, when its dates read both ways. */
    dateOrder: DateOrderSchema.optional(),
    /** CSV: read with this saved or shipped profile (one of a `needs-profile` result's suggestions). */
    profileId: BankProfileIdSchema.optional(),
    /** CSV: the profile the user confirmed, possibly edited. Saved as a user profile with the import. */
    profile: z
      .strictObject({
        profile: CsvProfileSchema,
        name: z.string().trim().min(1).max(120).optional(),
        institution: Institution.optional(),
        country: z.string().regex(/^[A-Z]{2}$/).optional(),
      })
      .optional(),
  })
  .refine((o) => o.accountId === undefined || o.newAccount === undefined, 'accountId and newAccount are exclusive')
  .refine((o) => o.profileId === undefined || o.profile === undefined, 'profileId and profile are exclusive')
export type ImportAnswers = z.infer<typeof ImportAnswersSchema>

/**
 * An upload is the file's raw bytes as the request body (any content type, at most
 * MAX_UPLOAD_BYTES) and these options, JSON then percent-encoded (encodeURIComponent), in the
 * IMPORT_OPTIONS_HEADER header. The header may be absent: no options. The filename is a label
 * for the import history; the core never uses it to name or open a file.
 */
export const ImportUploadOptionsSchema = z.strictObject({
  filename: z.string().trim().min(1).max(255).optional(),
  answers: ImportAnswersSchema.optional(),
})
export type ImportUploadOptions = z.infer<typeof ImportUploadOptionsSchema>

export const IMPORT_OPTIONS_HEADER = 'x-aide-import-options'

/**
 * Reading a CSV file with a profile the user is still editing in the column check, to show the
 * rows and totals that profile would give. Nothing is written: no run, no profile, no
 * transaction. An upload sends the file's bytes again with this, JSON then percent-encoded, in
 * IMPORT_OPTIONS_HEADER; a file waiting in the watched folder sends it as the JSON body.
 */
export const CsvPreviewRequestSchema = z.strictObject({
  profile: CsvProfileSchema,
  /** For a file that names no currency: amounts are read with its decimals. Else two decimals. */
  currency: CurrencySchema.optional(),
})
export type CsvPreviewRequest = z.infer<typeof CsvPreviewRequestSchema>

export const CsvPreviewResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('preview'), preview: CsvPreviewSchema }),
  /**
   * The file cannot be read this way at all (no header with these columns, no readable row, not
   * a CSV file): the same codes an import would fail with.
   */
  z.object({ status: z.literal('failed'), error: ImportErrorSchema }),
])
export type CsvPreviewResult = z.infer<typeof CsvPreviewResultSchema>

/** Same as the core's statement size limit: larger files are refused before they are read. */
export const MAX_UPLOAD_BYTES = 16 * 1024 * 1024

/** Every other request body. */
export const MAX_JSON_BODY_BYTES = 64 * 1024

/** A run of the import history. */
export const ImportHistoryItemSchema = ImportRunSchema.extend({
  /**
   * The email the file came from. Null for a file from elsewhere, once the import is undone (the
   * email then offers the file again), or once the mailbox is removed. The core always gives it.
   */
  email: z.strictObject({ id: IdSchema, from: MailAddressSchema }).nullable().optional(),
})
export type ImportHistoryItem = z.infer<typeof ImportHistoryItemSchema>

export const ImportRunPageSchema = pageOf(ImportHistoryItemSchema)
export type ImportRunPage = z.infer<typeof ImportRunPageSchema>

// Bank profiles

export const BankProfileQuerySchema = z.strictObject({ origin: BankProfileOriginSchema.optional() })
export type BankProfileQuery = z.infer<typeof BankProfileQuerySchema>

export const BankProfileListSchema = listOf(BankProfileSchema)
export type BankProfileList = z.infer<typeof BankProfileListSchema>

// Merchants

export const MerchantTotalSchema = z.object({
  currency: CurrencySchema,
  count: Count,
  /** Signed sum: negative when the merchant is mostly money out. */
  totalMinor: MinorSchema,
})
export type MerchantTotal = z.infer<typeof MerchantTotalSchema>

export const MerchantSummarySchema = MerchantSchema.extend({
  transactionCount: Count,
  /** Per currency, every account together. */
  totals: z.array(MerchantTotalSchema),
})
export type MerchantSummary = z.infer<typeof MerchantSummarySchema>

export const MerchantQuerySchema = PagingQuerySchema.extend({
  /** Words in the name, key or an alias, case ignored. */
  q: QueryText.optional(),
  category: CategorySchema.optional(),
  /** true: only merchants nothing has categorised yet. */
  uncategorised: QueryBool.optional(),
  /** Only merchants with transactions in this account. */
  accountId: IdSchema.optional(),
})
export type MerchantQuery = z.infer<typeof MerchantQuerySchema>

export const MerchantPageSchema = pageOf(MerchantSummarySchema)
export type MerchantPage = z.infer<typeof MerchantPageSchema>

export const MerchantPatchSchema = z
  .strictObject({
    /** The display name; what resolves to the merchant does not change. */
    name: z.string().trim().min(1).max(120).optional(),
    /** Empty or null clears the note. */
    notes: z.string().max(2000).nullable().optional(),
    /** The user's category, applied to past transactions; null gives the choice back to the built-in rules. */
    category: CategorySchema.nullable().optional(),
  })
  .refine((p) => Object.values(p).some((v) => v !== undefined), 'Nothing to change')
export type MerchantPatch = z.infer<typeof MerchantPatchSchema>

/** "These two are the same": the merchant in the path is kept, `mergedId` is folded into it. */
export const MerchantMergeSchema = z.strictObject({ mergedId: IdSchema })
export type MerchantMerge = z.infer<typeof MerchantMergeSchema>

/** Undoes a merge for one alias: the key becomes a merchant of its own again. */
export const MerchantDetachSchema = z.strictObject({ key: z.string().min(1).max(200) })
export type MerchantDetach = z.infer<typeof MerchantDetachSchema>

export const MerchantDetachedSchema = z.object({
  merchant: MerchantSummarySchema,
  detached: MerchantSummarySchema,
})
export type MerchantDetached = z.infer<typeof MerchantDetachedSchema>

// Recurring series

export const RecurringQuerySchema = z.strictObject({
  accountId: IdSchema.optional(),
  state: queryList(RecurringStateSchema).optional(),
})
export type RecurringQuery = z.infer<typeof RecurringQuerySchema>

export const RecurringListSchema = listOf(RecurringSchema)
export type RecurringList = z.infer<typeof RecurringListSchema>

/** true: "this is not a recurring payment". false gives the series back to the analysis. */
export const RecurringPatchSchema = z.strictObject({ ignored: z.boolean() })
export type RecurringPatch = z.infer<typeof RecurringPatchSchema>

// Alerts

export const AlertQuerySchema = z.strictObject({
  accountId: IdSchema.optional(),
  status: queryList(AlertStatusSchema).optional(),
  kind: queryList(AlertKindSchema).optional(),
})
export type AlertQuery = z.infer<typeof AlertQuerySchema>

export const AlertListSchema = listOf(AlertSchema)
export type AlertList = z.infer<typeof AlertListSchema>

/** Dismiss (`dismissed`) or reopen (`open`). A resolved alert answers 409 CONFLICT. */
export const AlertPatchSchema = z.strictObject({ status: z.enum(['open', 'dismissed']) })
export type AlertPatch = z.infer<typeof AlertPatchSchema>

// Analysis

export const ANALYSIS_NOTE_CODES = [
  /** No balance anchor: no forecast, no low-balance check. The interface can ask for a balance. */
  'no-balance',
  /** A credit card has no forecast or low-balance check: its balance is a debt. */
  'credit-card',
  'no-transactions',
  /** The averages rest on less than 28 days of data. */
  'short-history',
  /** Too little history to say what is unusual: the unfamiliar-payment check did not run. */
  'unfamiliar-skipped',
] as const
export const AnalysisNoteSchema = z.object({ code: z.enum(ANALYSIS_NOTE_CODES) })
export type AnalysisNoteInfo = z.infer<typeof AnalysisNoteSchema>

export const ForecastResponseSchema = z.object({
  accountId: IdSchema,
  /** The date the analysis ran for, in the user's time zone. */
  today: IsoDateSchema,
  /** Null when there is nothing to project from: `notes` says why. */
  forecast: ForecastSchema.nullable(),
  notes: z.array(AnalysisNoteSchema),
})
export type ForecastResponse = z.infer<typeof ForecastResponseSchema>

export const EstimateResponseSchema = z.object({
  accountId: IdSchema,
  today: IsoDateSchema,
  estimate: MonthlyEstimateSchema,
  notes: z.array(AnalysisNoteSchema),
})
export type EstimateResponse = z.infer<typeof EstimateResponseSchema>

/** `GET /v1/estimate` takes no parameters; any is refused. */
export const CombinedEstimateQuerySchema = z.strictObject({})

/**
 * The monthly estimate of every account together, in the display currency: "committed this
 * month" and "day to day" across accounts. Each category line is the sum over accounts; the
 * totals are the sums of the lines. An account in a currency without a rate is left out and named.
 */
export const CombinedEstimateResponseSchema = z.object({
  ...conversion,
  today: IsoDateSchema,
  incomeMinor: MinorSchema.nonnegative(),
  /** Sum of the lines. */
  spendMinor: MinorSchema.nonnegative(),
  /** Committed recurring payments: the sum of the lines' fixed parts. */
  committedMinor: MinorSchema.nonnegative(),
  /** How many recurring payments `committedMinor` is made of. */
  committedCount: Count,
  /** The rest, averaged from day-to-day spending. */
  dayToDayMinor: MinorSchema.nonnegative(),
  /** The longest period, in days, any account's day-to-day average rests on; null with no data. */
  averageDays: z.number().int().positive().nullable(),
  lines: z.array(MonthlyEstimateLineSchema),
  accounts: z.array(z.object({ accountId: IdSchema, currency: CurrencySchema, converted: z.boolean() })),
  leftOut: z.array(LeftOutAccountSchema),
})
export type CombinedEstimateResponse = z.infer<typeof CombinedEstimateResponseSchema>
