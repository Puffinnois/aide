// Bank profiles (spec §7.3). The CSV profile says how to read one bank's CSV export. It is plain
// JSON that a contributor can write by hand (profiles/<country>/<bank>.json in the repository),
// that the core stores in bank_profiles.profile, and that the interface shows and edits when the
// user confirms a proposal. Also the stored profile record, and an inferred proposal with its
// preview.
import { z } from 'zod'
import { isDateFormat } from './date-format.js'
import { IsoDateSchema, TimestampSchema } from './dates.js'
import { AccountTypeSchema, ImportFormatSchema } from './finance.js'
import { CurrencySchema, MinorSchema } from './money.js'

export const CSV_DELIMITERS = [',', ';', '\t', '|'] as const
export const CsvDelimiterSchema = z.enum(CSV_DELIMITERS)
export type CsvDelimiter = z.infer<typeof CsvDelimiterSchema>

/** The encodings a profile can name. Absent means: detect from the bytes. */
export const CsvEncodingSchema = z.enum(['utf-8', 'windows-1252'])
export type CsvEncoding = z.infer<typeof CsvEncodingSchema>

/**
 * A column, by its header text (compared without case, accents or punctuation, so "Libellé"
 * matches "LIBELLE") or by its position counted from 1. Files without a header use positions.
 */
export const CsvColumnSchema = z.union([z.string().trim().min(1).max(200), z.number().int().min(1).max(512)])
export type CsvColumn = z.infer<typeof CsvColumnSchema>

const Labels = z.array(z.string().trim().min(1).max(40)).min(1).max(10)

export const CsvAmountSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    /** One column holding a signed amount. */
    kind: z.literal('signed'),
    column: CsvColumnSchema,
    /**
     * How money out is written: `negative` for most bank accounts; `positive` for exports
     * (often credit cards) where a purchase is a positive number and a payment a negative one.
     */
    expenses: z.enum(['negative', 'positive']),
  }),
  z.strictObject({
    /**
     * Separate columns for money out and money in. Both are read as magnitudes: "12,50" and
     * "-12,50" in the debit column are both 12.50 out, as banks write either.
     */
    kind: z.literal('debit-credit'),
    debit: CsvColumnSchema,
    credit: CsvColumnSchema,
  }),
  z.strictObject({
    /** An amount column read as a magnitude, plus a column saying which way it went. */
    kind: z.literal('indicator'),
    column: CsvColumnSchema,
    indicator: CsvColumnSchema,
    /** Indicator values meaning money out, e.g. ["D", "DR", "Débit"]. Compared like headers. */
    debitValues: Labels,
    /** Indicator values meaning money in. */
    creditValues: Labels,
  }),
])
export type CsvAmount = z.infer<typeof CsvAmountSchema>

export const CsvColumnsSchema = z.strictObject({
  /** Booking (operation) date. */
  date: CsvColumnSchema,
  /** One or several columns, joined with a space; a column repeating another is left out. */
  description: z.array(CsvColumnSchema).min(1).max(5),
  /**
   * Running balance after the row. Each day's last row (in time, whichever way the file is
   * sorted) becomes that day's end-of-day balance anchor.
   */
  balance: CsvColumnSchema.optional(),
  /** A bank-supplied transaction id, when the export has one. */
  id: CsvColumnSchema.optional(),
  /** The amount's currency, per row. Otherwise the profile's `currency`, then the caller's. */
  currency: CsvColumnSchema.optional(),
  /** The account number, per row. A file holding several accounts gives one statement each. */
  account: CsvColumnSchema.optional(),
})
export type CsvColumns = z.infer<typeof CsvColumnsSchema>

export const CsvProfileSchema = z
  .strictObject({
    version: z.literal(1),
    /** Absent: detected from the file. */
    delimiter: CsvDelimiterSchema.optional(),
    /** Absent: detected from the bytes (UTF-8 if valid, otherwise Windows-1252). */
    encoding: CsvEncodingSchema.optional(),
    /**
     * True: the header row is the first of the file's first 50 rows that contains every column
     * named in this profile, so preamble lines of any length are skipped. False: no header;
     * columns are positions and data rows are the rows whose date column reads as a date.
     */
    hasHeader: z.boolean(),
    /** See parseDateWithFormat: tokens YYYY, YY, MM, M, DD, D, MMM and the separators / - . space comma. */
    dateFormat: z.string().refine(isDateFormat, 'Expected a date format such as DD/MM/YYYY'),
    decimalSeparator: z.enum([',', '.']),
    columns: CsvColumnsSchema,
    amount: CsvAmountSchema,
    /** ISO 4217, when every row of this bank's export is in one currency. */
    currency: CurrencySchema.optional(),
    /**
     * The label of a preamble line carrying the account number, e.g. "Numéro de compte": the
     * rest of that cell after the label, or else the next non-empty cell, is the account id.
     */
    accountLabel: z.string().trim().min(1).max(80).optional(),
    accountType: AccountTypeSchema.optional(),
  })
  .superRefine((p, ctx) => {
    if (p.hasHeader) return
    for (const column of csvProfileColumns(p)) {
      if (typeof column === 'string') {
        ctx.addIssue({ code: 'custom', message: `A profile without a header names columns by position, not "${column}"` })
      }
    }
  })
export type CsvProfile = z.infer<typeof CsvProfileSchema>

/** Every column a profile refers to. */
export function csvProfileColumns(p: Pick<CsvProfile, 'columns' | 'amount'>): CsvColumn[] {
  const { columns: c, amount: a } = p
  const out: CsvColumn[] = [c.date, ...c.description]
  for (const col of [c.balance, c.id, c.currency, c.account]) if (col !== undefined) out.push(col)
  if (a.kind === 'signed') out.push(a.column)
  else if (a.kind === 'debit-credit') out.push(a.debit, a.credit)
  else out.push(a.column, a.indicator)
  return out
}

/**
 * A header cell as profiles and signatures compare it: accents removed, lower case, every run
 * of other characters a single space. "Date d'opération" and "DATE D OPERATION" are equal.
 */
export function normaliseHeaderCell(cell: string): string {
  return cell
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * The header signature stored with a profile and computed from a new file to find its profile:
 * the normalised cells joined with "|", empty cells at the end dropped (a trailing delimiter is
 * common). Null for a row with fewer than two non-empty cells, which is not a header.
 */
export function headerSignature(cells: readonly string[]): string | null {
  const names = cells.map(normaliseHeaderCell)
  while (names.length > 0 && names[names.length - 1] === '') names.pop()
  if (names.filter((n) => n !== '').length < 2) return null
  return names.join('|')
}

// The stored record

/** `shipped` profiles come from the repository's profiles/ folder; `user` ones were confirmed in the app. */
export const BankProfileOriginSchema = z.enum(['shipped', 'user'])
export type BankProfileOrigin = z.infer<typeof BankProfileOriginSchema>

export const BankProfileSchema = z.object({
  /** A UUID for a user profile; a stable path-like id such as "fr/example-bank" for a shipped one. */
  id: z.string().min(1),
  name: z.string().min(1),
  /** ISO 3166-1 alpha-2. */
  country: z.string().regex(/^[A-Z]{2}$/).nullable(),
  institution: z.string().nullable(),
  origin: BankProfileOriginSchema,
  format: ImportFormatSchema,
  /** headerSignature() of the header row, used to match a new file; null for a file without one. */
  headerSignature: z.string().min(1).nullable(),
  profile: CsvProfileSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})
export type BankProfile = z.infer<typeof BankProfileSchema>

// Inference: a proposed profile, how sure each part of it is, and a preview.

export const CSV_PROFILE_FIELDS = [
  'delimiter',
  'encoding',
  'header',
  'date',
  'dateFormat',
  'description',
  'amount',
  'sign',
  'decimalSeparator',
  'balance',
  'id',
  'currency',
  'account',
] as const
export const CsvProfileFieldSchema = z.enum(CSV_PROFILE_FIELDS)
export type CsvProfileField = z.infer<typeof CsvProfileFieldSchema>

export const CsvFieldGuessSchema = z.object({
  field: CsvProfileFieldSchema,
  /** 0 to 1. Below 0.8 the field needs the user's eye. */
  confidence: z.number().min(0).max(1),
  /** Why, as a code the interface puts into words, e.g. "header-vocabulary", "date-order-ambiguous". */
  reason: z.string().min(1),
  /** The header cell or value the guess rests on, when there is one. */
  detail: z.string().optional(),
})
export type CsvFieldGuess = z.infer<typeof CsvFieldGuessSchema>

/** One data row of a file read with a profile, as the confirmation screen shows it. */
export const CsvPreviewRowSchema = z.object({
  /** Source line, counted from 1. */
  line: z.number().int().positive(),
  cells: z.array(z.string()),
  date: IsoDateSchema.optional(),
  amountMinor: MinorSchema.optional(),
  description: z.string().optional(),
  balanceMinor: MinorSchema.optional(),
  /** Set when the row would be skipped, with the warning code the import would give. */
  problem: z.string().optional(),
})
export type CsvPreviewRow = z.infer<typeof CsvPreviewRowSchema>

export const CsvPreviewSchema = z.object({
  /** The header row as written, or null for a file without one. */
  header: z.array(z.string()).nullable(),
  headerLine: z.number().int().positive().nullable(),
  headerSignature: z.string().min(1).nullable(),
  /** The first data rows. Amounts are in minor units of `currency` (two decimals when unknown). */
  rows: z.array(CsvPreviewRowSchema),
  currency: CurrencySchema.nullable(),
  /**
   * The whole file read this way: the transactions an import would write ("Import 61
   * transactions"), the rows it would skip, and the money in and out, same units as the rows.
   */
  readableRows: z.number().int().nonnegative(),
  skippedRows: z.number().int().nonnegative(),
  inMinor: MinorSchema.nonnegative(),
  outMinor: MinorSchema.nonpositive(),
})
export type CsvPreview = z.infer<typeof CsvPreviewSchema>

export const CsvInferenceSchema = z.object({
  /**
   * `confident`: every field rests on clear evidence. `needs-confirmation`: at least one does
   * not, and the fields below say which. Either way the importer asks the user to confirm a new
   * profile once (spec §7.3); this tells the interface what to point at.
   */
  status: z.enum(['confident', 'needs-confirmation']),
  /** The lowest confidence among the fields every profile needs. */
  confidence: z.number().min(0).max(1),
  profile: CsvProfileSchema,
  fields: z.array(CsvFieldGuessSchema),
  preview: CsvPreviewSchema,
})
export type CsvInference = z.infer<typeof CsvInferenceSchema>
