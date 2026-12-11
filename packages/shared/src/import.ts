// What importing one statement file returns (spec §7.1, §7.4). The upload route and the watched
// folder hand the core a file; the answer says what was imported, or what the user must still
// say before anything can be: a CSV profile to confirm, or the account, currency or date order.
import { z } from 'zod'
import { CsvInferenceSchema } from './bank-profile.js'
import { addDays, IsoDateSchema } from './dates.js'
import { IdSchema, ImportErrorSchema, ImportFormatSchema, ImportRunSchema, ImportWarningSchema } from './finance.js'
import { CurrencySchema, MinorSchema } from './money.js'

const Count = z.number().int().nonnegative()

/** What one file did to one account. */
export const ImportedAccountSchema = z.object({
  accountId: IdSchema,
  /** The import created this account. */
  created: z.boolean(),
  currency: CurrencySchema,
  newCount: Count,
  knownCount: Count,
  conflictCount: Count,
  /** Statement balances recorded as anchors; a balance already known is not counted. */
  anchorsAdded: Count,
  /** Booking dates the file covers for this account, or null when it held no transactions. */
  firstDate: IsoDateSchema.nullable(),
  lastDate: IsoDateSchema.nullable(),
})
export type ImportedAccount = z.infer<typeof ImportedAccountSchema>

/** A row whose bank id is known with another date or amount. It is reported, never written. */
export const ImportConflictSchema = z.object({
  accountId: IdSchema,
  externalId: z.string().min(1),
  /** The transaction already stored under this id, left as it is. */
  transactionId: IdSchema,
  existing: z.object({ date: IsoDateSchema, amountMinor: MinorSchema }),
  incoming: z.object({ date: IsoDateSchema, amountMinor: MinorSchema }),
  /** Source line of the incoming row, when the format has lines. */
  line: z.number().int().positive().optional(),
})
export type ImportConflict = z.infer<typeof ImportConflictSchema>

/**
 * What only the user can say. `account`: which account a file without an account number goes
 * to. `currency`: the file names none (always so for QIF). `date-order`: a QIF file whose dates
 * read both day-first and month-first.
 */
export const ImportNeedSchema = z.enum(['account', 'currency', 'date-order'])
export type ImportNeed = z.infer<typeof ImportNeedSchema>

export const ImportResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('imported'),
    run: ImportRunSchema,
    accounts: z.array(ImportedAccountSchema),
    /** At most MAX_REPORTED_CONFLICTS; the run's conflictCount has the full number. */
    conflicts: z.array(ImportConflictSchema),
    warnings: z.array(ImportWarningSchema),
    /** The CSV profile the file was read with. */
    bankProfileId: z.string().min(1).nullable(),
  }),
  z.object({
    /** A CSV file no saved or shipped profile reads exactly. Nothing was imported. */
    status: z.literal('needs-profile'),
    /** A run with status `needs-profile`, so the file shows in the import history. */
    run: ImportRunSchema,
    inference: CsvInferenceSchema,
    /** Ids of saved or shipped profiles that read every row of this file, best first. */
    suggestions: z.array(z.string().min(1)),
  }),
  z.object({
    /** Nothing was written, not even a run: the same file is expected again with the answers. */
    status: z.literal('needs-input'),
    needs: z.array(ImportNeedSchema).min(1),
    format: ImportFormatSchema.nullable(),
    /** With `account`: the accounts the file could go to (same currency), for the user to pick. */
    accountCandidates: z.array(IdSchema),
    /**
     * With `account`: the booking dates the file covers, so the interface can tell which
     * candidate it continues (datesFollowOn with the account's lastDataDate). Null otherwise.
     */
    dates: z.object({ first: IsoDateSchema, last: IsoDateSchema }).nullable(),
    /** With `currency` on a CSV file: the profile it was read with. */
    bankProfileId: z.string().min(1).nullable(),
  }),
  z.object({
    status: z.literal('failed'),
    /** The failed run, written after everything else was rolled back. */
    run: ImportRunSchema,
    error: ImportErrorSchema,
  }),
])
export type ImportResult = z.infer<typeof ImportResultSchema>

export const MAX_REPORTED_CONFLICTS = 100

/** A weekend and a bank holiday: how far after an account's last data a file may start and still follow on. */
export const FOLLOW_ON_DAYS = 4

/**
 * Whether a file covering `first` to `last` continues an account whose data ends on
 * `lastDataDate`: it adds days after that, and starts no more than FOLLOW_ON_DAYS later (an
 * overlap is fine, the import recognises the rows already known). For "dates follow on".
 */
export function datesFollowOn(lastDataDate: string | null, first: string, last: string): boolean {
  if (lastDataDate === null || last <= lastDataDate) return false
  return first <= addDays(lastDataDate, FOLLOW_ON_DAYS + 1)
}
