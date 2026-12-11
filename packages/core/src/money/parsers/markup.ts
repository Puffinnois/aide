// A small, strict reader for the two markup dialects statements use: XML (CAMT.053, OFX 2.x)
// and the SGML of OFX 1.x, whose leaf elements have no closing tag. It is not a general XML
// parser on purpose: a document type declaration or an entity declaration is refused outright,
// only the five predefined entities and numeric character references are expanded, and depth
// is bounded. Namespaces are dropped: elements are known by their local name, so every CAMT
// version reads the same way.

export interface Element {
  /** Local name, without any namespace prefix. */
  name: string
  attrs: Record<string, string>
  children: Element[]
  /** The element's own text, entities expanded, not trimmed. */
  text: string
  /** Line of the start tag, counted from 1. */
  line: number
}

export type MarkupMode = 'xml' | 'sgml'

export interface ProcessingInstruction {
  target: string
  body: string
}

export type MarkupResult =
  | { ok: true; root: Element; instructions: ProcessingInstruction[] }
  | { ok: false; code: MarkupErrorCode; line?: number }

export type MarkupErrorCode =
  /** A `<!DOCTYPE`, `<!ENTITY` or other markup declaration. Refused, never interpreted. */
  | 'xml-declaration-refused'
  /** `&name;` other than the five predefined entities, or a bad character reference. */
  | 'xml-bad-entity'
  /** Nesting deeper than any statement needs. */
  | 'xml-too-deep'
  /** The document ends inside a tag, comment or element. */
  | 'xml-truncated'
  /** Not well-formed: a stray character, a mismatched closing tag, no root element. */
  | 'xml-malformed'

export const MAX_DEPTH = 64

/**
 * SGML only: for each container element, the names of the elements it may hold. A name in
 * this map is always a container, closed or not. When a start tag arrives that the innermost
 * open element does not allow, but an open ancestor does, the elements in between are closed
 * implicitly, as SGML's content models (end-tag omission) imply. A name no open ancestor allows,
 * such as a bank's extension element, stays where it is. The dialect's caller supplies the
 * model; this reader knows no element names.
 */
export type ContentModel = ReadonlyMap<string, ReadonlySet<string>>

export interface MarkupOptions {
  contentModel?: ContentModel
}

const NAME = /[A-Za-z_][A-Za-z0-9_.:-]*/y
const ATTR = /\s+([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y
const TAG_END = /\s*(\/?)>/y
const CLOSE = /<\/([A-Za-z_][A-Za-z0-9_.:-]*)\s*>/y

const PREDEFINED: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

class MarkupFailure {
  constructor(readonly code: MarkupErrorCode, readonly line: number) {}
}

function localName(name: string): string {
  const colon = name.lastIndexOf(':')
  return colon === -1 ? name : name.slice(colon + 1)
}

/**
 * Expands the five predefined entities and numeric references. In SGML mode an `&` that does
 * not start one is kept as written, because OFX 1.x files carry raw ampersands ("AT&T");
 * nothing is ever looked up beyond these.
 */
function expand(raw: string, mode: MarkupMode, line: number): string {
  if (!raw.includes('&')) return raw
  return raw.replace(/&(#[0-9]{1,7}|#x[0-9A-Fa-f]{1,6}|[A-Za-z][A-Za-z0-9]{0,31})?(;)?/g, (whole, ref: string | undefined, semi: string | undefined) => {
    if (ref !== undefined && semi !== undefined) {
      if (ref.startsWith('#')) {
        const cp = ref[1] === 'x' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10)
        const valid = cp === 0x9 || cp === 0xa || cp === 0xd || (cp >= 0x20 && cp <= 0xd7ff) ||
          (cp >= 0xe000 && cp <= 0xfffd) || (cp >= 0x10000 && cp <= 0x10ffff)
        if (valid) return String.fromCodePoint(cp)
      } else {
        const value = PREDEFINED[ref]
        if (value !== undefined) return value
      }
    }
    if (mode === 'sgml') return whole
    throw new MarkupFailure('xml-bad-entity', line)
  })
}

function newElement(name: string, line: number, mode: MarkupMode): Element {
  // SGML is case-insensitive; OFX names are upper case by convention.
  const local = localName(name)
  return { name: mode === 'sgml' ? local.toUpperCase() : local, attrs: {}, children: [], text: '', line }
}

/** Parses a document. Never throws; refuses before interpreting anything dangerous. */
export function parseMarkup(text: string, mode: MarkupMode, options: MarkupOptions = {}): MarkupResult {
  try {
    return parse(text, mode, mode === 'sgml' ? options.contentModel : undefined)
  } catch (e) {
    if (e instanceof MarkupFailure) return { ok: false, code: e.code, line: e.line }
    // A RangeError from a pathological input (a string too long to build) is still a refusal.
    return { ok: false, code: 'xml-malformed' }
  }
}

function parse(text: string, mode: MarkupMode, model: ContentModel | undefined): MarkupResult {
  const instructions: ProcessingInstruction[] = []
  // SGML leaves have no closing tag; any name that is closed somewhere is treated as a
  // container, every other one as a leaf whose text runs to the next tag.
  const closed = new Set<string>(model?.keys())
  if (mode === 'sgml') {
    for (const m of text.matchAll(/<\/([A-Za-z_][A-Za-z0-9_.:-]*)\s*>/g)) closed.add(localName(m[1] as string).toUpperCase())
  }

  const stack: Element[] = []
  let root: Element | undefined
  let leaf: Element | undefined
  let pos = 0
  let line = 1
  const fail: (code: MarkupErrorCode) => never = (code) => {
    throw new MarkupFailure(code, line)
  }
  const advance = (to: number): void => {
    for (let i = pos; i < to; i++) if (text.charCodeAt(i) === 10) line++
    pos = to
  }
  const addText = (raw: string): void => {
    if (raw === '') return
    const target = leaf ?? stack[stack.length - 1]
    if (target === undefined) {
      // SGML: the OFX 1.x header precedes the root, and some banks append junk after it.
      if (mode === 'xml' && /\S/.test(raw)) fail('xml-malformed')
      return
    }
    target.text += expand(raw, mode, line)
  }

  while (pos < text.length) {
    const lt = text.indexOf('<', pos)
    if (lt === -1) {
      addText(text.slice(pos))
      advance(text.length)
      break
    }
    addText(text.slice(pos, lt))
    advance(lt)

    if (text.startsWith('<!--', pos)) {
      const end = text.indexOf('-->', pos + 4)
      if (end === -1) fail('xml-truncated')
      advance(end + 3)
      continue
    }
    if (text.startsWith('<![CDATA[', pos)) {
      const end = text.indexOf(']]>', pos + 9)
      if (end === -1) fail('xml-truncated')
      const target = leaf ?? stack[stack.length - 1]
      if (target === undefined) return fail('xml-malformed')
      target.text += text.slice(pos + 9, end)
      advance(end + 3)
      continue
    }
    if (text.startsWith('<!', pos)) fail('xml-declaration-refused')
    if (text.startsWith('<?', pos)) {
      const end = text.indexOf('?>', pos + 2)
      if (end === -1) fail('xml-truncated')
      const m = /^([A-Za-z_][A-Za-z0-9_.:-]*)([\s\S]*)$/.exec(text.slice(pos + 2, end))
      if (m) instructions.push({ target: m[1] as string, body: (m[2] as string).trim() })
      advance(end + 2)
      continue
    }
    if (text.startsWith('</', pos)) {
      CLOSE.lastIndex = pos
      const m = CLOSE.exec(text)
      if (!m) return fail(text.indexOf('>', pos) === -1 ? 'xml-truncated' : 'xml-malformed')
      const name = localName(m[1] as string)
      leaf = undefined
      if (mode === 'xml') {
        const top = stack.pop()
        if (top === undefined || top.name !== name) fail('xml-malformed')
      } else {
        // Close up to the matching element; a closing tag that matches nothing is ignored.
        const upper = name.toUpperCase()
        let i = stack.length - 1
        while (i >= 0 && (stack[i] as Element).name.toUpperCase() !== upper) i--
        if (i >= 0) stack.length = i
      }
      advance(pos + m[0].length)
      continue
    }

    // Start tag.
    NAME.lastIndex = pos + 1
    const nameMatch = NAME.exec(text)
    if (!nameMatch) {
      if (mode === 'sgml') {
        // A lone "<" in SGML text is kept as text.
        addText('<')
        advance(pos + 1)
        continue
      }
      return fail(pos + 1 >= text.length ? 'xml-truncated' : 'xml-malformed')
    }
    const rawName = nameMatch[0]
    const startLine = line
    const el = newElement(rawName, startLine, mode)
    let cursor = pos + 1 + rawName.length
    for (;;) {
      ATTR.lastIndex = cursor
      const a = ATTR.exec(text)
      if (!a) break
      el.attrs[localName(a[1] as string)] = expand(a[2] ?? a[3] ?? '', mode, line)
      cursor = ATTR.lastIndex
    }
    TAG_END.lastIndex = cursor
    const end = TAG_END.exec(text)
    if (!end) return fail(text.indexOf('>', cursor) === -1 ? 'xml-truncated' : 'xml-malformed')
    const selfClosing = end[1] === '/'

    leaf = undefined
    let parent = stack[stack.length - 1]
    if (mode === 'sgml' && parent !== undefined && parent.children.length === 0 && /\S/.test(parent.text)) {
      // The parent already has text, so it was a leaf whose closing tag is missing.
      stack.pop()
      parent = stack[stack.length - 1]
    }
    if (model !== undefined && parent !== undefined) {
      const allows = (e: Element): boolean | undefined => model.get(e.name)?.has(el.name)
      if (allows(parent) === false) {
        let i = stack.length - 2
        while (i >= 0 && allows(stack[i] as Element) !== true) i--
        if (i >= 0) {
          stack.length = i + 1
          parent = stack[i]
        }
      }
    }
    if (parent === undefined) {
      if (root !== undefined) fail('xml-malformed')
      root = el
    } else {
      parent.children.push(el)
    }
    advance(TAG_END.lastIndex)

    if (selfClosing) continue
    if (mode === 'sgml' && !closed.has(el.name.toUpperCase()) && parent !== undefined) {
      leaf = el
      continue
    }
    if (stack.length >= MAX_DEPTH) fail('xml-too-deep')
    stack.push(el)
  }

  if (root === undefined) return { ok: false, code: mode === 'xml' && text.trim() !== '' ? 'xml-malformed' : 'xml-truncated', line }
  // In SGML the open elements are closed implicitly, except the root: a file cut short before
  // its last closing tag may be missing transactions and balances.
  if (stack.length > 0) return { ok: false, code: 'xml-truncated', line }
  return { ok: true, root, instructions }
}

// Navigation helpers. Names are matched exactly in XML; OFX callers pass upper-case names.

export function child(el: Element | undefined, name: string): Element | undefined {
  return el?.children.find((c) => c.name === name)
}

export function children(el: Element | undefined, name: string): Element[] {
  return el === undefined ? [] : el.children.filter((c) => c.name === name)
}

/** Follows a slash-separated path of child names: `at(ntry, 'BookgDt/Dt')`. */
export function at(el: Element | undefined, path: string): Element | undefined {
  let cur = el
  for (const part of path.split('/')) cur = child(cur, part)
  return cur
}

/** Trimmed text at a path, or undefined if the element is absent or empty. */
export function textAt(el: Element | undefined, path: string): string | undefined {
  const t = at(el, path)?.text.trim()
  return t === undefined || t === '' ? undefined : t
}

/** Every descendant with this name, in document order, not descending into matches. */
export function findAll(el: Element, name: string): Element[] {
  const out: Element[] = []
  const walk = (e: Element): void => {
    for (const c of e.children) {
      if (c.name === name) out.push(c)
      else walk(c)
    }
  }
  walk(el)
  return out
}
