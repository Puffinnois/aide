// Links as data: read from the text, checked, never opened.
import { MAIL_LIMITS } from '@aide/shared'
import { cleanLineOrNull } from './clean.js'
import type { ParsedLink } from './types.js'

// "facture.pdf" is a file, not a host, though it has the shape of one.
const FILE_ENDING = /\.(?:pdf|csv|ofx|qfx|qif|xml|json|txt|rtf|docx?|xlsx?|pptx?|od[stp]|zip|png|jpe?g|gif|svg|html?|ics|eml|php|js)$/i
const HOST_SHAPE = /^(?:[\p{L}\p{N}_-]+\.)+\p{L}[\p{L}\p{N}-]+\.?$/u

function parseHttp(raw: string): URL | undefined {
  try {
    const url = new URL(raw)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : undefined
  } catch {
    return undefined
  }
}

/** The host a word of a label names ("www.bank.example/login"), or undefined. */
function namedHost(word: string): string | undefined {
  const s = word.replace(/^[("'<[«“]/u, '')
  if (/^https?:\/\//i.test(s)) return parseHttp(s)?.hostname
  const end = s.search(/[/?#:,;!)"'>\]»”]/u)
  const host = end < 0 ? s : s.slice(0, end)
  if (!HOST_SHAPE.test(host) || FILE_ENDING.test(host)) return undefined
  return parseHttp(`http://${host}`)?.hostname
}

const bare = (host: string) => host.replace(/\.$/, '').replace(/^www\./, '')

/** The same host, or one inside the other: "bank.example" and "secure.bank.example". */
function sameSite(a: string, b: string): boolean {
  const x = bare(a)
  const y = bare(b)
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`)
}

/**
 * A link, or undefined for anything but an absolute http(s) URL. `mismatch` warns that the label
 * names another host than the one the URL leads to, or that the URL carries a user name, which
 * is only there to pass for a host ("https://bank.example@evil.example/").
 */
export function makeLink(rawUrl: string, rawLabel: string | null): ParsedLink | undefined {
  const url = parseHttp(rawUrl)
  if (url === undefined || url.href.length > MAIL_LIMITS.linkUrl) return undefined
  const label = cleanLineOrNull(rawLabel, MAIL_LIMITS.linkLabel)
  const host = url.hostname
  const mismatch =
    url.username !== '' ||
    (label ?? '').split(' ').some((word) => {
      const named = namedHost(word)
      return named !== undefined && !sameSite(named, host)
    })
  return { label, url: url.href, host, mismatch }
}

/** Links in the order they appear, each URL once, at most MAIL_LIMITS.links. */
export class LinkList {
  private readonly byUrl = new Map<string, ParsedLink>()

  add(link: ParsedLink | undefined): void {
    if (link === undefined) return
    const known = this.byUrl.get(link.url)
    if (known === undefined) {
      if (this.byUrl.size < MAIL_LIMITS.links) this.byUrl.set(link.url, link)
      return
    }
    // One label per URL: a misleading one before all, then any over none.
    if (!known.mismatch && (link.mismatch || known.label === null)) this.byUrl.set(link.url, link)
  }

  toArray(): ParsedLink[] {
    return [...this.byUrl.values()]
  }
}

/** What a sentence puts after a URL. A closing bracket stays when the URL opened it. */
function trimEnd(url: string): string {
  let open = 0
  for (const c of url) open += c === '(' ? 1 : c === ')' ? -1 : 0
  let end = url.length
  while (end > 0) {
    const c = url.charAt(end - 1)
    if (c === ')' && open < 0) open++
    else if (!'.,;:!?\'*_]}»”’'.includes(c)) break
    end--
  }
  return url.slice(0, end)
}

/** The http(s) URLs written in a plain text. */
export function linksInText(text: string): ParsedLink[] {
  const list = new LinkList()
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/gi)) list.add(makeLink(trimEnd(m[0]), null))
  return list.toArray()
}
