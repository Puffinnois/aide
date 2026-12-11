// Quicken Interchange Format: `!Type:Bank` and `!Type:CCard` sections only. QIF carries no
// account id, no transaction id and no currency, and its dates are ambiguous between month-first
// (Quicken US) and day-first (Quicken in most other countries), so the order is settled per file.
import { currencyExponent, daysInMonth, parseMinor, toIsoDate, type DecimalSeparator } from '@aide/shared'
import type { ParsedBalance, ParsedStatement, ParsedTransaction, ParseResult, ParseWarning } from '../types.js'
import { dayBefore, failure, guarded, joinDescription, warning, type DateOrder, type ParseOptions } from './common.js'
import { decodeText } from './encoding.js'

interface QifRecord {
  line: number
  fields: Map<string, string>
}

interface QifSection {
  kind: 'Bank' | 'CCard'
  accountName?: string
  line: number
  records: QifRecord[]
}

type RawDate =
  | { iso: string }
  | { a: number; b: number; year: number }

/**
 * Reads a `D` field without deciding the order of its first two numbers. Accepts `MM/DD/YY`,
 * `DD/MM/YYYY`, `DD.MM.YYYY`, `M/D'YY` (Quicken's form for 2000 onwards), space padding
 * (` 1/ 5'26`) and `YYYY-MM-DD`. A two-digit year after `'` is 20YY; after `/`, 00-69 is 20YY
 * and 70-99 is 19YY, the POSIX pivot, since nothing here may read the clock.
 */
export function readQifDate(raw: string): RawDate | undefined {
  const s = raw.replace(/\s+/g, '')
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s)
  if (iso) {
    const [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])]
    return validDate(y, m, d) ? { iso: toIsoDate(y, m, d) } : undefined
  }
  const m = /^(\d{1,2})[-/.](\d{1,2})([-/.'])(\d{2}|\d{4})$/.exec(s)
  if (!m) return undefined
  const yy = m[4] as string
  let year = Number(yy)
  if (yy.length === 2) year += m[3] === "'" || year < 70 ? 2000 : 1900
  return { a: Number(m[1]), b: Number(m[2]), year }
}

function validDate(year: number, month: number, day: number): boolean {
  return year >= 1 && year <= 9999 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
}

function resolveDate(d: RawDate, order: DateOrder): string | undefined {
  if ('iso' in d) return d.iso
  const [month, day] = order === 'month-first' ? [d.a, d.b] : [d.b, d.a]
  return validDate(d.year, month, day) ? toIsoDate(d.year, month, day) : undefined
}

type OrderDecision = { order: DateOrder } | { error: 'date-order-ambiguous' | 'date-order-conflict' }

/**
 * Settles the date order for a whole file: a date that is valid one way only decides it.
 * Dates fitting both ways with different numbers ("03/04/26") are ambiguous; if every date is
 * like that, the caller must say. Dates that read the same either way ("05/05/26") decide nothing.
 */
export function decideDateOrder(dates: RawDate[], forced?: DateOrder): OrderDecision {
  if (forced !== undefined) return { order: forced }
  let dayFirst = 0
  let monthFirst = 0
  let ambiguous = 0
  for (const d of dates) {
    if ('iso' in d) continue
    const df = validDate(d.year, d.b, d.a)
    const mf = validDate(d.year, d.a, d.b)
    if (df && !mf) dayFirst++
    else if (mf && !df) monthFirst++
    else if (df && mf && d.a !== d.b) ambiguous++
  }
  if (dayFirst > 0 && monthFirst > 0) return { error: 'date-order-conflict' }
  if (dayFirst > 0) return { order: 'day-first' }
  if (monthFirst > 0) return { order: 'month-first' }
  if (ambiguous > 0) return { error: 'date-order-ambiguous' }
  return { order: 'month-first' }
}

/**
 * The decimal mark a file uses, from the amounts whose last mark can only be decimal: one
 * followed by fewer digits than a thousands group, or the later of two different marks.
 * Undefined when no amount settles it or amounts disagree; each is then read on its own.
 */
function decideDecimal(amounts: string[], currency: string): DecimalSeparator | undefined {
  if (currencyExponent(currency) === 0) return undefined
  const votes = new Set<DecimalSeparator>()
  for (const raw of amounts) {
    const marks = raw.replace(/[^.,]/g, '')
    const last = marks[marks.length - 1]
    if (last !== '.' && last !== ',') continue
    const digits = /[.,](\d*)\s*$/.exec(raw)?.[1] ?? ''
    if (new Set(marks).size === 2 || (digits.length > 0 && digits.length !== 3)) votes.add(last)
  }
  return votes.size === 1 ? [...votes][0] : undefined
}

function splitSections(lines: string[], warnings: ParseWarning[]): QifSection[] {
  const sections: QifSection[] = []
  let current: QifSection | undefined
  let mode: 'statement' | 'account' | 'skip' | 'none' = 'none'
  let autoSwitch = false
  let pendingName: string | undefined
  let accountChanged = false
  let fields = new Map<string, string>()
  let recordLine = 0

  const endRecord = (): void => {
    if (fields.size > 0) {
      if (mode === 'statement' && current !== undefined) current.records.push({ line: recordLine, fields })
      else if (mode === 'account' && !autoSwitch) {
        const name = fields.get('N')
        if (name !== undefined) {
          pendingName = name
          accountChanged = true
        }
      }
    }
    fields = new Map()
  }

  lines.forEach((rawLine, index) => {
    const line = index + 1
    const text = rawLine.replace(/^\uFEFF/, '').trimEnd()
    if (text.trim() === '') return
    if (text.startsWith('!')) {
      endRecord()
      const header = text.slice(1).trim()
      const lower = header.toLowerCase().replace(/\s+/g, ' ')
      if (lower === 'type:bank' || lower === 'type:ccard') {
        const kind = lower === 'type:bank' ? 'Bank' : 'CCard'
        if (current === undefined || accountChanged || current.kind !== kind) {
          current = { kind, line, records: [] }
          if (pendingName !== undefined) current.accountName = pendingName
          sections.push(current)
          accountChanged = false
        }
        mode = 'statement'
      } else if (lower === 'account') {
        mode = 'account'
        if (autoSwitch) warnings.push(warning('section-skipped', line, 'account list'))
      } else if (lower === 'option:autoswitch') {
        autoSwitch = true
        mode = 'skip'
      } else if (lower === 'clear:autoswitch') {
        autoSwitch = false
        mode = 'skip'
      } else {
        mode = 'skip'
        warnings.push(warning('section-skipped', line, header.slice(0, 40)))
      }
      return
    }
    if (text.startsWith('^')) {
      endRecord()
      return
    }
    if (mode === 'none') {
      warnings.push(warning('line-skipped', line))
      return
    }
    if (fields.size === 0) recordLine = line
    const code = text[0] as string
    // Split lines (S, E, $) and addresses (A) are not needed: the T amount is the total.
    if ('SE$A'.includes(code)) return
    // A repeated field keeps its first value.
    if (!fields.has(code)) fields.set(code, text.slice(1).trim())
  })
  if (fields.size > 0 && (fields.has('D') || fields.has('T'))) {
    warnings.push(warning('record-unterminated', recordLine))
  }
  endRecord()
  return sections
}

/** Reads a QIF file. `options.currency` is required: QIF does not say. Never throws. */
export function parseQif(bytes: Uint8Array, options: ParseOptions = {}): ParseResult {
  return guarded(bytes, options, () => {
    const decoded = decodeText(bytes)
    const fileWarnings: ParseWarning[] = [...decoded.warnings]
    const sections = splitSections(decoded.text.split(/\r\n|\r|\n/), fileWarnings)
    if (sections.length === 0) return failure('qif-no-statement')
    const currency = options.currency
    if (currency === undefined) return failure('currency-required')

    const allRecords = sections.flatMap((s) => s.records)
    const rawDates = allRecords.flatMap((r) => {
      const d = readQifDate(r.fields.get('D') ?? '')
      return d === undefined ? [] : [d]
    })
    const decision = decideDateOrder(rawDates, options.dateOrder)
    if ('error' in decision) return failure(decision.error)
    const decimalSeparator = decideDecimal(
      allRecords.map((r) => r.fields.get('T') ?? r.fields.get('U') ?? ''),
      currency,
    )

    const statements: ParsedStatement[] = sections.map((section) => {
      const warnings: ParseWarning[] = []
      const transactions: ParsedTransaction[] = []
      const balances: ParsedBalance[] = []
      for (const record of section.records) {
        const { fields, line } = record
        const rawDate = fields.get('D')
        const parsedDate = rawDate === undefined ? undefined : readQifDate(rawDate)
        const date = parsedDate === undefined ? undefined : resolveDate(parsedDate, decision.order)
        if (date === undefined) {
          warnings.push(warning('date-invalid', line, rawDate ?? ''))
          continue
        }
        const rawAmount = fields.get('T') ?? fields.get('U') ?? ''
        const amount = parseMinor(rawAmount, currency, decimalSeparator ? { decimalSeparator } : {})
        if (!amount.ok) {
          warnings.push(warning('amount-invalid', line, `${amount.reason}: ${rawAmount}`))
          continue
        }
        const payee = fields.get('P')
        // Quicken's first record is the account's opening balance, a transfer from the account
        // to itself. It is the balance before that day, not money coming in.
        if (payee !== undefined && /^opening balance$/i.test(payee) && /^\[.*\]$/.test(fields.get('L') ?? '')) {
          const before = dayBefore(date)
          if (before !== undefined) balances.push({ date: before, amountMinor: amount.minor })
          continue
        }
        let description = joinDescription(payee, fields.get('M'))
        if (description === '') {
          description = fields.get('N') ?? ''
          warnings.push(warning('description-missing', line))
        }
        transactions.push({ date, amountMinor: amount.minor, description, line })
      }
      const account: ParsedStatement['account'] = { currency }
      if (section.accountName !== undefined) account.name = section.accountName
      if (section.kind === 'CCard') account.type = 'credit-card'
      return { format: 'qif', account, transactions, balances, warnings }
    })
    ;(statements[0] as ParsedStatement).warnings.unshift(...fileWarnings)
    return { ok: true, statements }
  })
}
