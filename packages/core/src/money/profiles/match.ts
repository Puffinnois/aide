// Finding the profile for a CSV file, and the one entry point the importer needs: a file in,
// either its statements (with the profile used) or "needs profile" with a proposal and a preview.
import {
  CSV_DELIMITERS,
  csvProfileColumns,
  headerSignature,
  type BankProfile,
  type CsvInference,
  type CsvPreviewResult,
  type CsvProfile,
} from '@aide/shared'
import { guarded } from '../parsers/common.js'
import { decodeCsv, HEADER_SEARCH_ROWS, parseCsv, previewCsv, readCsvRecords, type CsvParseOptions } from '../parsers/csv.js'
import { detectFormat } from '../parsers/detect.js'
import type { ParseError, ParseResult } from '../types.js'
import { inferCsvProfile } from './infer.js'

/**
 * Header signatures a file could have: one per row among its first rows, read with each
 * delimiter. Banks put a preamble of varying length before the header, so no single row is assumed.
 */
export function csvHeaderSignatures(bytes: Uint8Array): Set<string> {
  // Decoded whole, then cut: cutting the bytes could split a UTF-8 sequence and change the encoding.
  const text = decodeCsv(bytes).text.slice(0, 256 * 1024)
  const out = new Set<string>()
  for (const delimiter of CSV_DELIMITERS) {
    for (const record of readCsvRecords(text, delimiter, HEADER_SEARCH_ROWS).records) {
      const signature = headerSignature(record.cells)
      if (signature !== null) out.add(signature)
    }
  }
  return out
}

/** User profiles before shipped ones, then the most recently updated. */
function preference(a: BankProfile, b: BankProfile): number {
  if (a.origin !== b.origin) return a.origin === 'user' ? -1 : 1
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** The saved or shipped profile whose header signature the file has, the user's own first. */
export function matchCsvProfile(bytes: Uint8Array, profiles: readonly BankProfile[]): BankProfile | undefined {
  const signatures = csvHeaderSignatures(bytes)
  return profiles
    .filter((p) => p.format === 'csv' && p.headerSignature !== null && signatures.has(p.headerSignature))
    .sort(preference)[0]
}

export interface ReadCsvOptions extends CsvParseOptions {
  /** Every profile to choose from: the user's and the shipped ones (BankProfileStore.list()). */
  profiles: readonly BankProfile[]
  /** The profile the account is bound to, tried first. */
  profileId?: string | null
  /** Data rows in a proposal's preview. Default 10. */
  previewRows?: number
}

export type ReadCsvResult =
  /** A profile was found; `result` is what it read, which can still be a failure such as currency-required. */
  | { status: 'parsed'; profile: BankProfile; result: ParseResult }
  /**
   * No profile fits exactly: import nothing, show the proposal. `suggestions` are ids of profiles
   * that read every row of this file cleanly although their header signature differs (a layout
   * variant with an extra column, a profile without a header), best first: the user's own, then
   * those naming the most columns. Never applied without the user's confirmation.
   */
  | { status: 'needs-profile'; inference: CsvInference; suggestions: string[] }
  /** Not a table of dated amounts, or over the size limit. */
  | { status: 'failed'; error: ParseError }

// A profile that once fitted but no longer finds its header or any good row: the bank changed
// its layout, so the file goes back to matching and inference.
const LAYOUT_CHANGED = new Set(['csv-header-not-found', 'csv-no-valid-rows'])
const ROW_PROBLEMS = new Set(['date-invalid', 'amount-invalid', 'amount-missing', 'indicator-unknown', 'currency-invalid', 'currency-missing'])

/** Reads a CSV file with its profile, or says why it cannot yet. Never throws. */
export function readCsvStatement(bytes: Uint8Array, options: ReadCsvOptions): ReadCsvResult {
  const { profiles, profileId, previewRows, ...parseOptions } = options
  const checked = guarded(bytes, parseOptions, () => ({ ok: true, statements: [] }))
  if (!checked.ok) return { status: 'failed', error: checked.error }
  try {
    return read(bytes, profiles, profileId, previewRows, parseOptions)
  } catch (e) {
    return { status: 'failed', error: { code: 'parser-crashed', detail: e instanceof Error ? e.message.slice(0, 200) : '' } }
  }
}

function read(
  bytes: Uint8Array,
  profiles: readonly BankProfile[],
  profileId: string | null | undefined,
  previewRows: number | undefined,
  parseOptions: CsvParseOptions,
): ReadCsvResult {
  const tried = new Set<string>()
  const attempt = (profile: BankProfile): ReadCsvResult | undefined => {
    tried.add(profile.id)
    const result = parseCsv(bytes, profile.profile, parseOptions)
    if (!result.ok && LAYOUT_CHANGED.has(result.error.code)) return undefined
    return { status: 'parsed', profile, result }
  }

  const bound = profileId == null ? undefined : profiles.find((p) => p.id === profileId)
  if (bound !== undefined) {
    const read = attempt(bound)
    if (read !== undefined) return read
  }
  const matched = matchCsvProfile(bytes, profiles.filter((p) => !tried.has(p.id)))
  if (matched !== undefined) {
    const read = attempt(matched)
    if (read !== undefined) return read
  }

  const inferOptions: Parameters<typeof inferCsvProfile>[1] = {}
  if (parseOptions.currency !== undefined) inferOptions.currency = parseOptions.currency
  if (parseOptions.maxBytes !== undefined) inferOptions.maxBytes = parseOptions.maxBytes
  if (previewRows !== undefined) inferOptions.previewRows = previewRows
  const inferred = inferCsvProfile(bytes, inferOptions)
  if (!inferred.ok) return { status: 'failed', error: inferred.error }

  // Without a currency the check would fail on that alone; two decimals stand in for it.
  const checkOptions: CsvParseOptions = { ...parseOptions, currency: parseOptions.currency ?? 'XXX' }
  const named = (p: BankProfile): number => (p.profile.hasHeader ? csvProfileColumns(p.profile).filter((c) => typeof c === 'string').length : 0)
  const suggestions = profiles
    .filter((p) => p.format === 'csv' && !tried.has(p.id))
    .filter((p) => {
      const r = parseCsv(bytes, p.profile, checkOptions)
      return r.ok && r.statements.some((s) => s.transactions.length > 0) && r.statements.every((s) => s.warnings.every((w) => !ROW_PROBLEMS.has(w.code)))
    })
    .sort((a, b) => (a.origin !== b.origin ? preference(a, b) : named(b) - named(a) || preference(a, b)))
    .slice(0, 5)
    .map((p) => p.id)
  return { status: 'needs-profile', inference: inferred.inference, suggestions }
}

/**
 * A file read with a profile the user is still editing in the column check: the first rows and
 * the whole file's counts and totals, the same preview a proposal carries, so the dialog can show
 * what its corrections give before anything is imported. Pure: nothing is stored. Never throws.
 */
export function previewCsvWith(bytes: Uint8Array, profile: CsvProfile, options: CsvParseOptions & { rows?: number } = {}): CsvPreviewResult {
  // An empty file is refused by previewCsv's own checks, as an import would refuse it.
  const format = bytes.length === 0 ? 'csv' : detectFormat(bytes)
  if (format === undefined) return { status: 'failed', error: { code: 'format-unknown' } }
  if (format !== 'csv') return { status: 'failed', error: { code: 'profile-not-applicable', detail: format } }
  const read = previewCsv(bytes, profile, { ...options, rows: options.rows ?? 10 })
  return read.ok ? { status: 'preview', preview: read.preview } : { status: 'failed', error: read.error }
}
