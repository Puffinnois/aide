// Statement parsers: bytes in, ParsedStatements out. Pure data readers (spec §13): no file
// system, no clock, no network, a size limit, and no exception on any input.
import type { ParseResult, StatementFormat } from '../types.js'
import { parseCamt053 } from './camt.js'
import type { CsvProfile } from '@aide/shared'
import { failure, guarded, type ParseOptions, type StatementParser } from './common.js'
import { parseCsv } from './csv.js'
import { detectFormat } from './detect.js'
import { parseOfx } from './ofx.js'
import { parseQif } from './qif.js'

export { parseCamt053 } from './camt.js'
export {
  decodeCsv,
  detectDelimiter,
  endOfDayBalances,
  HEADER_SEARCH_ROWS,
  MAX_CSV_FIELDS,
  MAX_CSV_WARNINGS,
  parseCsv,
  previewCsv,
  readCsvRecords,
  type CsvParseOptions,
  type CsvPreviewOptions,
  type CsvPreviewResult,
  type CsvReadResult,
  type CsvRecord,
} from './csv.js'
export { MAX_STATEMENT_BYTES, type DateOrder, type ParseOptions, type StatementParser } from './common.js'
export { detectFormat } from './detect.js'
export { decodeText, sniffDeclaredEncoding, type DecodedText, type DecodeOptions, type TextEncoding } from './encoding.js'
export { parseOfx, readOfxDate } from './ofx.js'
export { parseQif } from './qif.js'

// CSV needs a bank profile, so it is not read from bytes alone; see parseStatementFile.
const PARSERS: Partial<Record<StatementFormat, StatementParser>> = {
  ofx: parseOfx,
  qfx: parseOfx,
  camt053: parseCamt053,
  qif: parseQif,
}

export interface ParseFileOptions extends ParseOptions {
  /** Skips detection, e.g. when the user has said what the file is. */
  format?: StatementFormat
  /** The bank profile to read a CSV file with. */
  csvProfile?: CsvProfile
}

/**
 * Detects the format of a statement file and parses it. A CSV file without `csvProfile` fails
 * with `csv-profile-required`: finding or inferring its profile is readCsvStatement's job
 * (money/profiles), which returns a proposal and a preview instead. Never throws.
 */
export function parseStatementFile(bytes: Uint8Array, options: ParseFileOptions = {}): ParseResult {
  return guarded(bytes, options, () => {
    const format = options.format ?? detectFormat(bytes)
    if (format === undefined) return failure('format-unknown')
    if (format === 'csv') return options.csvProfile === undefined ? failure('csv-profile-required') : parseCsv(bytes, options.csvProfile, options)
    const parser = PARSERS[format]
    if (parser === undefined) return failure('format-unsupported', format)
    return parser(bytes, options)
  })
}
