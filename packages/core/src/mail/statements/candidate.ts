// Which attachments may be a bank statement, from what the message's structure says of them: no
// other attachment is ever fetched. Pure.
import { extname } from 'node:path'
import { MAX_STATEMENT_BYTES } from '../../money/parsers/common.js'
import { hasStatementExtension, isIgnoredName, isStatementByName } from '../../money/watch/files.js'

export interface ListedAttachment {
  part: string | null
  name: string | null
  type: string
  size: number | null
}

/** For a file sent without an extension. The type of one that has an extension is not read: banks send CSV as anything. */
const STATEMENT_TYPES = new Set([
  'application/ofx', 'application/x-ofx', 'application/vnd.intu.qfx', 'application/vnd.intu.qbo',
  'application/qif', 'application/x-qif', 'text/csv', 'text/x-csv', 'application/csv',
])

/** The size of a base64 part is worked out from its encoded size, and can be this much over. */
const SIZE_TOLERANCE = 2

export const isOverLimit = (size: number | null, limit = MAX_STATEMENT_BYTES): boolean => size !== null && size > limit + SIZE_TOLERANCE

/**
 * The importer's own extensions. An .xml or a .txt is seldom a statement, and only its content
 * can tell: it counts from a bank alone, so that nobody else's is offered as one.
 */
export function looksLikeStatementFile({ part, name: listed, type }: ListedAttachment, fromBank: boolean): boolean {
  if (part === null) return false
  const name = labelOf(listed)
  const extension = extname(name ?? '').toLowerCase()
  // "Relevé nov. 2026" has none.
  if (name === undefined || !/^\.[a-z]\w{0,7}$/.test(extension)) return STATEMENT_TYPES.has(type.toLowerCase())
  if (isIgnoredName(name) || !hasStatementExtension(name)) return false
  return fromBank || isStatementByName(name) || extension === '.csv'
}

/** A name for the import history: no folder, nothing invisible. Never used to open or write a file. */
export function labelOf(name: string | null): string | undefined {
  const last = (name ?? '').split(/[\\/]/).at(-1) ?? ''
  return last.replace(/[\p{Cc}\p{Cf}]/gu, '').trim() || undefined
}
