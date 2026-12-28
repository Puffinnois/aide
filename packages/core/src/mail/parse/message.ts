import { MAIL_LIMITS } from '@aide/shared'
import { decodeWords, type Address } from 'postal-mime'
import { domainOf, TRIAGE_HEADERS, type TriageHeaders } from '../stores/emails.js'
import { capBytes } from '../stores/text.js'
import { cleanLine, cleanLineOrNull, cleanText, snippetOf } from './clean.js'
import { parseMailDate } from './date.js'
import { htmlToText } from './html-to-text.js'
import { LinkList, linksInText } from './links.js'
import { hasMoreLines, headerBlockEnd, limitCode, readMime, type MimeNode, type MimeTree } from './mime.js'
import {
  PARSE_LIMITS,
  type ExtractPartResult,
  type ParsedAddress,
  type ParsedAttachment,
  type ParsedLink,
  type ParsedMessage,
  type ParseErrorCode,
  type ParseLimits,
  type ParseMessageResult,
  type ParseWarning,
  type ParseWarningCode,
} from './types.js'

/** The longest value kept of a triage header or a Message-ID. */
const MAX_HEADER = 998

type Failure = { ok: false; error: { code: ParseErrorCode; detail?: string } }
const failure = (code: ParseErrorCode, detail?: string): Failure => ({ ok: false, error: detail === undefined ? { code } : { code, detail } })
// The kind of an error, never its message: that could quote the mail.
export const crashed = (error: unknown) => failure('parser-crashed', error instanceof Error ? error.name : undefined)

type Reading = { ok: true; tree: MimeTree; bodyRead: boolean; warnings: ParseWarning[] } | Failure

/** Checks the sizes, then reads the structure, or the header block alone when the rest is past a limit. */
export async function read(raw: Uint8Array, limits: ParseLimits): Promise<Reading> {
  if (raw.length === 0) return failure('message-empty')
  const bodyStart = headerBlockEnd(raw, limits.headerBytes)
  if (bodyStart === undefined) return failure('headers-too-large', `limit ${limits.headerBytes} bytes`)
  const warnings: ParseWarning[] = bodyStart === 0 ? [{ code: 'no-headers' }] : []

  let refused: ParseWarning
  if (raw.length > limits.messageBytes) refused = { code: 'message-too-large', detail: `${raw.length} bytes, limit ${limits.messageBytes}` }
  else if (hasMoreLines(raw, limits.lines)) refused = { code: 'too-many-lines', detail: `limit ${limits.lines}` }
  else {
    try {
      return { ok: true, tree: await readMime(raw, limits), bodyRead: true, warnings }
    } catch (error) {
      const code = limitCode(error)
      if (code === undefined) throw error
      // The block at the top is within the limit, so it is the parts' headers that are not.
      refused = { code: code === 'headers-too-large' ? 'too-many-parts' : (code as ParseWarningCode) }
    }
  }
  return { ok: true, tree: await readMime(raw.subarray(0, bodyStart), limits), bodyRead: false, warnings: [...warnings, refused] }
}

// Addresses

function addresses(list: readonly (Address | undefined)[]): ParsedAddress[] {
  const out: ParsedAddress[] = []
  // A group ("Team: a@x.example, b@x.example;") counts as its members.
  for (const entry of list.flatMap((a) => (a === undefined ? [] : (a.group ?? [a])))) {
    if (out.length === MAIL_LIMITS.recipients) break
    const address = cleanLineOrNull(entry.address, MAIL_LIMITS.address)
    const name = cleanLineOrNull(entry.name, MAIL_LIMITS.name)
    if (address !== null || name !== null) out.push({ name, address, domain: domainOf(address?.toLowerCase() ?? null) })
  }
  return out
}

// Parts

export interface Leaf {
  /** The IMAP part number: "2", "1.3". */
  part: string
  node: MimeNode
  type: string
  name: string | null
  inline: boolean
}

function leafOf(node: MimeNode, part: string, related: boolean): Leaf {
  const declared = node.contentType.parsed.value
  const name = node.contentDisposition.parsed.params['filename'] || node.contentType.parsed.params['name']
  const valid = /^[a-z0-9][\w.+-]*\/[\w.+-]+$/.test(declared) && declared.length <= 127
  // A type that is not one is read as text (RFC 2045 5.2), unless the part says it is a file.
  const isFile = name !== undefined || node.contentDisposition.parsed.value === 'attachment'
  const type = valid ? declared : isFile ? 'application/octet-stream' : 'text/plain'
  const inline = type.startsWith('image/') && node.contentDisposition.parsed.value !== 'attachment' && (related || node.contentId !== undefined)
  return { part, node, type, name: name === undefined ? null : cleanLineOrNull(decodeWords(name), MAIL_LIMITS.attachmentName), inline }
}

/** A stretch of the body: in an alternative, the same content as text and as HTML. */
export interface Segment {
  plain: MimeNode[]
  html: MimeNode[]
}

export interface Body {
  segments: Segment[]
  attachments: Leaf[]
  /** The parts of the body too, for extractPart. */
  leaves: Leaf[]
  partsMissing: boolean
}

export const NO_BODY: Body = { segments: [], attachments: [], leaves: [], partsMissing: false }

export function sortParts(root: MimeNode): Body {
  const body: Body = { segments: [], attachments: [], leaves: [], partsMissing: false }

  const visit = (node: MimeNode, part: string, segment: Segment | undefined, related: boolean, parent?: string) => {
    const { multipart } = node.contentType
    if (multipart !== false && node.childNodes.length > 0) {
      let shared = segment
      if (multipart === 'alternative' && shared === undefined) body.segments.push((shared = { plain: [], html: [] }))
      node.childNodes.forEach((child, i) => visit(child, part === '' ? `${i + 1}` : `${part}.${i + 1}`, shared, related || multipart === 'related', multipart))
      return
    }
    const leaf = leafOf(node, part === '' ? '1' : part, related)
    // A multipart whose boundary never appears: all there is, is what came before the first one.
    const broken = multipart !== false
    body.partsMissing ||= broken
    if (!broken) body.leaves.push(leaf)
    const isHtml = leaf.type === 'text/html'
    const isText = broken || isHtml || leaf.type === 'text/plain'
    // A text file sent inline has a name. So have the bodies of a few senders: the first text and
    // the versions of an alternative stay the body.
    const hasBody = body.segments.some((s) => s.plain.length + s.html.length > 0)
    const isFile = node.contentDisposition.parsed.value === 'attachment' || (leaf.name !== null && parent !== 'alternative' && hasBody)
    if (!isText || (isFile && !broken)) {
      body.attachments.push(leaf)
      return
    }
    let target = segment
    if (target === undefined) body.segments.push((target = { plain: [], html: [] }))
    target[isHtml ? 'html' : 'plain'].push(node)
  }
  visit(root, '', undefined, false)
  return body
}

// The text

/** Letters and digits outside URLs: how much a text says. */
const weight = (text: string) => text.replace(/https?:\/\/\S+/gi, '').replace(/[^\p{L}\p{N}]+/gu, '').length

/** A plain text shorter than this may only stand in for the HTML ("Your program cannot show…"). */
const STUB_WEIGHT = 300
const STUB_RATIO = 3

const isMarkup = (text: string) => /^\s*<(?:!doctype html|html|head|body)\b/i.test(text)

/**
 * The text of a message that has it both ways. The plain part is what the sender wrote or
 * generated to be read as text, so it is preferred, unless
 * - it is empty,
 * - it is HTML source put in the wrong part, or
 * - it is a stub: under 300 letters and digits, with at least three times as many in the HTML.
 * The links are those of the part shown, then the other's: the HTML has the labels, and with
 * them the misleading ones.
 */
export function chooseText(plain: string, html: string): { text: string; links: ParsedLink[]; truncated: boolean } {
  const written = isMarkup(plain) ? '' : cleanText(plain)
  const markup = html.trim() === '' && written === '' ? plain : html
  const converted = htmlToText(markup)
  const said = weight(written)
  const useHtml = said === 0 ? converted.text !== '' : said < STUB_WEIGHT && weight(converted.text) >= STUB_RATIO * said
  const links = new LinkList()
  const kept = capBytes(useHtml ? converted.text : written, MAIL_LIMITS.textBytes)
  const [first, second] = useHtml ? [converted.links, linksInText(written)] : [linksInText(kept.text), converted.links]
  for (const link of [...first, ...second]) links.add(link)
  return { text: kept.text, links: links.toArray(), truncated: kept.cut || (useHtml && converted.truncated) }
}

/** Not inside a UTF-8 character: one broken character has the whole part read as Windows-1252. */
function cutBytes(content: ArrayBuffer, max: number): ArrayBuffer {
  const bytes = new Uint8Array(content)
  let end = max
  while (end > max - 3 && end > 0 && ((bytes[end] as number) & 0xc0) === 0x80) end--
  return content.slice(0, end)
}

function readText(segments: readonly Segment[], limits: ParseLimits, warnings: ParseWarning[]): Pick<ParsedMessage, 'text' | 'textTruncated' | 'links'> {
  let cut = false
  const source = (nodes: readonly MimeNode[]) =>
    nodes
      .map((node) => {
        if (node.content !== null && node.content.byteLength > limits.textPartBytes) {
          if (!cut) warnings.push({ code: 'text-part-cut', detail: `${node.content.byteLength} bytes, limit ${limits.textPartBytes}` })
          cut = true
          node.content = cutBytes(node.content, limits.textPartBytes)
        }
        cut ||= node.cut === true
        return node.getTextContent()
      })
      .join('\n')
  const texts: string[] = []
  const links = new LinkList()
  let length = 0
  for (const segment of segments) {
    // Past the limit nothing more would be kept.
    if (length > MAIL_LIMITS.textBytes) break
    const chosen = chooseText(source(segment.plain), source(segment.html))
    cut ||= chosen.truncated
    for (const link of chosen.links) links.add(link)
    if (chosen.text !== '') texts.push(chosen.text)
    length += chosen.text.length
  }
  const all = capBytes(texts.join('\n\n'), MAIL_LIMITS.textBytes)
  return { text: all.text, textTruncated: cut || all.cut, links: links.toArray() }
}

// The message

function triageHeaders(tree: MimeTree): TriageHeaders {
  const out: TriageHeaders = {}
  for (const name of TRIAGE_HEADERS) {
    // The first, as everywhere: a second one is not what the servers on the way looked at.
    const header = tree.email.headers.find((h) => h.key === name)
    if (header !== undefined) out[name] = cleanLine(header.value, MAX_HEADER)
  }
  return out
}

/** The message from its headers and its sorted parts. `bodyRead`: false when a limit kept the parts from being read. */
export function assemble(tree: MimeTree, body: Body, bodyRead: boolean, limits: ParseLimits, warnings: ParseWarning[]): ParsedMessage {
  const { email } = tree
  const header = (name: string) => email.headers.find((h) => h.key === name)?.value

  if (body.partsMissing) warnings.push({ code: 'parts-missing' })
  const text = readText(body.segments, limits, warnings)

  const date = header('date')
  const sentAt = date === undefined ? null : parseMailDate(date)
  if (date !== undefined && sentAt === null) warnings.push({ code: 'date-invalid' })
  const messageId = cleanLine(header('message-id') ?? '', MAX_HEADER + 1)

  return {
    messageId: messageId === '' || messageId.length > MAX_HEADER ? null : messageId,
    from: addresses([email.from])[0] ?? { name: null, address: null, domain: null },
    to: addresses(email.to ?? []),
    cc: addresses(email.cc ?? []),
    subject: cleanLine(email.subject ?? '', MAIL_LIMITS.subject),
    sentAt,
    ...text,
    textTruncated: text.textTruncated || !bodyRead,
    snippet: snippetOf(text.text),
    attachments: body.attachments.slice(0, MAIL_LIMITS.attachments).map(attachmentOf),
    triageHeaders: triageHeaders(tree),
  }
}

export const attachmentOf = ({ part, node, type, name, inline }: Leaf): ParsedAttachment => ({
  part,
  name,
  type,
  size: node.size ?? node.content?.byteLength ?? 0,
  inline,
})

/**
 * Reads a raw message (RFC 5322 and MIME) as data. Never throws and never rejects. A message
 * past a limit keeps its headers, with an empty text marked as cut and a warning that says
 * which limit; only a message with no usable header block at all is a failure.
 */
export async function parseMessage(raw: Uint8Array, limits: Partial<ParseLimits> = {}): Promise<ParseMessageResult> {
  try {
    const all = { ...PARSE_LIMITS, ...limits }
    const reading = await read(raw, all)
    if (!reading.ok) return reading
    const { tree, bodyRead, warnings } = reading
    const message = assemble(tree, bodyRead ? sortParts(tree.root) : NO_BODY, bodyRead, all, warnings)
    return { ok: true, message, warnings }
  } catch (error) {
    return crashed(error)
  }
}

/**
 * The decoded bytes of one part of a raw message, by the `part` its attachment was listed with.
 * Never throws and never rejects. The name is a label: it must not name a file.
 */
export async function extractPart(raw: Uint8Array, part: string, limits: Partial<ParseLimits> = {}): Promise<ExtractPartResult> {
  try {
    const all = { ...PARSE_LIMITS, ...limits }
    const reading = await read(raw, all)
    if (!reading.ok) return reading
    if (!reading.bodyRead) return { ok: false, error: reading.warnings.at(-1) as ParseWarning }
    const leaf = sortParts(reading.tree.root).leaves.find((l) => l.part === part)
    if (leaf === undefined) return { ok: false, error: { code: 'part-not-found' } }
    const bytes = new Uint8Array(leaf.node.content ?? new ArrayBuffer(0))
    if (bytes.length > all.extractBytes) {
      return { ok: false, error: { code: 'part-too-large', detail: `${bytes.length} bytes, limit ${all.extractBytes}` } }
    }
    return { ok: true, part: { part, name: leaf.name, type: leaf.type, bytes } }
  } catch (error) {
    return crashed(error)
  }
}
