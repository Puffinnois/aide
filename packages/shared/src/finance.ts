// Money records as the core returns them. Amounts are integer minor units in the account's
// currency, negative for money out; dates are YYYY-MM-DD; timestamps are UTC ISO strings.
import { z } from 'zod'
import { IsoDateSchema, TimestampSchema } from './dates.js'
import { CurrencySchema, MinorSchema } from './money.js'

export const IdSchema = z.uuid()

export const CATEGORIES = [
  'income',
  'rent',
  'utilities',
  'subscriptions',
  'insurance',
  'groceries',
  'dining',
  'transport',
  'shopping',
  'health',
  'taxes',
  'fees',
  'cash',
  'transfers',
  'other',
] as const
export const CategorySchema = z.enum(CATEGORIES)
export type Category = z.infer<typeof CategorySchema>

/** Moving money between one's own accounts is not spending. */
export const NON_SPEND_CATEGORIES: readonly Category[] = ['transfers']

const Count = z.number().int().nonnegative()

// Accounts

export const AccountTypeSchema = z.enum(['checking', 'savings', 'credit-card', 'other'])
export type AccountType = z.infer<typeof AccountTypeSchema>

export const AccountSchema = z.object({
  id: IdSchema,
  name: z.string().min(1),
  /**
   * True when no one chose the name: an import named the account after its bank and number. The
   * interface then shows a label of its own, in the user's language ("Current account ··· 4417").
   */
  nameIsDefault: z.boolean(),
  institution: z.string().nullable(),
  type: AccountTypeSchema,
  currency: CurrencySchema,
  /** The bank's own account id, as a statement file gives it (OFX ACCTID, CAMT IBAN). */
  externalId: z.string().min(1).nullable(),
  /** The CSV profile used for this account's files, once one is known. */
  bankProfileId: z.string().min(1).nullable(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})
export type Account = z.infer<typeof AccountSchema>

// Transactions

/** How a transaction arrived. Only `file` and `manual` exist in stage 1. */
export const TransactionSourceSchema = z.enum(['file', 'manual', 'email', 'connector'])
export type TransactionSource = z.infer<typeof TransactionSourceSchema>

export const TransactionSchema = z.object({
  id: IdSchema,
  accountId: IdSchema,
  /** Booking date. */
  date: IsoDateSchema,
  amountMinor: MinorSchema,
  /** As the bank wrote it. The merchant carries the cleaned-up name. */
  description: z.string(),
  merchantId: IdSchema.nullable(),
  category: CategorySchema,
  /** Set when the user chose this transaction's category; recategorising its merchant leaves it alone. */
  categoryByUser: z.boolean(),
  /** Bank-supplied id (OFX FITID, CAMT AcctSvcrRef), when the format has one. */
  externalId: z.string().min(1).nullable(),
  /** Deduplication identity within the account (spec §7.4). */
  fingerprint: z.string().min(1),
  source: TransactionSourceSchema,
  importRunId: IdSchema.nullable(),
  createdAt: TimestampSchema,
})
export type Transaction = z.infer<typeof TransactionSchema>

// Balance anchors

export const BalanceSourceSchema = z.enum(['statement', 'manual', 'email', 'connector'])
export type BalanceSource = z.infer<typeof BalanceSourceSchema>

export const BalanceAnchorSchema = z.object({
  id: IdSchema,
  accountId: IdSchema,
  /** The balance at the end of this day, after every transaction booked on it. */
  date: IsoDateSchema,
  amountMinor: MinorSchema,
  source: BalanceSourceSchema,
  importRunId: IdSchema.nullable(),
  createdAt: TimestampSchema,
})
export type BalanceAnchor = z.infer<typeof BalanceAnchorSchema>

// Import runs

export const ImportFormatSchema = z.enum(['ofx', 'qfx', 'camt053', 'qif', 'csv'])
export type ImportFormat = z.infer<typeof ImportFormatSchema>

/** Where an imported file came from. */
export const ImportSourceSchema = z.enum(['watched-folder', 'upload', 'email', 'connector'])
export type ImportSource = z.infer<typeof ImportSourceSchema>

export const ImportStatusSchema = z.enum(['running', 'succeeded', 'failed', 'needs-profile'])
export type ImportStatus = z.infer<typeof ImportStatusSchema>

/** A problem that did not stop the import, such as a skipped row. Codes, not sentences. */
export const ImportWarningSchema = z.object({
  code: z.string().min(1),
  /** Source line or record index, counted from 1. */
  line: z.number().int().positive().optional(),
  detail: z.string().optional(),
})
export type ImportWarning = z.infer<typeof ImportWarningSchema>

export const ImportErrorSchema = z.object({
  code: z.string().min(1),
  detail: z.string().optional(),
})
export type ImportError = z.infer<typeof ImportErrorSchema>

export const ImportRunSchema = z.object({
  id: IdSchema,
  source: ImportSourceSchema,
  filename: z.string().nullable(),
  /** SHA-256 of the file's bytes, hex. */
  fileHash: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  format: ImportFormatSchema.nullable(),
  bankProfileId: z.string().min(1).nullable(),
  status: ImportStatusSchema,
  newCount: Count,
  knownCount: Count,
  conflictCount: Count,
  warnings: z.array(ImportWarningSchema),
  error: ImportErrorSchema.nullable(),
  /** Accounts the run wrote transactions or balances to. One file can hold several. */
  accountIds: z.array(IdSchema),
  startedAt: TimestampSchema,
  finishedAt: TimestampSchema.nullable(),
  /** When the user undid it: what it added is gone. The core always gives it. */
  undoneAt: TimestampSchema.nullable().optional(),
})
export type ImportRun = z.infer<typeof ImportRunSchema>

// Bank profiles: see bank-profile.ts, next to the CSV profile they carry.

// Merchants

/** Who chose a merchant's category. A user choice always wins over a rule or the model. */
export const CategorySourceSchema = z.enum(['rule', 'user', 'model'])
export type CategorySource = z.infer<typeof CategorySourceSchema>

export const MerchantSchema = z.object({
  id: IdSchema,
  /** Normalised payee, e.g. "netflix". Unique across keys and aliases. */
  key: z.string().min(1),
  /** Display name, e.g. "Netflix". */
  name: z.string().min(1),
  category: CategorySchema.nullable(),
  categorySource: CategorySourceSchema.nullable(),
  /** Other keys that resolve to this merchant, after the user merged them. */
  aliases: z.array(z.string().min(1)),
  notes: z.string().nullable(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})
export type Merchant = z.infer<typeof MerchantSchema>

// Recurring series

export const CadenceSchema = z.enum(['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'])
export type Cadence = z.infer<typeof CadenceSchema>

/** `ignored`: the user said this is not a recurring payment. */
export const RecurringStateSchema = z.enum(['active', 'overdue', 'ended', 'ignored'])
export type RecurringState = z.infer<typeof RecurringStateSchema>

export const RecurringSchema = z.object({
  id: IdSchema,
  accountId: IdSchema,
  /** Stable identity of the series within the account, derived by the analysis. */
  key: z.string().min(1),
  merchantId: IdSchema,
  merchantName: z.string().min(1),
  category: CategorySchema,
  cadence: CadenceSchema,
  /** Negative for a charge, positive for income. */
  usualAmountMinor: MinorSchema,
  lastAmountMinor: MinorSchema,
  /** The usual amount before the latest charge, when the latest one differs from it. */
  previousAmountMinor: MinorSchema.nullable(),
  firstDate: IsoDateSchema,
  lastDate: IsoDateSchema,
  nextExpectedDate: IsoDateSchema,
  occurrences: z.number().int().positive(),
  state: RecurringStateSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})
export type Recurring = z.infer<typeof RecurringSchema>

// Alerts

export const SeveritySchema = z.enum(['critical', 'warning', 'info'])
export type Severity = z.infer<typeof SeveritySchema>

export const AlertStatusSchema = z.enum(['open', 'dismissed', 'resolved'])
export type AlertStatus = z.infer<typeof AlertStatusSchema>

export const ALERT_KINDS = [
  'low-balance',
  'missed',
  'price-change',
  'unfamiliar',
  'duplicate',
  'stale',
  'balance-gap',
] as const
export const AlertKindSchema = z.enum(ALERT_KINDS)
export type AlertKind = z.infer<typeof AlertKindSchema>

/**
 * Fields every alert has. The kind-specific fields are data, not text: the interface turns each
 * kind into words in the chosen language. Amounts are signed like transactions.
 */
export const AlertBaseSchema = z.object({
  id: IdSchema,
  accountId: IdSchema,
  /** Derived from what the alert is about, so the same condition found twice is the same alert. */
  key: z.string().min(1),
  severity: SeveritySchema,
  status: AlertStatusSchema,
  transactionIds: z.array(IdSchema),
  /** When set, the alert offers a reminder due this many days after it was raised. */
  suggestDueInDays: z.number().int().nonnegative().optional(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
  dismissedAt: TimestampSchema.nullable(),
  resolvedAt: TimestampSchema.nullable(),
})

const ForecastEventSchema = z.object({
  label: z.string(),
  amountMinor: MinorSchema,
  merchantId: IdSchema.optional(),
  recurringId: IdSchema.optional(),
})
export type ForecastEvent = z.infer<typeof ForecastEventSchema>

const merchantRef = { merchantId: IdSchema, merchant: z.string().min(1) }

export const AlertSchema = z.discriminatedUnion('kind', [
  AlertBaseSchema.extend({
    kind: z.literal('low-balance'),
    /** The day of the lowest projected balance. */
    date: IsoDateSchema,
    balanceMinor: MinorSchema,
    bufferMinor: MinorSchema.nonnegative(),
    currency: CurrencySchema,
    /** The largest outgoing payment before the low point. */
    cause: ForecastEventSchema.optional(),
  }),
  AlertBaseSchema.extend({
    kind: z.literal('missed'),
    ...merchantRef,
    recurringId: IdSchema,
    amountMinor: MinorSchema,
    currency: CurrencySchema,
    expectedDate: IsoDateSchema,
    /** How many times the series had appeared before it was missed. */
    occurrences: z.number().int().positive(),
  }),
  AlertBaseSchema.extend({
    kind: z.literal('price-change'),
    ...merchantRef,
    recurringId: IdSchema,
    amountMinor: MinorSchema,
    previousMinor: MinorSchema,
    currency: CurrencySchema,
    /** Date of the first charge at the new amount. */
    date: IsoDateSchema,
  }),
  AlertBaseSchema.extend({
    kind: z.literal('unfamiliar'),
    ...merchantRef,
    amountMinor: MinorSchema,
    currency: CurrencySchema,
    date: IsoDateSchema,
    /** What the user usually spends in one payment, for comparison. */
    usualMinor: MinorSchema.optional(),
  }),
  AlertBaseSchema.extend({
    kind: z.literal('duplicate'),
    ...merchantRef,
    amountMinor: MinorSchema,
    currency: CurrencySchema,
    date: IsoDateSchema,
    count: z.number().int().min(2),
  }),
  AlertBaseSchema.extend({
    kind: z.literal('stale'),
    /** The latest date the account has data for. */
    lastDate: IsoDateSchema,
    /** The account's usual interval between new data, in days. */
    rhythmDays: z.number().int().positive(),
  }),
  AlertBaseSchema.extend({
    kind: z.literal('balance-gap'),
    fromDate: IsoDateSchema,
    toDate: IsoDateSchema,
    /** Second anchor minus (first anchor plus the transactions between). */
    differenceMinor: MinorSchema,
    currency: CurrencySchema,
    /** Estimated length of the missing period. */
    missingDays: z.number().int().positive().optional(),
  }),
])
export type Alert = z.infer<typeof AlertSchema>

// Forecast and monthly estimate

export const ForecastPointSchema = z.object({
  date: IsoDateSchema,
  balanceMinor: MinorSchema,
  /** False for history rebuilt from transactions, true for days after `today`. */
  projected: z.boolean(),
  events: z.array(ForecastEventSchema),
})
export type ForecastPoint = z.infer<typeof ForecastPointSchema>

export const ForecastSchema = z.object({
  accountId: IdSchema,
  currency: CurrencySchema,
  today: IsoDateSchema,
  points: z.array(ForecastPointSchema),
  /** The lowest projected point, with the events that lead to it. Null with no projection. */
  lowest: ForecastPointSchema.nullable(),
})
export type Forecast = z.infer<typeof ForecastSchema>

export const MonthlyEstimateLineSchema = z.object({
  category: CategorySchema,
  /** Expected spend in a month, as a positive amount. */
  monthlyMinor: MinorSchema.nonnegative(),
  /** The part of `monthlyMinor` that is committed recurring payments. */
  fixedMinor: MinorSchema.nonnegative(),
})
export type MonthlyEstimateLine = z.infer<typeof MonthlyEstimateLineSchema>

export const MonthlyEstimateSchema = z.object({
  accountId: IdSchema,
  currency: CurrencySchema,
  /** Expected recurring income in a month. */
  incomeMinor: MinorSchema.nonnegative(),
  /** Sum of the lines. Transfers are left out. */
  spendMinor: MinorSchema.nonnegative(),
  lines: z.array(MonthlyEstimateLineSchema),
  /** How many recurring payments make up the lines' fixed parts. */
  committedCount: Count,
  /** Days of data the day-to-day average rests on (at most about three months); null with none. */
  averageDays: z.number().int().positive().nullable(),
})
export type MonthlyEstimate = z.infer<typeof MonthlyEstimateSchema>
