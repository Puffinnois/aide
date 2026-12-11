// What the second folder (Downloads) takes: only files that are clearly bank statements. It
// holds files of every kind, so this looks at a small head of the file and nothing more.
import type { BankProfile } from '@aide/shared'
import { detectFormat } from '../parsers/detect.js'
import { matchCsvProfile, readCsvStatement } from '../profiles/match.js'

/** Enough for every format's signature, and for a CSV preamble and header. */
export const HEAD_BYTES = 64 * 1024

/**
 * True for OFX, QFX, CAMT.053 and QIF content, and for a CSV that reads as a statement:
 * - `exact-profile` (the second folder): only a CSV whose header a saved or shipped profile has
 *   exactly. A CSV no profile knows would need the user's confirmation, and a random spreadsheet
 *   in Downloads is not theirs to be asked about.
 * - `any-table` (the import folder): also a CSV the profile inference reads as a table of dated
 *   amounts (it may then wait for the user to confirm a profile). A spreadsheet of something
 *   else is not a statement and is left alone.
 */
export function looksLikeStatement(head: Uint8Array, complete: boolean, profiles: readonly BankProfile[], csv: 'exact-profile' | 'any-table' = 'exact-profile'): boolean {
  // A cut in the middle of a line could also cut a UTF-8 sequence and change how the head decodes.
  let bytes = head
  if (!complete) {
    const lastNewline = head.lastIndexOf(0x0a)
    if (lastNewline <= 0) return false
    bytes = head.subarray(0, lastNewline + 1)
  }
  const format = detectFormat(bytes)
  if (format === 'ofx' || format === 'qfx' || format === 'camt053' || format === 'qif') return true
  if (format !== 'csv') return false
  if (matchCsvProfile(bytes, profiles) !== undefined) return true
  return csv === 'any-table' && readCsvStatement(bytes, { profiles }).status !== 'failed'
}
