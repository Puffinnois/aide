// CSV statements, read with a bank profile (spec §7.3). The reader is written here rather than
// taken from a library: RFC 4180 quoting plus what bank exports actually do (preamble lines
// before the header, summary lines after the data, a trailing delimiter, spaces before a quote,
// CR, LF or CRLF), with every loop bounded by the input's length.
import {
  csvProfileColumns,
  headerSignature,
  normaliseHeaderCell,
  parseDateWithFormat,
  parseMinor,
  type CsvColumn,
  type CsvDelimiter,
  type CsvPreview,
  type CsvPreviewRow,
  type CsvProfile,
} from '@aide/shared'
import type { ParsedBalance, ParsedStatement, ParsedTransaction, ParseError, ParseResult, ParseWarning } from '../types.js'
import { currencyCode, duplicateIdChecker, failure, guarded, joinDescription, warning, type ParseOptions } from './common.js'
import { decodeText } from './encoding.js'

/** Cells kept per record; the rest of a wider row is dropped with a warning. */
export const MAX_CSV_FIELDS = 512
/** Warnings kept per statement: a wrong profile on a large file would otherwise give one per row. */
export const MAX_CSV_WARNINGS = 500
/** How far down a file the header row is looked for: past any bank's preamble. */
export const HEADER_SEARCH_ROWS = 50
// Delimiter detection and header search only need the start of a file.
const SAMPLE_CHARS = 64 * 1024
const SAMPLE_RECORDS = 200

export interface CsvRecord {
  /** Line the record starts on, counted from 1. A quoted field can span several lines. */
  line: number
  cells: string[]
}

export interface CsvReadResult {
  /** Records with at least one non-blank cell. Blank lines are dropped. */
  records: CsvRecord[]
  /** The line of a record whose quoted field never closed; it ran to the end of the input. */
  unclosedQuoteLine?: number
  /** Lines of records wider than MAX_CSV_FIELDS. */
  wideLines: number[]
}

const QUOTE = 34
const LF = 10
const CR = 13
const SPACE = 32

/**
 * Splits text into records. Quoted fields may hold the delimiter, doubled quotes and line breaks;
 * text after a closing quote is kept ("ab"c reads abc); spaces before an opening quote are
 * ignored. Cells are not trimmed. Stops after `maxRecords` records. Never throws.
 */
export function readCsvRecords(text: string, delimiter: CsvDelimiter, maxRecords = Number.POSITIVE_INFINITY): CsvReadResult {
  const d = delimiter.charCodeAt(0)
  const n = text.length
  const records: CsvRecord[] = []
  const wideLines: number[] = []
  let unclosedQuoteLine: number | undefined
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0
  let line = 1
  const endOfField = (from: number): number => {
    let m = from
    while (m < n) {
      const c = text.charCodeAt(m)
      if (c === d || c === LF || c === CR) break
      m++
    }
    return m
  }
  while (i < n && records.length < maxRecords) {
    const recordLine = line
    const cells: string[] = []
    let wide = false
    for (;;) {
      let j = i
      while (j < n && text.charCodeAt(j) === SPACE && d !== SPACE) j++
      let field: string
      if (j < n && text.charCodeAt(j) === QUOTE) {
        const parts: string[] = []
        let k = j + 1
        let start = k
        let closed = false
        while (k < n) {
          const c = text.charCodeAt(k)
          if (c === QUOTE) {
            if (text.charCodeAt(k + 1) === QUOTE) {
              parts.push(text.slice(start, k + 1))
              k += 2
              start = k
              continue
            }
            parts.push(text.slice(start, k))
            k++
            closed = true
            break
          }
          if (c === LF || (c === CR && text.charCodeAt(k + 1) !== LF)) line++
          k++
        }
        if (!closed) {
          parts.push(text.slice(start, k))
          unclosedQuoteLine ??= recordLine
        }
        const m = endOfField(k)
        field = parts.join('') + text.slice(k, m)
        i = m
      } else {
        const m = endOfField(i)
        field = text.slice(i, m)
        i = m
      }
      if (cells.length < MAX_CSV_FIELDS) cells.push(field)
      else wide = true
      if (i < n && text.charCodeAt(i) === d) {
        i++
        continue
      }
      if (i < n) {
        i += text.charCodeAt(i) === CR && text.charCodeAt(i + 1) === LF ? 2 : 1
        line++
      }
      break
    }
    if (wide) wideLines.push(recordLine)
    if (cells.some((c) => c.trim() !== '')) records.push({ line: recordLine, cells })
  }
  const result: CsvReadResult = { records, wideLines }
  if (unclosedQuoteLine !== undefined) result.unclosedQuoteLine = unclosedQuoteLine
  return result
}

/** Cells up to the last non-empty one: a trailing delimiter adds an empty cell. */
export function filledWidth(cells: readonly string[]): number {
  let w = cells.length
  while (w > 0 && (cells[w - 1] as string).trim() === '') w--
  return w
}

/** The most common width (of two or more cells) among records, and how many records have it. */
export function modalWidth(records: readonly CsvRecord[]): { width: number; count: number } {
  const counts = new Map<number, number>()
  for (const r of records) {
    const w = filledWidth(r.cells)
    if (w >= 2) counts.set(w, (counts.get(w) ?? 0) + 1)
  }
  let best = { width: 0, count: 0 }
  for (const [width, count] of counts) {
    if (count > best.count || (count === best.count && width > best.width)) best = { width, count }
  }
  return best
}

/**
 * The delimiter that splits the start of the file into the most rows of one width, weighted by
 * that width: a French file read with "," splits each row at its decimal comma, consistently,
 * but into fewer columns than with ";". Undefined when no delimiter gives two columns.
 */
export function detectDelimiter(text: string): CsvDelimiter | undefined {
  const sample = text.slice(0, SAMPLE_CHARS)
  let best: { delimiter: CsvDelimiter; score: number } | undefined
  for (const delimiter of [';', '\t', ',', '|'] as const) {
    const { width, count } = modalWidth(readCsvRecords(sample, delimiter, SAMPLE_RECORDS).records)
    const score = count * (width - 1)
    if (count > 0 && (best === undefined || score > best.score)) best = { delimiter, score }
  }
  return best?.delimiter
}

/** Decodes a CSV file's bytes, honouring the profile's encoding but checking it against the bytes. */
export function decodeCsv(bytes: Uint8Array, encoding?: string): { text: string; encoding: string; warnings: ParseWarning[] } {
  const decoded = decodeText(bytes, encoding === undefined ? {} : { declared: encoding })
  return { text: decoded.text.replace(/^﻿/, ''), encoding: decoded.encoding, warnings: decoded.warnings }
}

// Layout: where the header is and which cell is which.

type ResolvedAmount =
  | { kind: 'signed'; column: number; expensesPositive: boolean }
  | { kind: 'debit-credit'; debit: number; credit: number }
  | { kind: 'indicator'; column: number; indicator: number; debit: Set<string>; credit: Set<string> }

interface ResolvedColumns {
  date: number
  description: number[]
  balance?: number
  id?: number
  currency?: number
  account?: number
  amount: ResolvedAmount
  /** One past the highest column used. */
  width: number
}

interface CsvLayout {
  delimiter: CsvDelimiter
  encoding: string
  records: CsvRecord[]
  /** Index in `records` of the header, or -1 without one. */
  headerIndex: number
  columns: ResolvedColumns
  warnings: ParseWarning[]
}

type LayoutResult = { ok: true; layout: CsvLayout } | { ok: false; error: ParseError }

function findHeader(records: readonly CsvRecord[], names: readonly string[]): number {
  const wanted = names.map(normaliseHeaderCell)
  const limit = Math.min(records.length, HEADER_SEARCH_ROWS)
  for (let r = 0; r < limit; r++) {
    const cells = new Set((records[r] as CsvRecord).cells.map(normaliseHeaderCell))
    if (wanted.every((w) => cells.has(w))) return r
  }
  return -1
}

function resolveColumns(profile: CsvProfile, header: CsvRecord | undefined): ResolvedColumns {
  const names = header?.cells.map(normaliseHeaderCell) ?? []
  // Names were checked by findHeader, so a name always resolves here.
  const at = (c: CsvColumn): number => (typeof c === 'number' ? c - 1 : names.indexOf(normaliseHeaderCell(c)))
  const { columns: c, amount: a } = profile
  let amount: ResolvedAmount
  if (a.kind === 'signed') amount = { kind: 'signed', column: at(a.column), expensesPositive: a.expenses === 'positive' }
  else if (a.kind === 'debit-credit') amount = { kind: 'debit-credit', debit: at(a.debit), credit: at(a.credit) }
  else {
    amount = {
      kind: 'indicator',
      column: at(a.column),
      indicator: at(a.indicator),
      debit: new Set(a.debitValues.map(normaliseHeaderCell)),
      credit: new Set(a.creditValues.map(normaliseHeaderCell)),
    }
  }
  const resolved: ResolvedColumns = {
    date: at(c.date),
    description: c.description.map(at),
    amount,
    width: Math.max(...csvProfileColumns(profile).map(at)) + 1,
  }
  if (c.balance !== undefined) resolved.balance = at(c.balance)
  if (c.id !== undefined) resolved.id = at(c.id)
  if (c.currency !== undefined) resolved.currency = at(c.currency)
  if (c.account !== undefined) resolved.account = at(c.account)
  return resolved
}

function layoutCsv(bytes: Uint8Array, profile: CsvProfile): LayoutResult {
  const decoded = decodeCsv(bytes, profile.encoding)
  const warnings = [...decoded.warnings]
  const delimiter = profile.delimiter ?? detectDelimiter(decoded.text)
  if (delimiter === undefined) return failure('csv-delimiter-unknown')
  const read = readCsvRecords(decoded.text, delimiter)
  if (read.unclosedQuoteLine !== undefined) warnings.push(warning('csv-quote-unclosed', read.unclosedQuoteLine))
  for (const line of read.wideLines.slice(0, 20)) warnings.push(warning('csv-row-too-wide', line))
  let headerIndex = -1
  if (profile.hasHeader) {
    const names = csvProfileColumns(profile).filter((c): c is string => typeof c === 'string')
    headerIndex = findHeader(read.records, names)
    if (headerIndex === -1) return failure('csv-header-not-found', names.join(', '))
  }
  const columns = resolveColumns(profile, read.records[headerIndex])
  return { ok: true, layout: { delimiter, encoding: decoded.encoding, records: read.records, headerIndex, columns, warnings } }
}

// Rows

interface GoodRow {
  kind: 'ok'
  line: number
  cells: string[]
  date: string
  amountMinor: number
  description: string
  currency: string
  balanceMinor?: number
  externalId?: string
  account?: string
  warnings: ParseWarning[]
}

interface SkippedRow {
  kind: 'skipped'
  line: number
  cells: string[]
  code: string
  detail: string
}

type RowOutcome = GoodRow | SkippedRow

/** An id as banks write it, without spaces and Excel's ="..." text escape. */
function cleanId(raw: string): string {
  return raw.trim().replace(/^="?/, '').replace(/"$/, '').replace(/\s+/g, '').slice(0, 64)
}

function readRow(record: CsvRecord, cols: ResolvedColumns, profile: CsvProfile, fallbackCurrency: string | undefined): RowOutcome | undefined {
  const { cells, line } = record
  const cell = (i: number | undefined): string => (i === undefined || i < 0 ? '' : (cells[i] ?? '').trim())
  const a = cols.amount
  const used = [cols.date, ...cols.description, cols.balance, cols.id, cols.currency, cols.account]
  if (a.kind === 'debit-credit') used.push(a.debit, a.credit)
  else used.push(a.column, ...(a.kind === 'indicator' ? [a.indicator] : []))
  if (used.every((i) => cell(i) === '')) return undefined
  const skip = (code: string, detail: string): SkippedRow => ({ kind: 'skipped', line, cells, code, detail: detail.slice(0, 80) })

  const rawDate = cell(cols.date)
  const date = parseDateWithFormat(rawDate, profile.dateFormat)
  if (date === undefined) return skip('date-invalid', rawDate)

  let currency = fallbackCurrency
  if (cols.currency !== undefined && cell(cols.currency) !== '') {
    currency = currencyCode(cell(cols.currency))
    if (currency === undefined) return skip('currency-invalid', cell(cols.currency))
  }
  if (currency === undefined) return skip('currency-missing', '')

  const read = (raw: string): { ok: true; minor: number } | { ok: false; reason: string } =>
    parseMinor(raw, currency, { decimalSeparator: profile.decimalSeparator })
  const warnings: ParseWarning[] = []
  let amountMinor: number
  if (a.kind === 'signed') {
    const raw = cell(a.column)
    const v = read(raw)
    if (!v.ok) return skip('amount-invalid', `${v.reason}: ${raw}`)
    amountMinor = a.expensesPositive && v.minor !== 0 ? -v.minor : v.minor
  } else if (a.kind === 'debit-credit') {
    const rawDebit = cell(a.debit)
    const rawCredit = cell(a.credit)
    if (rawDebit === '' && rawCredit === '') return skip('amount-missing', '')
    const debit = rawDebit === '' ? { ok: true as const, minor: 0 } : read(rawDebit)
    if (!debit.ok) return skip('amount-invalid', `${debit.reason}: ${rawDebit}`)
    const credit = rawCredit === '' ? { ok: true as const, minor: 0 } : read(rawCredit)
    if (!credit.ok) return skip('amount-invalid', `${credit.reason}: ${rawCredit}`)
    if (debit.minor !== 0 && credit.minor !== 0) warnings.push(warning('debit-and-credit', line))
    amountMinor = Math.abs(credit.minor) - Math.abs(debit.minor)
  } else {
    const raw = cell(a.column)
    const v = read(raw)
    if (!v.ok) return skip('amount-invalid', `${v.reason}: ${raw}`)
    const indicator = normaliseHeaderCell(cell(a.indicator))
    const magnitude = Math.abs(v.minor)
    if (a.debit.has(indicator)) amountMinor = magnitude === 0 ? 0 : -magnitude
    else if (a.credit.has(indicator)) amountMinor = magnitude
    else return skip('indicator-unknown', cell(a.indicator))
  }

  const description = cols.description.reduce((acc, i) => joinDescription(acc, cell(i)), '')
  if (description === '') warnings.push(warning('description-missing', line))
  if (cells.length < cols.width) warnings.push(warning('row-ragged', line, `${cells.length} cells`))

  const row: GoodRow = { kind: 'ok', line, cells, date, amountMinor, description, currency, warnings }
  if (cols.balance !== undefined && cell(cols.balance) !== '') {
    const b = read(cell(cols.balance))
    if (b.ok) row.balanceMinor = b.minor
    else warnings.push(warning('balance-invalid', line, cell(cols.balance)))
  }
  const id = cols.id === undefined ? '' : cleanId(cell(cols.id))
  if (id !== '') row.externalId = id
  const account = cols.account === undefined ? '' : cleanId(cell(cols.account))
  if (account !== '') row.account = account
  return row
}

/**
 * The account number from a preamble line: the first record whose first non-empty cell starts
 * with the label. The id is what follows a colon in that cell, else the next non-empty cell,
 * else the last word of the cell holding a digit.
 */
function accountFromPreamble(records: readonly CsvRecord[], label: string): string | undefined {
  const wanted = normaliseHeaderCell(label)
  for (const record of records) {
    const cells = record.cells.map((c) => c.trim()).filter((c) => c !== '')
    const first = cells[0]
    if (first === undefined || !normaliseHeaderCell(first).startsWith(wanted)) continue
    const colon = first.indexOf(':')
    const candidates = [
      colon === -1 ? '' : first.slice(colon + 1),
      cells[1] ?? '',
      /(\S*\d\S*)\s*$/.exec(normaliseHeaderCell(first) === wanted ? '' : first)?.[1] ?? '',
    ]
    for (const c of candidates) {
      const id = cleanId(c)
      if (/[0-9A-Za-z]/.test(id)) return id
    }
  }
  return undefined
}

/** Every data row after the header, read; rows with nothing in the profile's columns are left out. */
function rowOutcomes(layout: CsvLayout, profile: CsvProfile, fallbackCurrency: string | undefined, limit = Number.POSITIVE_INFINITY): RowOutcome[] {
  const out: RowOutcome[] = []
  for (let r = layout.headerIndex + 1; r < layout.records.length && out.length < limit; r++) {
    const outcome = readRow(layout.records[r] as CsvRecord, layout.columns, profile, fallbackCurrency)
    if (outcome !== undefined) out.push(outcome)
  }
  return out
}

// Balances

interface BalanceRow {
  line: number
  date: string
  amountMinor: number
  balanceMinor?: number
}

type RowOrder = 'oldest-first' | 'newest-first'

/**
 * Which way the file runs. The arithmetic decides first: oldest-first files satisfy
 * balance[i] = balance[i-1] + amount[i], newest-first ones balance[i-1] = balance[i] + amount[i-1].
 * Then the dates. Undefined when neither settles it; 'inconsistent' when the balances do not add up.
 */
function rowOrder(rows: readonly BalanceRow[]): RowOrder | 'inconsistent' | undefined {
  let pairs = 0
  let oldest = 0
  let newest = 0
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1] as BalanceRow
    const cur = rows[i] as BalanceRow
    if (prev.balanceMinor === undefined || cur.balanceMinor === undefined) continue
    pairs++
    if (cur.balanceMinor === prev.balanceMinor + cur.amountMinor) oldest++
    if (prev.balanceMinor === cur.balanceMinor + prev.amountMinor) newest++
  }
  if (pairs > 0 && oldest !== newest) {
    if (oldest > newest && oldest * 2 >= pairs) return 'oldest-first'
    if (newest > oldest && newest * 2 >= pairs) return 'newest-first'
    return 'inconsistent'
  }
  if (pairs > 0 && oldest * 2 < pairs) return 'inconsistent'
  const first = rows[0]?.date ?? ''
  const last = rows[rows.length - 1]?.date ?? ''
  if (first < last) return 'oldest-first'
  if (first > last) return 'newest-first'
  return undefined
}

/**
 * End-of-day balances from a running balance column: for each date, the balance on the row that
 * comes last in time on that day. Rows whose balance cannot be placed give no anchor.
 */
export function endOfDayBalances(rows: readonly BalanceRow[], warnings: ParseWarning[]): ParsedBalance[] {
  if (!rows.some((r) => r.balanceMinor !== undefined)) return []
  const order = rowOrder(rows)
  if (order === 'inconsistent') {
    warnings.push(warning('balance-inconsistent'))
    return []
  }
  const lastOfDay = new Map<string, BalanceRow>()
  for (const row of rows) {
    if (order === 'newest-first' && lastOfDay.has(row.date)) continue
    if (order === undefined && lastOfDay.has(row.date)) {
      // Every row is on this one day and nothing says which came last.
      warnings.push(warning('balance-order-unknown', row.line))
      return []
    }
    lastOfDay.set(row.date, row)
  }
  const balances: ParsedBalance[] = []
  for (const row of lastOfDay.values()) {
    if (row.balanceMinor !== undefined) balances.push({ date: row.date, amountMinor: row.balanceMinor })
  }
  return balances.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0))
}

// Entry points

export interface CsvParseOptions extends ParseOptions {
  /** Currency for rows the profile gives none for, usually the account's. */
  currency?: string
}

/** Rows after the last good one, or before the first in a file without a header, are not data. */
function edgeCode(outcome: SkippedRow, index: number, firstOk: number, lastOk: number, hasHeader: boolean): string {
  if (index > lastOk) return 'summary-line-skipped'
  if (!hasHeader && index < firstOk) return 'preamble-line-skipped'
  return outcome.code
}

/** Reads a CSV statement with a bank profile. Never throws. */
export function parseCsv(bytes: Uint8Array, profile: CsvProfile, options: CsvParseOptions = {}): ParseResult {
  return guarded(bytes, options, () => {
    const laid = layoutCsv(bytes, profile)
    if (!laid.ok) return laid
    const { layout } = laid
    const fallbackCurrency = profile.currency ?? options.currency
    if (fallbackCurrency === undefined && profile.columns.currency === undefined) return failure('currency-required')

    const outcomes = rowOutcomes(layout, profile, fallbackCurrency)
    const firstOk = outcomes.findIndex((o) => o.kind === 'ok')
    const lastOk = outcomes.findLastIndex((o) => o.kind === 'ok')
    const skipped = outcomes.filter((o): o is SkippedRow => o.kind === 'skipped')
    if (firstOk === -1 && skipped.length > 0) {
      const first = skipped[0] as SkippedRow
      return failure('csv-no-valid-rows', `line ${first.line}: ${first.code}`)
    }

    const fileWarnings = [...layout.warnings]
    outcomes.forEach((o, index) => {
      if (o.kind !== 'skipped') return
      const code = edgeCode(o, index, firstOk, lastOk, profile.hasHeader)
      fileWarnings.push(warning(code, o.line, code === o.code ? o.detail : `${o.code}: ${o.detail}`))
    })
    // The preamble ends at the header, or in a file without one at the first data row.
    const firstLine = outcomes[firstOk]?.line ?? Number.POSITIVE_INFINITY
    const preamble = profile.hasHeader ? layout.records.slice(0, layout.headerIndex) : layout.records.filter((r) => r.line < firstLine)
    const preambleAccount = profile.accountLabel === undefined ? undefined : accountFromPreamble(preamble, profile.accountLabel)

    const groups = new Map<string, { account?: string; currency: string; rows: GoodRow[] }>()
    for (const o of outcomes) {
      if (o.kind !== 'ok') continue
      const account = o.account ?? preambleAccount
      const key = `${account ?? ''}\u0000${o.currency}`
      let group = groups.get(key)
      if (group === undefined) {
        group = account === undefined ? { currency: o.currency, rows: [] } : { account, currency: o.currency, rows: [] }
        groups.set(key, group)
      }
      group.rows.push(o)
    }
    if (groups.size === 0) {
      const empty: { account?: string; currency: string; rows: GoodRow[] } = { currency: fallbackCurrency ?? '', rows: [] }
      if (preambleAccount !== undefined) empty.account = preambleAccount
      groups.set('', empty)
    }

    const statements: ParsedStatement[] = [...groups.values()].map((group) => {
      const warnings: ParseWarning[] = []
      const checkId = duplicateIdChecker(warnings)
      const transactions: ParsedTransaction[] = group.rows.map((row) => {
        warnings.push(...row.warnings)
        checkId(row.externalId, row.line)
        const t: ParsedTransaction = { date: row.date, amountMinor: row.amountMinor, description: row.description, line: row.line }
        if (row.externalId !== undefined) t.externalId = row.externalId
        return t
      })
      const balances = endOfDayBalances(group.rows, warnings)
      const account: ParsedStatement['account'] = {}
      if (group.account !== undefined) account.externalId = group.account
      if (group.currency !== '') account.currency = group.currency
      if (profile.accountType !== undefined) account.type = profile.accountType
      return { format: 'csv', account, transactions, balances, warnings }
    })
    const first = statements[0] as ParsedStatement
    first.warnings = [...fileWarnings, ...first.warnings].sort((x, y) => (x.line ?? 0) - (y.line ?? 0))
    for (const s of statements) {
      if (s.warnings.length > MAX_CSV_WARNINGS) {
        const more = s.warnings.length - MAX_CSV_WARNINGS
        s.warnings = [...s.warnings.slice(0, MAX_CSV_WARNINGS), warning('warnings-truncated', undefined, `${more} more`)]
      }
    }
    return { ok: true, statements }
  })
}

export interface CsvPreviewOptions extends CsvParseOptions {
  /** Data rows to include. Default 10, at most 100. */
  rows?: number
}

export type CsvPreviewResult = { ok: true; preview: CsvPreview } | { ok: false; error: ParseError }

/**
 * The header and first data rows of a file as a profile reads them, for the confirmation
 * screen. Without any currency, amounts are shown with two decimals. Never throws.
 */
export function previewCsv(bytes: Uint8Array, profile: CsvProfile, options: CsvPreviewOptions = {}): CsvPreviewResult {
  // The same size, emptiness and currency checks as the parsers.
  const checked = guarded(bytes, options, () => ({ ok: true, statements: [] }))
  if (!checked.ok) return checked
  try {
    const laid = layoutCsv(bytes, profile)
    if (!laid.ok) return laid
    const { layout } = laid
    const currency = profile.currency ?? options.currency ?? null
    const limit = Math.max(1, Math.min(Math.trunc(options.rows ?? 10), 100))
    const header = layout.records[layout.headerIndex]
    // The whole file, for the counts and totals the confirmation shows; the rows are the first few.
    const outcomes = rowOutcomes(layout, profile, currency ?? 'XXX')
    let readableRows = 0
    let inSum = 0n
    let outSum = 0n
    for (const o of outcomes) {
      if (o.kind !== 'ok') continue
      readableRows++
      if (o.amountMinor > 0) inSum += BigInt(o.amountMinor)
      else outSum += BigInt(o.amountMinor)
    }
    // Only a file built to overflow gets here; the preview then shows the largest exact figure.
    const max = BigInt(Number.MAX_SAFE_INTEGER)
    const inMinor = Number(inSum > max ? max : inSum)
    const outMinor = Number(outSum < -max ? -max : outSum)
    const rows = outcomes.slice(0, limit).map((o): CsvPreviewRow => {
      const row: CsvPreviewRow = { line: o.line, cells: o.cells.slice(0, 64).map((c) => c.trim().slice(0, 200)) }
      if (o.kind === 'skipped') {
        row.problem = o.code
        return row
      }
      row.date = o.date
      row.amountMinor = o.amountMinor
      row.description = o.description
      if (o.balanceMinor !== undefined) row.balanceMinor = o.balanceMinor
      return row
    })
    return {
      ok: true,
      preview: {
        header: header === undefined ? null : header.cells.slice(0, 64).map((c) => c.trim()),
        headerLine: header?.line ?? null,
        headerSignature: header === undefined ? null : headerSignature(header.cells),
        rows,
        currency,
        readableRows,
        skippedRows: outcomes.length - readableRows,
        inMinor,
        outMinor,
      },
    }
  } catch (e) {
    return failure('parser-crashed', e instanceof Error ? e.message.slice(0, 200) : undefined)
  }
}
