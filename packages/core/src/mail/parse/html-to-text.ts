// HTML mail reduced to text. A tokenizer that goes through the source once, from left to right:
// no DOM, nothing executed, nothing fetched, and no URL kept but the targets of links.
import { MAIL_LIMITS } from '@aide/shared'
import { cleanText } from './clean.js'
import { decodeEntities } from './entities.js'
import { LinkList, makeLink } from './links.js'
import type { ParsedLink } from './types.js'

export interface HtmlText {
  text: string
  links: ParsedLink[]
  /** The text was longer than `maxChars`. */
  truncated: boolean
}

const words = (s: string) => new Set(s.split(' '))

// Elements whose content is not markup: it ends at their end tag, whatever is in between.
const RAW = words('script style title textarea iframe noframes noembed xmp')
// Elements dropped with all they contain.
const DROPPED = words('template noscript svg math object select audio video canvas applet')
// What a head may contain. Anything else means its end tag is missing.
const IN_HEAD = words('html head meta link base title style script noscript template')
// Elements a hidden style is honoured on: those that always have an end tag.
const HIDEABLE = words('div span table section article a font center')

const PARAGRAPH = words('p h1 h2 h3 h4 h5 h6 ul ol dl blockquote pre')
const LINE = words(
  'div table tbody thead tfoot tr caption li dt dd section article header footer main aside nav address center form fieldset legend ' +
    'figure figcaption details summary hr body html',
)

const HIDDEN = /display\s{0,9}:\s{0,9}none|visibility\s{0,9}:\s{0,9}hidden|max-height\s{0,9}:\s{0,9}0(?![.\d])/i

const isSpace = (c: number) => c === 0x20 || (c >= 0x09 && c <= 0x0d)
const isLetter = (c: number) => (c | 0x20) >= 0x61 && (c | 0x20) <= 0x7a
const LT = '<'
const [GT, SLASH, EQUALS, QUOTE, APOSTROPHE] = [0x3e, 0x2f, 0x3d, 0x22, 0x27] as const

interface Tag {
  name: string
  /** Where the source goes on. */
  end: number
  selfClosing: boolean
  href?: string
  hidden: boolean
}

/** Reads the tag whose name starts at `from`; undefined when the source ends inside it. */
function readTag(html: string, from: number): Tag | undefined {
  const n = html.length
  let i = from
  while (i < n && !isSpace(html.charCodeAt(i)) && html.charCodeAt(i) !== SLASH && html.charCodeAt(i) !== GT) i++
  const tag: Tag = { name: html.slice(from, Math.min(i, from + 32)).toLowerCase(), end: n, selfClosing: false, hidden: false }
  let styled = false
  for (;;) {
    while (i < n && (isSpace(html.charCodeAt(i)) || html.charCodeAt(i) === SLASH)) i++
    if (i >= n) return undefined
    if (html.charCodeAt(i) === GT) {
      tag.selfClosing = html.charCodeAt(i - 1) === SLASH
      tag.end = i + 1
      return tag
    }
    const nameStart = i++
    while (i < n && !isSpace(html.charCodeAt(i)) && html.charCodeAt(i) !== SLASH && html.charCodeAt(i) !== GT && html.charCodeAt(i) !== EQUALS) i++
    const attribute = i - nameStart > 8 ? '' : html.slice(nameStart, i).toLowerCase()
    while (i < n && isSpace(html.charCodeAt(i))) i++
    let value = ''
    if (html.charCodeAt(i) === EQUALS) {
      i++
      while (i < n && isSpace(html.charCodeAt(i))) i++
      const quote = html.charCodeAt(i)
      if (quote === QUOTE || quote === APOSTROPHE) {
        const close = html.indexOf(html.charAt(i), i + 1)
        if (close < 0) return undefined
        value = html.slice(i + 1, close)
        i = close + 1
      } else {
        const start = i
        while (i < n && !isSpace(html.charCodeAt(i)) && html.charCodeAt(i) !== GT) i++
        value = html.slice(start, i)
      }
    }
    // The first of two attributes with one name counts, as in a browser.
    if (attribute === 'href') tag.href ??= value
    else if (attribute === 'hidden') tag.hidden = true
    else if (attribute === 'style' && !styled) {
      styled = true
      if (HIDDEN.test(decodeEntities(value.slice(0, 4000), true))) tag.hidden = true
    }
  }
}

/** Where the content of a raw element ends: at its end tag, or with the source. */
function endOfRaw(html: string, name: string, from: number): number {
  if (name === 'script') return endOfScript(html, from)
  for (let i = html.indexOf('</', from); i >= 0; i = html.indexOf('</', i + 2)) {
    const after = i + 2 + name.length
    if (html.slice(i + 2, after).toLowerCase() !== name) continue
    const c = html.charCodeAt(after)
    if (after >= html.length || isSpace(c) || c === SLASH || c === GT) return i
  }
  return html.length
}

/** Inside "<!--", a script may hold a whole "<script>…</script>" without ending. */
function endOfScript(html: string, from: number): number {
  const mark = /<!--|-->|<(\/?)script(?=[\s/>]|$)/gi
  mark.lastIndex = from
  let comment = false
  let nested = false
  for (let m = mark.exec(html); m !== null; m = mark.exec(html)) {
    if (m[0] === '<!--') {
      comment = true
      // "<!-->" opens and closes.
      mark.lastIndex -= 2
    } else if (m[0] === '-->') comment = nested = false
    else if (m[1] === '') nested = comment
    else if (nested) nested = false
    else return m.index
  }
  return html.length
}

/** Where a comment, CDATA section, doctype or processing instruction at `at` ends. */
function endOfDeclaration(html: string, at: number): number {
  const after = (mark: string, from: number) => {
    const i = html.indexOf(mark, from)
    return i < 0 ? html.length : i + mark.length
  }
  if (html.startsWith('<!--', at)) {
    if (html.startsWith('>', at + 4)) return at + 5
    if (html.startsWith('->', at + 4)) return at + 6
    const end = /--!?>/g
    end.lastIndex = at + 4
    return end.exec(html) === null ? html.length : end.lastIndex
  }
  if (html.slice(at, at + 9).toUpperCase() === '<![CDATA[') return after(']]>', at + 9)
  return after('>', at)
}

/** Collects the text and turns the breaks between its pieces into spaces, separators and lines. */
class Writer {
  private readonly chunks: string[] = []
  private length = 0
  private breaks = 0
  private space = false
  private cell = false
  private marker = ''

  constructor(private readonly max: number) {}

  get full(): boolean {
    return this.length > this.max
  }

  text(s: string): void {
    const flat = s.replace(/[\s\u00a0]+/g, ' ')
    if (flat === '' || flat === ' ') {
      this.space ||= flat === ' '
      return
    }
    const leads = flat.startsWith(' ')
    const trails = flat.endsWith(' ')
    if (this.length > 0) {
      if (this.breaks > 0) this.push('\n'.repeat(this.breaks))
      else if (this.cell) this.push(' | ')
      else if (this.space || leads) this.push(' ')
    }
    if (this.marker !== '') this.push(this.marker)
    this.push(flat.slice(leads ? 1 : 0, trails ? -1 : undefined))
    this.breaks = 0
    this.cell = false
    this.marker = ''
    this.space = trails
  }

  /** At least this many line breaks before what follows. */
  break(lines: number): void {
    this.breaks = Math.max(this.breaks, lines)
  }

  lineBreak(): void {
    this.breaks = Math.min(this.breaks + 1, 2)
  }

  nextCell(): void {
    this.cell = this.breaks === 0
  }

  item(marker: string): void {
    this.break(1)
    this.marker = marker
  }

  toString(): string {
    return this.chunks.join('')
  }

  private push(s: string): void {
    this.chunks.push(s)
    this.length += s.length
  }
}

/**
 * "&lt;script&gt;" is text that says "<script>". It is harmless where text is shown as text; a
 * space after the "<" keeps it harmless anywhere else. "<claire@cabinet.example>" is left alone.
 */
function defuse(s: string): string {
  return s.replace(/<(?=[a-z/!?])(?![\w.+-]{1,64}@[\w.-]{1,255}>)/gi, '< ')
}

/** Never throws, and takes time in proportion to the source. */
export function htmlToText(html: string, maxChars: number = MAIL_LIMITS.textBytes): HtmlText {
  const out = new Writer(maxChars)
  const links = new LinkList()
  const n = html.length
  /** The element being dropped, and how many of its name are open. */
  let dropped: { name: string; depth: number } | undefined
  let inHead = false
  let pre = false
  let anchor: { href: string; label: string } | undefined
  /** The number of the last item of each open list; undefined for one without numbers. */
  const lists: (number | undefined)[] = []

  const closeAnchor = () => {
    if (anchor !== undefined) links.add(makeLink(decodeEntities(anchor.href, true), defuse(anchor.label)))
    anchor = undefined
  }

  const text = (from: number, to: number) => {
    if (dropped !== undefined || inHead || from >= to) return
    const s = decodeEntities(html.slice(from, to))
    if (anchor !== undefined && anchor.label.length < MAIL_LIMITS.linkLabel * 4) anchor.label += s.slice(0, MAIL_LIMITS.linkLabel * 4)
    if (!pre) return out.text(s)
    s.split('\n').forEach((line, i) => {
      if (i > 0) out.lineBreak()
      out.text(line)
    })
  }

  const open = (tag: Tag) => {
    const { name } = tag
    if (inHead && !IN_HEAD.has(name)) inHead = false
    if (name === 'head') inHead = true
    if ((DROPPED.has(name) && !tag.selfClosing) || (tag.hidden && HIDEABLE.has(name))) {
      dropped = { name, depth: 1 }
      return
    }
    if (anchor !== undefined && (name === 'br' || name === 'td' || PARAGRAPH.has(name) || LINE.has(name))) anchor.label += ' '
    if (name === 'a') {
      closeAnchor()
      if (tag.href !== undefined) anchor = { href: tag.href, label: '' }
    } else if (name === 'br') out.lineBreak()
    else if (name === 'td' || name === 'th') out.nextCell()
    else if (name === 'li') {
      const last = lists.at(-1)
      if (last !== undefined) lists[lists.length - 1] = last + 1
      out.item(last === undefined ? '- ' : `${last + 1}. `)
    } else if (name === 'ul' || name === 'ol') {
      out.break(lists.length > 0 ? 1 : 2)
      lists.push(name === 'ol' ? 0 : undefined)
    } else if (PARAGRAPH.has(name)) out.break(2)
    else if (LINE.has(name)) out.break(1)
    if (name === 'pre') pre = true
  }

  const close = (name: string) => {
    if (name === 'head') inHead = false
    else if (name === 'a') closeAnchor()
    else if (name === 'ul' || name === 'ol') {
      lists.pop()
      out.break(lists.length > 0 ? 1 : 2)
    } else if (PARAGRAPH.has(name)) out.break(2)
    else if (LINE.has(name)) out.break(1)
    if (name === 'pre') pre = false
  }

  let i = 0
  while (i < n && !out.full) {
    const lt = html.indexOf(LT, i)
    if (lt < 0) {
      text(i, n)
      break
    }
    text(i, lt)
    const next = html.charCodeAt(lt + 1)
    const isEnd = next === SLASH
    if (isLetter(isEnd ? html.charCodeAt(lt + 2) : next)) {
      const tag = readTag(html, lt + (isEnd ? 2 : 1))
      // The source ends inside a tag: what is left is not text.
      if (tag === undefined) break
      i = tag.end
      if (!isEnd && RAW.has(tag.name)) {
        if (inHead && !IN_HEAD.has(tag.name)) inHead = false
        i = endOfRaw(html, tag.name, i)
      } else if (dropped !== undefined) {
        if (tag.name !== dropped.name) continue
        if (isEnd) dropped.depth--
        else if (!tag.selfClosing || HIDEABLE.has(tag.name)) dropped.depth++
        if (dropped.depth === 0) dropped = undefined
      } else if (isEnd) close(tag.name)
      else open(tag)
    } else if (isEnd || next === 0x21 || next === 0x3f) {
      i = endOfDeclaration(html, lt)
    } else {
      // A "<" that opens nothing is text.
      text(lt, lt + 1)
      i = lt + 1
    }
  }
  closeAnchor()
  return { text: defuse(cleanText(out.toString())), links: links.toArray(), truncated: out.full }
}
