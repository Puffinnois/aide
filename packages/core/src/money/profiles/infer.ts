// Proposes a bank profile for an unknown CSV file from its header and first rows (spec §7.3),
// with heuristics only: header vocabulary first, then what the values look like. Every part of
// the proposal carries a confidence and a reason, and anything the data cannot settle (dates
// valid both day-first and month-first, amounts with no decimals) is reported as low
// confidence rather than guessed silently.
import {
  daysInMonth,
  normaliseHeaderCell,
  parseDateWithFormat,
  parseMinor,
  type CsvAmount,
  type CsvColumn,
  type CsvColumns,
  type CsvDelimiter,
  type CsvFieldGuess,
  type CsvInference,
  type CsvProfile,
  type CsvProfileField,
} from '@aide/shared'
import { failure, guarded, type ParseOptions } from '../parsers/common.js'
import { decodeCsv, detectDelimiter, filledWidth, HEADER_SEARCH_ROWS, previewCsv, readCsvRecords, type CsvRecord } from '../parsers/csv.js'
import type { ParseError } from '../types.js'
import { CREDIT_VALUES, DEBIT_VALUES, looksFrench, readHeaderCell, type HeaderReading } from './vocabulary.js'

const SAMPLE_CHARS = 256 * 1024
const SAMPLE_RECORDS = 300
const DATA_ROWS = 200
/** Below this a field needs the user's eye; the proposal is then `needs-confirmation`. */
export const CONFIDENT = 0.8

/** The fields every profile needs; the overall confidence is the lowest of these. */
const REQUIRED: readonly CsvProfileField[] = [
  'delimiter', 'header', 'date', 'dateFormat', 'description', 'amount', 'sign', 'decimalSeparator', 'currency',
]

export interface InferOptions {
  /** The account's currency, when the caller knows it. */
  currency?: string
  maxBytes?: number
  /** Data rows in the preview. Default 10. */
  previewRows?: number
}

export type InferResult = { ok: true; inference: CsvInference } | { ok: false; error: ParseError }

interface ColumnStats {
  index: number
  nonEmpty: number
  dates: number
  numbers: number
  negatives: number
  textLength: number
}

const DATE_SHAPE = /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{8}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}[ -]\p{L}{3,9}\.?[ -]\d{2,4}|\p{L}{3,9}\.? \d{1,2},? \d{4})(?:$|[ T])/u
const NUMBER_SHAPE = /^[-+−(]?\s*[€$£]?\s*[-+−]?\d[\d\s.,'’  ]*\s*[€$£]?\s*\)?[-+−]?$/

function looksLikeAmount(raw: string): boolean {
  return NUMBER_SHAPE.test(raw) && parseMinor(raw, 'XXX').ok
}

function statsFor(records: readonly CsvRecord[], width: number): ColumnStats[] {
  const stats: ColumnStats[] = Array.from({ length: width }, (_, index) => ({ index, nonEmpty: 0, dates: 0, numbers: 0, negatives: 0, textLength: 0 }))
  for (const r of records) {
    for (const s of stats) {
      const v = (r.cells[s.index] ?? '').trim()
      if (v === '') continue
      s.nonEmpty++
      s.textLength += Math.min(v.length, 200)
      if (DATE_SHAPE.test(v)) s.dates++
      else if (looksLikeAmount(v)) {
        s.numbers++
        if (/^[-−(]|[-−)]$/.test(v)) s.negatives++
      }
    }
  }
  return stats
}

const ratio = (part: number, whole: number): number => (whole === 0 ? 0 : part / whole)

// Dates

interface Guess<T> {
  value: T
  confidence: number
  reason: string
  detail?: string
}

function guess<T>(value: T, confidence: number, reason: string, detail?: string): Guess<T> {
  return detail === undefined ? { value, confidence, reason } : { value, confidence, reason, detail: detail.slice(0, 120) }
}

function validDate(year: number, month: number, day: number): boolean {
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
}

/**
 * The date format of a column's values. The day/month order of numeric dates is decided by the
 * data: a first number above 12 means day-first, a second number above 12 month-first. When every
 * date reads both ways the order falls back to the file's language and is reported as
 * `date-order-ambiguous` with low confidence.
 */
export function inferDateFormat(values: readonly string[], preferDayFirst: boolean): Guess<string> | undefined {
  const shapes = new Map<string, number>()
  let dayOnly = 0
  let monthOnly = 0
  let ambiguous = 0
  for (const raw of values) {
    const v = raw.trim()
    let key: string | undefined
    let m: RegExpExecArray | null
    if ((m = /^(\d{4})([-/.])\d{1,2}\2\d{1,2}(?:$|[ T])/.exec(v))) key = `YYYY${m[2]}MM${m[2]}DD`
    else if (/^\d{8}$/.test(v)) key = 'YYYYMMDD'
    else if ((m = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})(?:$|[ T])/.exec(v))) {
      const [a, b, y] = [Number(m[1]), Number(m[3]), Number(m[4])]
      const year = (m[4] as string).length === 2 ? 2000 + y : y
      const df = validDate(year, b, a)
      const mf = validDate(year, a, b)
      if (df && !mf) dayOnly++
      else if (mf && !df) monthOnly++
      else if (df && mf && a !== b) ambiguous++
      key = `num${m[2]}${(m[4] as string).length === 2 ? 'YY' : 'YYYY'}`
    } else if ((m = /^\d{1,2}([ -])\p{L}{3,9}\.?\1(\d{4}|\d{2})(?:$|[ T])/u.exec(v))) {
      key = `DD${m[1]}MMM${m[1]}${(m[2] as string).length === 2 ? 'YY' : 'YYYY'}`
    } else if (/^\p{L}{3,9}\.? \d{1,2},? \d{4}(?:$|[ T])/u.test(v)) key = 'MMM D, YYYY'
    if (key !== undefined) shapes.set(key, (shapes.get(key) ?? 0) + 1)
  }
  let top: [string, number] | undefined
  for (const entry of shapes) if (top === undefined || entry[1] > top[1]) top = entry
  if (top === undefined) return undefined
  const [shape, count] = top

  let result: Guess<string>
  if (shape.startsWith('num')) {
    const sep = shape[3] as string
    const year = shape.slice(4)
    const dayFirst = `DD${sep}MM${sep}${year}`
    const monthFirst = `MM${sep}DD${sep}${year}`
    if (dayOnly > 0 && monthOnly === 0) result = guess(dayFirst, 0.95, 'date-order-from-data')
    else if (monthOnly > 0 && dayOnly === 0) result = guess(monthFirst, 0.95, 'date-order-from-data')
    else if (dayOnly > 0 && monthOnly > 0) {
      result = guess(dayOnly >= monthOnly ? dayFirst : monthFirst, 0.3, 'date-order-conflict', `${dayOnly} day-first, ${monthOnly} month-first`)
    } else {
      result = guess(preferDayFirst ? dayFirst : monthFirst, 0.3, 'date-order-ambiguous', `${ambiguous} dates valid both ways`)
    }
  } else {
    result = guess(shape, 0.95, 'date-shape-unambiguous')
  }
  const total = values.filter((v) => v.trim() !== '').length
  const readable = values.filter((v) => parseDateWithFormat(v, result.value) !== undefined).length
  // A doubt already reported (an order conflict) is the more useful reason to keep.
  if (result.confidence <= 0.5) return result
  if (ratio(count, total) < 0.9) return { ...result, confidence: 0.5, reason: 'date-shapes-mixed' }
  if (ratio(readable, total) < 0.9) return { ...result, confidence: 0.5, reason: 'dates-unreadable' }
  return result
}

/**
 * The decimal mark from amounts whose last mark can only be decimal: two different marks, or one
 * mark followed by other than three digits. Amounts without decimals settle nothing.
 */
export function inferDecimalSeparator(values: readonly string[], fallback: ',' | '.'): Guess<',' | '.'> {
  let comma = 0
  let dot = 0
  for (const raw of values) {
    const marks = raw.replace(/[^.,]/g, '')
    const last = marks[marks.length - 1]
    if (last !== '.' && last !== ',') continue
    const digits = /[.,](\d*)[^.,]*$/.exec(raw)?.[1] ?? ''
    if (new Set(marks).size === 2 || (marks.length === 1 && digits.length !== 3 && digits.length > 0)) {
      if (last === ',') comma++
      else dot++
    }
  }
  if (comma > 0 && dot === 0) return guess(',', 0.95, 'decimal-from-data')
  if (dot > 0 && comma === 0) return guess('.', 0.95, 'decimal-from-data')
  if (comma > 0 && dot > 0) return guess(comma >= dot ? ',' : '.', 0.3, 'decimal-conflict', `${comma} comma, ${dot} dot`)
  return guess(fallback, 0.5, 'decimal-not-shown')
}

// Header

interface Header {
  index: number
  record: CsvRecord
  readings: HeaderReading[]
  hits: number
}

const CORE_ROLES = new Set(['operation-date', 'date', 'value-date', 'description', 'amount', 'debit', 'credit', 'balance'])

/** The first of the file's first rows whose cells name at least two kinds of column, a date or amount among them. */
function findHeader(records: readonly CsvRecord[]): Header | undefined {
  const limit = Math.min(records.length, HEADER_SEARCH_ROWS)
  for (let index = 0; index < limit; index++) {
    const record = records[index] as CsvRecord
    if (record.cells.some((c) => DATE_SHAPE.test(c.trim()))) continue
    const readings = record.cells.map(readHeaderCell)
    const roles = new Set(readings.map((r) => r.role).filter((r) => r !== undefined && CORE_ROLES.has(r)))
    const anchored = [...roles].some((r) => r !== 'description' && r !== 'balance')
    if (roles.size >= 2 && anchored) return { index, record, readings, hits: roles.size }
  }
  return undefined
}

/**
 * A preamble line that carries the account number ("Compte de Dépôt carte n° 00000000001",
 * "Numéro de compte : 0123456"): its text up to the colon or the first digit is the label.
 */
function preambleAccountLabel(preamble: readonly CsvRecord[]): string | undefined {
  for (const record of preamble) {
    const first = record.cells.map((c) => c.trim()).find((c) => c !== '')
    if (first === undefined || !/^(?:numero de compte|n de compte|no de compte|compte|account number|account)\b/.test(normaliseHeaderCell(first))) continue
    const rest = record.cells.join(' ')
    if (!/\d{5,}/.test(rest.replace(/[\s-]/g, ''))) continue
    const cut = first.search(/[:\d]/)
    const label = (cut === -1 ? first : first.slice(0, cut)).trim()
    if (normaliseHeaderCell(label) !== '') return label.slice(0, 80)
  }
  return undefined
}

// Inference

interface Assignment {
  date?: Guess<number>
  description?: Guess<number[]>
  amount?: Guess<{ kind: 'signed'; column: number } | { kind: 'debit-credit'; debit: number; credit: number } | { kind: 'indicator'; column: number; indicator: number }>
  balance?: Guess<number>
  id?: number
  currency?: number
  account?: number
}

function fromHeader(header: Header, stats: ColumnStats[], data: readonly CsvRecord[]): Assignment {
  const out: Assignment = {}
  const roleAt = (role: string): number[] => header.readings.flatMap((r, i) => (r.role === role ? [i] : []))
  const cell = (i: number): string => (header.record.cells[i] ?? '').trim()
  const usable = (i: number, kind: 'dates' | 'numbers'): boolean => {
    const s = stats[i]
    return s !== undefined && (s.nonEmpty === 0 || ratio(s[kind], s.nonEmpty) >= 0.5)
  }

  const dateCandidates: Array<[string, number, string]> = [
    ['operation-date', 0.95, 'header-operation-date'],
    ['date', 0.9, 'header-date'],
    ['value-date', 0.6, 'header-value-date-only'],
  ]
  for (const [role, confidence, reason] of dateCandidates) {
    const i = roleAt(role).find((c) => usable(c, 'dates'))
    if (i !== undefined) {
      out.date = guess(i, confidence, reason, cell(i))
      break
    }
  }

  const debit = roleAt('debit').find((c) => usable(c, 'numbers'))
  const credit = roleAt('credit').find((c) => usable(c, 'numbers'))
  const amount = roleAt('amount').find((c) => usable(c, 'numbers'))
  if (debit !== undefined && credit !== undefined) {
    out.amount = guess({ kind: 'debit-credit', debit, credit }, 0.95, 'header-debit-credit', `${cell(debit)} / ${cell(credit)}`)
  } else if (amount !== undefined) {
    const indicator = roleAt('indicator').find((c) => isIndicatorColumn(data, c))
    out.amount =
      indicator === undefined || (stats[amount]?.negatives ?? 0) > 0
        ? guess({ kind: 'signed', column: amount }, 0.95, 'header-amount', cell(amount))
        : guess({ kind: 'indicator', column: amount, indicator }, 0.9, 'header-indicator', `${cell(amount)} / ${cell(indicator)}`)
  }

  const description = roleAt('description').filter((c) => mostlyFilled(stats[c], data.length))
  if (description.length > 0) out.description = guess(description.slice(0, 5), 0.9, 'header-vocabulary', description.map(cell).join(' + '))
  const balance = roleAt('balance').find((c) => usable(c, 'numbers'))
  if (balance !== undefined) out.balance = guess(balance, 0.9, 'header-vocabulary', cell(balance))
  // An id column holds ids: nearly unique, without spaces. A "Référence" of free text is a
  // description (some exports put the payee there), used when no other column describes.
  for (const c of roleAt('id')) {
    if (looksLikeIds(data, c)) {
      out.id ??= c
    } else if (out.description === undefined && /^ref/.test(normaliseHeaderCell(cell(c))) && mostlyFilled(stats[c], data.length)) {
      out.description = guess([c], 0.8, 'header-reference-text', cell(c))
    }
  }
  const [currency] = roleAt('currency')
  if (currency !== undefined) out.currency = currency
  const [account] = roleAt('account')
  if (account !== undefined) out.account = account
  return out
}

/** Filled on at least half the rows: an empty column describes nothing. */
function mostlyFilled(s: ColumnStats | undefined, rows: number): boolean {
  return s !== undefined && ratio(s.nonEmpty, rows) >= 0.5
}

function looksLikeIds(data: readonly CsvRecord[], column: number): boolean {
  const values = data.map((r) => (r.cells[column] ?? '').trim()).filter((v) => v !== '')
  if (values.length === 0) return false
  const spaced = values.filter((v) => /\s/.test(v)).length
  return ratio(new Set(values).size, values.length) >= 0.9 && ratio(spaced, values.length) <= 0.1
}

const KNOWN_DEBIT = new Set(DEBIT_VALUES.map(normaliseHeaderCell))
const KNOWN_CREDIT = new Set(CREDIT_VALUES.map(normaliseHeaderCell))

function isIndicatorColumn(data: readonly CsvRecord[], column: number): boolean {
  let seen = 0
  for (const r of data) {
    const v = normaliseHeaderCell(r.cells[column] ?? '')
    if (v === '') continue
    if (!KNOWN_DEBIT.has(v) && !KNOWN_CREDIT.has(v)) return false
    seen++
  }
  return seen > 0
}

/** Fills what the header did not give from what the values look like. */
function fromData(out: Assignment, stats: ColumnStats[], data: readonly CsvRecord[]): void {
  const used = new Set<number>()
  const mark = (i: number | undefined): void => {
    if (i !== undefined) used.add(i)
  }
  mark(out.date?.value)
  out.description?.value.forEach(mark)
  if (out.amount !== undefined) {
    const a = out.amount.value
    if (a.kind === 'debit-credit') [a.debit, a.credit].forEach(mark)
    else [a.column, a.kind === 'indicator' ? a.indicator : undefined].forEach(mark)
  }
  mark(out.balance?.value)
  ;[out.id, out.currency, out.account].forEach(mark)

  if (out.date === undefined) {
    const s = stats.find((c) => !used.has(c.index) && c.nonEmpty > 0 && ratio(c.dates, c.nonEmpty) >= 0.8)
    if (s !== undefined) {
      out.date = guess(s.index, 0.6, 'data-dates')
      used.add(s.index)
    }
  }
  const numeric = stats.filter((c) => !used.has(c.index) && c.nonEmpty > 0 && ratio(c.numbers, c.nonEmpty) >= 0.9)
  if (out.amount === undefined && numeric.length > 0) {
    // Two numeric columns of which each row fills exactly one: money out, then money in.
    let pair: [number, number] | undefined
    for (let x = 0; x < numeric.length - 1 && pair === undefined; x++) {
      const a = (numeric[x] as ColumnStats).index
      const b = (numeric[x + 1] as ColumnStats).index
      let exclusive = 0
      let rows = 0
      for (const r of data) {
        const fa = (r.cells[a] ?? '').trim() !== ''
        const fb = (r.cells[b] ?? '').trim() !== ''
        if (!fa && !fb) continue
        rows++
        if (fa !== fb) exclusive++
      }
      if (rows > 0 && ratio(exclusive, rows) >= 0.9) pair = [a, b]
    }
    if (pair !== undefined) {
      out.amount = guess({ kind: 'debit-credit', debit: pair[0], credit: pair[1] }, 0.5, 'data-exclusive-pair')
      used.add(pair[0])
      used.add(pair[1])
    } else {
      const first = numeric[0] as ColumnStats
      out.amount = guess({ kind: 'signed', column: first.index }, 0.5, 'data-number-column')
      used.add(first.index)
    }
  }
  if (out.balance === undefined && out.amount !== undefined && out.amount.reason.startsWith('data')) {
    const right = numeric.find((c) => !used.has(c.index) && ratio(c.nonEmpty, data.length) >= 0.9)
    if (right !== undefined) {
      out.balance = guess(right.index, 0.5, 'data-number-column')
      used.add(right.index)
    }
  }
  if (out.description === undefined) {
    const text = stats
      .filter((c) => !used.has(c.index) && mostlyFilled(c, data.length) && c.dates === 0 && ratio(c.numbers, c.nonEmpty) < 0.5)
      .sort((x, y) => y.textLength / y.nonEmpty - x.textLength / x.nonEmpty)[0]
    if (text !== undefined) out.description = guess([text.index], 0.5, 'data-longest-text')
  }
}

/** Proposes a profile for a CSV file. Fails only when the file is not a readable table of dated amounts. Never throws. */
export function inferCsvProfile(bytes: Uint8Array, options: InferOptions = {}): InferResult {
  const limits: ParseOptions = {}
  if (options.maxBytes !== undefined) limits.maxBytes = options.maxBytes
  if (options.currency !== undefined) limits.currency = options.currency
  // The parsers' size, emptiness and currency checks.
  const checked = guarded(bytes, limits, () => ({ ok: true, statements: [] }))
  if (!checked.ok) return checked
  try {
    return infer(bytes, options, limits)
  } catch (e) {
    return failure('parser-crashed', e instanceof Error ? e.message.slice(0, 200) : undefined)
  }
}

function infer(bytes: Uint8Array, options: InferOptions, limits: ParseOptions): InferResult {
  const fields = new Map<CsvProfileField, CsvFieldGuess>()
  const note = (field: CsvProfileField, g: { confidence: number; reason: string; detail?: string }): void => {
    const entry: CsvFieldGuess = { field, confidence: g.confidence, reason: g.reason }
    if (g.detail !== undefined) entry.detail = g.detail.slice(0, 120)
    fields.set(field, entry)
  }

  // Decoded whole: cutting the bytes first could split a UTF-8 sequence and change the verdict.
  const decoded = decodeCsv(bytes)
  const text = decoded.text.slice(0, SAMPLE_CHARS)
  const delimiter: CsvDelimiter | undefined = detectDelimiter(text)
  if (delimiter === undefined) return failure('csv-delimiter-unknown')
  const records = readCsvRecords(text, delimiter, SAMPLE_RECORDS).records

  const header = findHeader(records)
  const after = header === undefined ? records : records.slice(header.index + 1)
  // Data rows: as wide as the widest of the first rows after the header, give or take a trailing cell.
  const widths = after.slice(0, 50).map((r) => filledWidth(r.cells))
  const width = Math.max(header === undefined ? 0 : filledWidth(header.record.cells), ...widths, 0)
  const data = after.filter((r) => filledWidth(r.cells) >= 2 && r.cells.some((c) => DATE_SHAPE.test(c.trim()))).slice(0, DATA_ROWS)
  if (data.length === 0) return failure('csv-no-data')
  note('delimiter', data.length >= 3 ? guess(delimiter, 0.95, 'consistent-columns') : guess(delimiter, 0.6, 'few-rows'))

  const stats = statsFor(data, width)
  const assignment: Assignment = header === undefined ? {} : fromHeader(header, stats, data)
  fromData(assignment, stats, data)
  const { date, amount, description, balance } = assignment
  if (date === undefined) return failure('csv-no-date-column')
  if (amount === undefined) return failure('csv-no-amount-column')
  if (header === undefined) note('header', guess(null, 0.6, 'no-header'))
  else note('header', guess(header.index, header.hits >= 3 ? 0.95 : 0.8, 'header-vocabulary', `line ${header.record.line}`))
  note('date', date)
  note('amount', amount)
  note('description', description ?? guess(null, 0.2, 'not-found'))
  note('balance', balance ?? guess(null, 1, 'not-found'))
  note('id', assignment.id === undefined ? guess(null, 1, 'not-found') : guess(null, 0.9, 'header-vocabulary'))
  const accountLabel = assignment.account === undefined && header !== undefined ? preambleAccountLabel(records.slice(0, header.index)) : undefined
  if (assignment.account !== undefined) note('account', guess(null, 0.9, 'header-vocabulary'))
  else if (accountLabel !== undefined) note('account', guess(null, 0.7, 'preamble-line', accountLabel))
  else note('account', guess(null, 1, 'not-found'))

  const headerCells = header?.record.cells ?? []
  const french = looksFrench(headerCells) || delimiter === ';'

  const cellsOf = (i: number): string[] => data.map((r) => (r.cells[i] ?? '').trim()).filter((v) => v !== '')
  const dateFormat = inferDateFormat(cellsOf(date.value), french)
  if (dateFormat === undefined) return failure('csv-no-date-column')
  note('dateFormat', dateFormat)

  const amountColumns =
    amount.value.kind === 'debit-credit' ? [amount.value.debit, amount.value.credit] : [amount.value.column]
  if (balance !== undefined) amountColumns.push(balance.value)
  const decimal = inferDecimalSeparator(amountColumns.flatMap(cellsOf), french ? ',' : '.')
  note('decimalSeparator', decimal)

  // Sign convention.
  let expenses: 'negative' | 'positive' = 'negative'
  if (amount.value.kind === 'debit-credit') note('sign', guess(null, 1, 'separate-columns'))
  else if (amount.value.kind === 'indicator') note('sign', guess(null, 0.9, 'indicator-column'))
  else {
    const values = cellsOf(amount.value.column)
    const negatives = values.filter((v) => /^[-−(]|[-−)]$/.test(v)).length
    const positives = values.length - negatives
    if (negatives >= positives) note('sign', guess(null, 0.9, 'mostly-negative'))
    else if (negatives === 0) {
      expenses = 'positive'
      note('sign', guess(null, 0.4, 'all-positive'))
    } else if (positives >= negatives * 3) {
      expenses = 'positive'
      note('sign', guess(null, 0.4, 'mostly-positive', `${positives} positive, ${negatives} negative`))
    } else note('sign', guess(null, 0.5, 'sign-unclear', `${positives} positive, ${negatives} negative`))
  }

  // Currency: a column, a unit in the header, or the caller's.
  const headerCurrency = header?.readings.find((r) => r.currency !== undefined)?.currency
  let currency: string | undefined
  if (assignment.currency !== undefined) note('currency', guess(null, 0.9, 'header-column'))
  else if (headerCurrency !== undefined) {
    currency = headerCurrency
    note('currency', guess(null, 0.9, 'header-unit', headerCurrency))
  } else if (options.currency !== undefined) {
    currency = options.currency
    note('currency', guess(null, 0.9, 'caller', options.currency))
  } else note('currency', guess(null, 0.2, 'unknown'))

  if (decoded.encoding === 'windows-1252') note('encoding', guess(null, 1, 'not-utf-8'))
  else if (/[\u0080-\uffff]/.test(text)) note('encoding', guess(null, 1, 'utf-8'))
  else note('encoding', guess(null, 1, 'ascii-only'))

  // Columns by header name where the name is unique, by position otherwise.
  const names = headerCells.map(normaliseHeaderCell)
  const ref = (i: number): CsvColumn => {
    const name = names[i]
    return header !== undefined && name !== undefined && name !== '' && names.indexOf(name) === names.lastIndexOf(name)
      ? (headerCells[i] as string).trim()
      : i + 1
  }
  const columns: CsvColumns = {
    date: ref(date.value),
    description: (description?.value ?? [date.value]).map(ref),
  }
  if (balance !== undefined) columns.balance = ref(balance.value)
  if (assignment.id !== undefined) columns.id = ref(assignment.id)
  if (assignment.currency !== undefined) columns.currency = ref(assignment.currency)
  if (assignment.account !== undefined) columns.account = ref(assignment.account)
  const a = amount.value
  const amountProfile: CsvAmount =
    a.kind === 'signed'
      ? { kind: 'signed', column: ref(a.column), expenses }
      : a.kind === 'debit-credit'
        ? { kind: 'debit-credit', debit: ref(a.debit), credit: ref(a.credit) }
        : { kind: 'indicator', column: ref(a.column), indicator: ref(a.indicator), debitValues: [...DEBIT_VALUES], creditValues: [...CREDIT_VALUES] }

  const profile: CsvProfile = {
    version: 1,
    delimiter,
    hasHeader: header !== undefined,
    dateFormat: dateFormat.value,
    decimalSeparator: decimal.value,
    columns,
    amount: amountProfile,
  }
  if (decoded.encoding === 'windows-1252') profile.encoding = 'windows-1252'
  else if (decoded.encoding === 'utf-8' && /[\u0080-\uffff]/.test(text)) profile.encoding = 'utf-8'
  if (currency !== undefined) profile.currency = currency
  if (accountLabel !== undefined) profile.accountLabel = accountLabel

  // Read the sample with the proposal: rows it cannot read lower the field responsible.
  const check = previewCsv(bytes, profile, { ...limits, rows: 100 })
  if (!check.ok) return check
  const lastGood = check.preview.rows.findLastIndex((r) => r.problem === undefined)
  const problems = check.preview.rows.slice(0, lastGood + 1).filter((r) => r.problem !== undefined)
  const examined = lastGood + 1
  if (examined === 0) return failure('csv-no-data')
  for (const [field, codes] of [['dateFormat', ['date-invalid']], ['amount', ['amount-invalid', 'amount-missing', 'indicator-unknown']]] as const) {
    const n = problems.filter((p) => (codes as readonly string[]).includes(p.problem as string)).length
    const current = fields.get(field)
    if (n > 0 && ratio(n, examined) > 0.1 && current !== undefined) {
      note(field, { confidence: Math.min(current.confidence, 0.4), reason: 'rows-unreadable', detail: `${n} of ${examined} rows` })
    }
  }

  const ordered = [...fields.values()].sort((x, y) => FIELD_ORDER.indexOf(x.field) - FIELD_ORDER.indexOf(y.field))
  const confidence = Math.min(...REQUIRED.map((f) => fields.get(f)?.confidence ?? 0))
  const limit = Math.max(1, Math.min(Math.trunc(options.previewRows ?? 10), 100))
  return {
    ok: true,
    inference: {
      status: confidence >= CONFIDENT ? 'confident' : 'needs-confirmation',
      confidence,
      profile,
      fields: ordered,
      preview: { ...check.preview, rows: check.preview.rows.slice(0, limit) },
    },
  }
}

const FIELD_ORDER: readonly CsvProfileField[] = [
  'delimiter', 'encoding', 'header', 'date', 'dateFormat', 'description', 'amount', 'sign', 'decimalSeparator', 'balance', 'id', 'currency', 'account',
]
