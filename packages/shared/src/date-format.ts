// Date formats as a bank profile writes them ("DD/MM/YYYY", "YYYYMMDD", "MMM D, YYYY"), and the
// reader for dates in those formats. A format is a short pattern rather than a fixed list, so a
// contributor can describe a new bank's layout by hand; the grammar is small enough to validate.
import { daysInMonth, toIsoDate } from './dates.js'

type DateToken =
  | { kind: 'year'; digits: 2 | 4 }
  | { kind: 'month' | 'day'; fixed: boolean }
  | { kind: 'month-name' }
  /** Spaces and commas: one or more of either in the value. */
  | { kind: 'gap' }
  | { kind: 'literal'; char: '/' | '-' | '.' }

const PIECES = /YYYY|YY|MMM|MM|M|DD|D|[/.\- ,]/y
const MAX_FORMAT_LENGTH = 24

// Month names in English and French, accents and case removed, abbreviated or full.
const MONTHS: Readonly<Record<string, number>> = {
  jan: 1, janv: 1, january: 1, janvier: 1,
  feb: 2, fev: 2, fevr: 2, february: 2, fevrier: 2,
  mar: 3, mars: 3, march: 3,
  apr: 4, avr: 4, april: 4, avril: 4,
  may: 5, mai: 5,
  jun: 6, juin: 6, june: 6,
  jul: 7, juil: 7, july: 7, juillet: 7,
  aug: 8, aou: 8, aout: 8, august: 8,
  sep: 9, sept: 9, september: 9, septembre: 9,
  oct: 10, october: 10, octobre: 10,
  nov: 11, november: 11, novembre: 11,
  dec: 12, december: 12, decembre: 12,
}

function compile(format: string): DateToken[] | undefined {
  if (format.length === 0 || format.length > MAX_FORMAT_LENGTH) return undefined
  const raw: string[] = []
  PIECES.lastIndex = 0
  while (PIECES.lastIndex < format.length) {
    const start = PIECES.lastIndex
    const m = PIECES.exec(format)
    if (!m || m.index !== start) return undefined
    raw.push(m[0])
  }
  const tokens: DateToken[] = []
  const counts = { year: 0, month: 0, day: 0 }
  const numeric = (p: string | undefined): boolean => p !== undefined && /^(?:YYYY|YY|MM|M|DD|D)$/.test(p)
  raw.forEach((p, i) => {
    // Two numbers with nothing between them ("YYYYMMDD") can only be split by fixed widths.
    const fixed = numeric(raw[i - 1]) || numeric(raw[i + 1])
    if (p === 'YYYY' || p === 'YY') {
      counts.year++
      tokens.push({ kind: 'year', digits: p === 'YYYY' ? 4 : 2 })
    } else if (p === 'MMM') {
      counts.month++
      tokens.push({ kind: 'month-name' })
    } else if (p === 'MM' || p === 'M') {
      counts.month++
      tokens.push({ kind: 'month', fixed })
    } else if (p === 'DD' || p === 'D') {
      counts.day++
      tokens.push({ kind: 'day', fixed })
    } else if (p === ' ' || p === ',') {
      if (tokens[tokens.length - 1]?.kind !== 'gap') tokens.push({ kind: 'gap' })
    } else {
      tokens.push({ kind: 'literal', char: p as '/' | '-' | '.' })
    }
  })
  if (counts.year !== 1 || counts.month !== 1 || counts.day !== 1) return undefined
  return tokens
}

/** True for a pattern this module can read: one year, one month and one day, plus separators. */
export function isDateFormat(format: string): boolean {
  return compile(format) !== undefined
}

function monthFromName(word: string): number | undefined {
  const key = word.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  return MONTHS[key]
}

const isDigit = (c: number): boolean => c >= 48 && c <= 57

/**
 * Reads `value` written in `format` and returns YYYY-MM-DD, or undefined if it does not fit or
 * names a day that does not exist. Day and month numbers take one or two digits unless two
 * numbers touch; month names are English or French, with or without a trailing dot
 * ("nov.", "Nov", "novembre"). A two-digit year 00-69 is 20YY and 70-99 is 19YY: nothing here
 * may read the clock. A time after the date ("2026-11-01 10:22", "...T10:22:00Z") is ignored.
 */
export function parseDateWithFormat(value: string, format: string): string | undefined {
  const tokens = compile(format)
  if (tokens === undefined) return undefined
  const s = value.trim()
  if (s.length > 64) return undefined
  let i = 0
  let year = -1
  let month = -1
  let day = -1
  const readNumber = (min: number, max: number): number | undefined => {
    let j = i
    while (j < s.length && j - i < max && isDigit(s.charCodeAt(j))) j++
    if (j - i < min) return undefined
    const n = Number(s.slice(i, j))
    i = j
    return n
  }
  for (const t of tokens) {
    if (t.kind === 'gap') {
      const start = i
      while (i < s.length && (s[i] === ' ' || s[i] === ',' || s[i] === ' ')) i++
      if (i === start) return undefined
    } else if (t.kind === 'literal') {
      if (s[i] !== t.char) return undefined
      i++
    } else if (t.kind === 'year') {
      const n = readNumber(t.digits, t.digits)
      if (n === undefined) return undefined
      year = t.digits === 4 ? n : n < 70 ? 2000 + n : 1900 + n
    } else if (t.kind === 'month-name') {
      const start = i
      while (i < s.length && /\p{L}/u.test(s[i] as string)) i++
      const m = monthFromName(s.slice(start, i))
      if (m === undefined) return undefined
      if (s[i] === '.') i++
      month = m
    } else {
      const n = t.fixed ? readNumber(2, 2) : readNumber(1, 2)
      if (n === undefined) return undefined
      if (t.kind === 'month') month = n
      else day = n
    }
  }
  const rest = s.slice(i)
  if (rest !== '' && !/^(?:[ T]+)\d{1,2}[:h]\d{2}/.test(rest)) return undefined
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return undefined
  return toIsoDate(year, month, day)
}
