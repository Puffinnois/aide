// The MIME structure of a message, read with postal-mime. This is the only file that knows the
// library, and it needs two things its public API does not give: where each part sits (for the
// IMAP part number), and the text and HTML parts as they were sent. `parse()` would hand over
// text and HTML already merged and converted into each other, by a converter that lets script
// and style text through. So the tree is read from the parser itself, and the step that
// converts is switched off. test/mail/parse/mime.test.ts fails if a new version moves either.
import PostalMime from 'postal-mime'
import type { Email } from 'postal-mime'
import type { ParseErrorCode, ParseLimits, ParseWarningCode } from './types.js'

interface Structured {
  value: string
  params: Record<string, string>
}

/** The fields of postal-mime's MimeNode used here (4.2.2). */
export interface MimeNode {
  childNodes: MimeNode[]
  contentType: { parsed: Structured; multipart: string | false }
  contentDisposition: { parsed: Structured }
  contentId?: string
  /** The decoded body. */
  content: ArrayBuffer | null
  /** The body in its charset, LF line ends, format=flowed undone. */
  getTextContent(): string
  /** For a part fetched on its own (fetched.ts): its decoded size, and whether the rest was left on the server. */
  size?: number
  cut?: boolean
}

interface Internals {
  root: MimeNode
  collectNode: () => Promise<void>
}

export interface MimeTree {
  email: Email
  root: MimeNode
}

/** The limits postal-mime enforces, as the codes of this parser. */
const LIMIT_CODES: Record<string, ParseWarningCode | ParseErrorCode> = {
  EMAXNESTINGDEPTH: 'too-deep',
  EMAXPARTCOUNT: 'too-many-parts',
  EMAXHEADERSIZE: 'headers-too-large',
}

export const limitCode = (error: unknown): ParseWarningCode | ParseErrorCode | undefined =>
  error instanceof Error && 'code' in error ? LIMIT_CODES[String(error.code)] : undefined

/** Rejects with a postal-mime error past a limit (see limitCode). An attached message is not opened. */
export async function readMime(raw: Uint8Array, limits: ParseLimits): Promise<MimeTree> {
  const parser = new PostalMime({
    maxNestingDepth: limits.depth,
    maxHeadersSize: limits.headerBytes,
    maxPartCount: limits.parts,
    maxRfc822NestingDepth: 0,
    forceRfc822Attachments: true,
  })
  const internals = parser as unknown as Internals
  internals.collectNode = async () => {}
  const email = await parser.parse(raw)
  return { email, root: internals.root }
}

const LF = 0x0a
const isBlank = (c: number | undefined) => c === 0x20 || c === 0x09

/** "Name:" at `from`, as postal-mime reads it: anything else ends the headers. */
function startsField(raw: Uint8Array, from: number, end: number): boolean {
  if (end - from >= 5 && Buffer.from(raw.subarray(from, from + 5)).toString('latin1') === 'From ') return true
  let i = from
  while (i < end && (raw[i] as number) > 0x20 && (raw[i] as number) < 0x7f && raw[i] !== 0x3a) i++
  while (i < end && isBlank(raw[i])) i++
  return i < end && raw[i] === 0x3a
}

/** Where the header block ends, counted as postal-mime counts it; undefined when it is too large. */
export function headerBlockEnd(raw: Uint8Array, maxBytes: number): number | undefined {
  let size = 0
  let pos = 0
  while (pos < raw.length) {
    const lf = raw.indexOf(LF, pos)
    const next = lf < 0 ? raw.length : lf + 1
    let end = lf < 0 ? raw.length : lf
    while (end > pos && raw[end - 1] === 0x0d) end--
    if (end === pos) return next
    if (!isBlank(raw[pos]) && !startsField(raw, pos, end)) return pos
    size += Math.max(end - pos, 64)
    if (size > maxBytes) return undefined
    pos = next
  }
  return pos
}

export function hasMoreLines(raw: Uint8Array, max: number): boolean {
  let lines = 0
  for (let i = raw.indexOf(LF); i >= 0; i = raw.indexOf(LF, i + 1)) if (++lines > max) return true
  return false
}
