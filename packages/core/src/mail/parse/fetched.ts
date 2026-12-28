// A message fetched in pieces: the header block, the structure the server describes, and the text
// parts alone. The attachments stay on the server. The tree the server gives is put in the shape
// message.ts reads, so which part is the text, and what is said of it, is decided in one place
// for a whole message and for a fetched one.
import { assemble, attachmentOf, crashed, NO_BODY, read, sortParts } from './message.js'
import { readMime, type MimeNode } from './mime.js'
import {
  PARSE_LIMITS,
  type FetchedMessage,
  type FetchedPart,
  type ParsedAttachment,
  type ParseLimits,
  type ParseMessageResult,
  type ParseWarning,
  type PartStructure,
} from './types.js'

export interface TextPart {
  part: string
  encoding: string
  /** Bytes as it travels, by the server's count. */
  size: number
}

interface Tree {
  root: MimeNode
  /** Where each node comes from. */
  origin: Map<MimeNode, PartStructure>
}

/** Base64 in lines of 76 characters, as every sender writes it. At most two bytes over then, for the padding. */
function decodedSize({ encoding, size }: PartStructure): number {
  if (encoding !== 'base64') return size
  const breaks = Math.max(0, Math.ceil(size / 78) - 1)
  return Math.max(0, Math.floor(((size - 2 * breaks) * 3) / 4))
}

/** The structure as a tree of nodes without their content, or the limit it is past. */
function treeOf(structure: PartStructure, limits: ParseLimits): Tree | ParseWarning {
  const origin: Tree['origin'] = new Map()
  let refused: ParseWarning | undefined
  const visit = (s: PartStructure, depth: number): MimeNode => {
    if (depth > limits.depth) refused ??= { code: 'too-deep' }
    else if (origin.size >= limits.parts) refused ??= { code: 'too-many-parts' }
    const node: MimeNode = {
      childNodes: [],
      contentType: { parsed: { value: s.type, params: s.params }, multipart: s.type.startsWith('multipart/') ? s.type.slice(10) : false },
      contentDisposition: { parsed: { value: s.disposition, params: s.dispositionParams } },
      ...(s.contentId === null ? {} : { contentId: s.contentId }),
      content: null,
      getTextContent: () => '',
      size: decodedSize(s),
    }
    origin.set(node, s)
    if (refused === undefined) node.childNodes = s.children.map((c) => visit(c, depth + 1))
    return node
  }
  const root = visit(structure, 0)
  return refused ?? { root, origin }
}

const isTree = (t: Tree | ParseWarning): t is Tree => 'root' in t

/** The parts parseFetched wants: the text and HTML of the body, in order, never an attachment. */
export function textParts(structure: PartStructure, limits: Partial<ParseLimits> = {}): TextPart[] {
  const tree = treeOf(structure, { ...PARSE_LIMITS, ...limits })
  if (!isTree(tree)) return []
  const { segments, leaves } = sortParts(tree.root)
  const wanted = new Set(segments.flatMap((s) => [...s.plain, ...s.html]))
  return leaves
    .filter((l) => wanted.has(l.node))
    .map((l) => ({ part: l.part, encoding: tree.origin.get(l.node)?.encoding ?? '', size: tree.origin.get(l.node)?.size ?? 0 }))
}

/** An attachment of the structure by its part number, as parseFetched lists it, with how it travels. */
export function attachmentPart(structure: PartStructure, part: string): (ParsedAttachment & { encoding: string; encodedSize: number }) | undefined {
  const tree = treeOf(structure, PARSE_LIMITS)
  if (!isTree(tree)) return undefined
  const leaf = sortParts(tree.root).attachments.find((l) => l.part === part)
  const from = leaf && tree.origin.get(leaf.node)
  return leaf && from ? { ...attachmentOf(leaf), encoding: from.encoding, encodedSize: from.size } : undefined
}

/** One part as a message of its own, so that postal-mime decodes it as it would in place. */
async function decode(bytes: Uint8Array, encoding: string, params: Record<string, string>, limits: ParseLimits): Promise<MimeNode> {
  const token = (s: string) => s.replace(/[^\w.:+-]/g, '')
  const type = ['charset', 'format', 'delsp'].flatMap((name) => (params[name] === undefined ? [] : [`; ${name}="${token(params[name])}"`]))
  const head = `Content-Type: text/plain${type.join('')}\r\nContent-Transfer-Encoding: ${token(encoding)}\r\n\r\n`
  return (await readMime(Buffer.concat([Buffer.from(head, 'latin1'), bytes]), limits)).root
}

/** Without the UTF-8 character a cut left unfinished: one broken character has the whole part read as Windows-1252. */
function wholeCharacters(content: ArrayBuffer): ArrayBuffer {
  const all = new Uint8Array(content)
  // postal-mime ends the last line when the bytes given to it did not.
  let end = all.length
  while (end > 0 && (all[end - 1] === 0x0a || all[end - 1] === 0x0d)) end--
  const bytes = all.subarray(0, end)
  let lead = bytes.length - 1
  while (lead > 0 && lead > bytes.length - 4 && ((bytes[lead] as number) & 0xc0) === 0x80) lead--
  const first = bytes[lead] ?? 0
  const length = first >= 0xf0 ? 4 : first >= 0xe0 ? 3 : first >= 0xc0 ? 2 : 1
  return content.slice(0, lead + length > end ? Math.max(lead, 0) : end)
}

async function fill(node: MimeNode, from: PartStructure, fetched: FetchedPart, limits: ParseLimits): Promise<void> {
  const decoded = await decode(fetched.bytes, from.encoding, from.params, limits)
  node.content = decoded.content !== null && fetched.cut ? wholeCharacters(decoded.content) : decoded.content
  node.cut = fetched.cut
  node.getTextContent = () => {
    decoded.content = node.content
    return decoded.getTextContent()
  }
}

/**
 * What parseMessage gives, from the pieces. Never throws and never rejects. Two differences: the
 * size of an attachment is worked out from its encoded size, and a text part is cut where the
 * fetch stopped rather than at `textPartBytes`.
 */
export async function parseFetched(message: FetchedMessage, limits: Partial<ParseLimits> = {}): Promise<ParseMessageResult> {
  try {
    const all = { ...PARSE_LIMITS, ...limits }
    const reading = await read(message.header, all)
    if (!reading.ok) return reading
    const { warnings } = reading
    const headersOnly = (why: ParseWarning): ParseMessageResult => {
      warnings.push(why)
      return { ok: true, message: assemble(reading.tree, NO_BODY, false, all, warnings), warnings }
    }
    if (message.structure === null) return headersOnly({ code: 'structure-missing' })
    const tree = treeOf(message.structure, all)
    if (!isTree(tree)) return headersOnly(tree)

    const body = sortParts(tree.root)
    const text = new Set(body.segments.flatMap((s) => [...s.plain, ...s.html]))
    for (const { part, node } of body.leaves) {
      const from = tree.origin.get(node)
      if (from === undefined || !text.has(node)) continue
      const fetched = message.parts.get(part)
      if (fetched !== undefined) await fill(node, from, fetched, all)
      else {
        node.cut = true
        warnings.push({ code: 'text-part-missing' })
      }
    }
    return { ok: true, message: assemble(reading.tree, body, true, all, warnings), warnings }
  } catch (error) {
    return crashed(error)
  }
}

/**
 * The bytes of a part fetched whole. Base64 is decoded here, since postal-mime's decoder is slow
 * on megabytes; as there, padding inside the data ends a unit and does not shift the rest.
 */
export async function decodePart(bytes: Uint8Array, encoding: string): Promise<Uint8Array> {
  if (encoding === 'base64') {
    const units = Buffer.from(bytes).toString('latin1').replace(/[^a-zA-Z0-9+/=]+/g, '').split(/=+/)
    return new Uint8Array(Buffer.concat(units.map((u) => Buffer.from(u, 'base64'))))
  }
  if (encoding !== 'quoted-printable') return bytes
  return new Uint8Array((await decode(bytes, encoding, {}, PARSE_LIMITS)).content ?? new ArrayBuffer(0))
}
