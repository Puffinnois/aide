// What a sender wrote, made safe to show as text. Every pattern here runs in linear time.
import { MAIL_LIMITS } from '@aide/shared'
import { clip, oneLine } from '../stores/text.js'

// Overrides, embeddings and isolates change the order characters are shown in:
// "invoice\u202Efdp.exe" reads "invoiceexe.pdf".
const BIDI = /[\u202a-\u202e\u2066-\u2069]/g
// Everything but the tab and the line feed.
const CONTROLS = /(?![\t\n])\p{Cc}/gu
// Newsletters pad the start of the text with these so that a list shows nothing else.
const PADDING = /(?:[\s\u00ad\u200b-\u200d\u2060\ufeff]|\u034f){2,}/g

/** A header, a name or a label, on one line. */
export function cleanLine(s: string, max: number): string {
  return clip(oneLine(s.replace(BIDI, '')), max)
}

export const cleanLineOrNull = (s: string | null | undefined, max: number): string | null => cleanLine(s ?? '', max) || null

/** A text over several lines: LF only, no trailing spaces, at most one blank line in a row. */
export function cleanText(s: string): string {
  const lines = s.replace(/\r\n?/g, '\n').replace(CONTROLS, '').replace(BIDI, '').split('\n')
  // Line by line: a pattern for "spaces before a line break" is quadratic on a run of spaces.
  return lines.map((l) => l.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

const URL_ONLY = /^<?https?:\/\/\S+$/i

/**
 * What a list row shows with no recap: the first lines that say something. Quoted lines, rules
 * ("-----"), bare links and what follows a signature mark are passed over, unless there is
 * nothing else.
 */
export function snippetOf(text: string): string {
  const start = text.slice(0, MAIL_LIMITS.snippet * 50)
  const kept: string[] = []
  let length = 0
  for (const raw of start.split('\n')) {
    if (length > MAIL_LIMITS.snippet || raw === '--') break
    const line = raw.replace(PADDING, ' ').trim()
    if (line.startsWith('>') || !/[\p{L}\p{N}]/u.test(line) || URL_ONLY.test(line)) continue
    kept.push(line)
    length += line.length + 1
  }
  return cleanLine(kept.length > 0 ? kept.join(' ') : start.replace(PADDING, ' '), MAIL_LIMITS.snippet)
}
