// Money is integer minor units with an ISO 4217 code. Nothing here uses floating-point
// arithmetic on amounts: parsing works on the digit string, formatting on the integer's digits.
import { z } from 'zod'

/** ISO 4217 code, e.g. "EUR". */
export const CurrencySchema = z.string().regex(/^[A-Z]{3}$/)
export type Currency = z.infer<typeof CurrencySchema>

/** An amount in minor units (cents for EUR). Negative is money out. */
export const MinorSchema = z.number().int().refine(Number.isSafeInteger, 'Amount out of range')

// Currencies whose minor unit is not 1/100. Everything absent here has two decimals.
const EXPONENTS: Readonly<Record<string, number>> = {
  BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0, KMF: 0, KRW: 0, PYG: 0, RWF: 0,
  UGX: 0, UYI: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
  BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,
  CLF: 4, UYW: 4,
}

/** Decimal places of a currency's minor unit: 2 for EUR, 0 for JPY, 3 for KWD. */
export function currencyExponent(currency: string): number {
  return EXPONENTS[currency.toUpperCase()] ?? 2
}

export type DecimalSeparator = ',' | '.'

export interface ParseMinorOptions {
  /** When the file's convention is known (a bank profile), say so; otherwise it is inferred. */
  decimalSeparator?: DecimalSeparator
}

export type ParseMinorFailure =
  /** Nothing but whitespace. */
  | 'empty'
  /** Not a number, or digit grouping that does not hold together. */
  | 'invalid'
  /** "1,234" in a three-decimal currency: thousands or decimals cannot be told apart. */
  | 'ambiguous'
  /** More decimals than the currency has, and they are not zeros. */
  | 'too-precise'
  /** Beyond what an integer can hold exactly. */
  | 'too-large'

export type ParseMinorResult = { ok: true; minor: number } | { ok: false; reason: ParseMinorFailure }

const MINUS = /^[-−]/
const SIGN = /^[-+−]/
const TRAILING_SIGN = /[-+−]$/
const SYMBOL = '[€$£¥]|[A-Za-z]{3}'
const LEADING_CURRENCY = new RegExp(`^(?:${SYMBOL})`)
const TRAILING_CURRENCY = new RegExp(`(?:${SYMBOL})$`)
// Separators that can only ever group thousands: spaces of every kind and apostrophes.
const GROUP_ONLY = new Set([' ', ' ', ' ', ' ', "'", '’'])
const BODY = /^[0-9]+(?:[.,'\u2019 \u00a0\u202f\u2009][0-9]+)*$/

const fail = (reason: ParseMinorFailure): ParseMinorResult => ({ ok: false, reason })

/**
 * Reads an amount as a bank writes it and returns minor units: "1 234,56" EUR is 123456,
 * "-0,05" is -5, "(12.50)" is -1250, "1,234" JPY is 1234. Accepts a sign before or after,
 * accounting parentheses, and a currency symbol or code before or after. Never throws.
 */
export function parseMinor(input: string, currency: string, options: ParseMinorOptions = {}): ParseMinorResult {
  const exponent = currencyExponent(currency)
  let s = input.trim()
  if (s === '') return fail('empty')

  let negative = false
  let signs = 0
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true
    signs++
    s = s.slice(1, -1).trim()
  }

  const stripCurrency = (re: RegExp): boolean => {
    const m = re.exec(s)
    if (!m) return true
    const token = m[0]
    if (/^[A-Za-z]{3}$/.test(token) && token.toUpperCase() !== currency.toUpperCase()) return false
    s = (m.index === 0 ? s.slice(token.length) : s.slice(0, m.index)).trim()
    return true
  }
  const takeSign = (re: RegExp, atEnd: boolean): void => {
    const m = re.exec(s)
    if (!m) return
    if (MINUS.test(m[0])) negative = true
    signs++
    s = (atEnd ? s.slice(0, -1) : s.slice(1)).trim()
  }

  if (!stripCurrency(TRAILING_CURRENCY)) return fail('invalid')
  takeSign(TRAILING_SIGN, true)
  takeSign(SIGN, false)
  if (!stripCurrency(LEADING_CURRENCY)) return fail('invalid')
  if (signs === 0) takeSign(SIGN, false)
  if (signs > 1 || !BODY.test(s)) return fail('invalid')

  const runs = s.split(/[^0-9]/)
  const seps = s.replace(/[0-9]/g, '').split('')

  const decimalAt = findDecimal(seps, runs, exponent, options.decimalSeparator)
  if (typeof decimalAt === 'string') return fail(decimalAt)

  const intRuns = decimalAt === -1 ? runs : runs.slice(0, decimalAt + 1)
  const groupSeps = decimalAt === -1 ? seps : seps.slice(0, decimalAt)
  if (groupSeps.length > 0) {
    if (new Set(groupSeps).size > 1) return fail('invalid')
    if (decimalAt !== -1 && groupSeps[0] === seps[decimalAt]) return fail('invalid')
    const [first, ...rest] = intRuns as [string, ...string[]]
    if (first.length > 3 || first.startsWith('0') || rest.some((r) => r.length !== 3)) {
      return fail('invalid')
    }
  }

  let fraction = decimalAt === -1 ? '' : (runs[decimalAt + 1] ?? '')
  if (fraction.length > exponent) {
    if (/[^0]/.test(fraction.slice(exponent))) return fail('too-precise')
    fraction = fraction.slice(0, exponent)
  }
  const digits = intRuns.join('') + fraction.padEnd(exponent, '0')
  const value = BigInt(digits)
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) return fail('too-large')
  const minor = Number(value)
  return { ok: true, minor: negative && minor !== 0 ? -minor : minor }
}

/**
 * Index in `seps` of the decimal separator, -1 for a whole number, or why it cannot be told.
 * Inference: with both "," and "." the last one is decimal; a single one that occurs several
 * times groups thousands; a single one followed by exactly three digits groups thousands
 * unless the currency itself has three decimals, which is ambiguous.
 */
function findDecimal(
  seps: string[],
  runs: string[],
  exponent: number,
  declared: DecimalSeparator | undefined,
): number | ParseMinorFailure {
  if (seps.length === 0) return -1
  const last = seps.length - 1
  const lastSep = seps[last] as string
  if (declared) {
    const count = seps.filter((c) => c === declared).length
    if (count === 0) return -1
    return count === 1 && lastSep === declared ? last : 'invalid'
  }
  if (GROUP_ONLY.has(lastSep)) return -1

  const marks = seps.filter((c) => c === ',' || c === '.')
  const kinds = new Set(marks)
  if (kinds.size === 2) {
    return marks.filter((c) => c === lastSep).length === 1 ? last : 'invalid'
  }
  if (marks.length > 1) return -1
  const fractionDigits = (runs[last + 1] as string).length
  if (fractionDigits !== 3) return last
  // Another grouping character already in use leaves this one as the decimal mark.
  if (seps.some((c) => GROUP_ONLY.has(c))) return last
  return exponent === 3 ? 'ambiguous' : -1
}

export interface FormatMinorOptions {
  decimalSeparator?: string
  /** Inserted every three digits of the whole part. None by default. */
  groupSeparator?: string
}

/**
 * Writes minor units as a plain decimal string: formatMinor(-123456, 'EUR') is "-1234.56".
 * For locale-aware display the interface uses Intl; this is for files, logs and tests.
 */
export function formatMinor(minor: number, currency: string, options: FormatMinorOptions = {}): string {
  if (!Number.isSafeInteger(minor)) throw new RangeError(`Not an integer amount: ${minor}`)
  const exponent = currencyExponent(currency)
  const { decimalSeparator = '.', groupSeparator = '' } = options
  const digits = String(Math.abs(minor)).padStart(exponent + 1, '0')
  const whole = exponent === 0 ? digits : digits.slice(0, -exponent)
  const fraction = exponent === 0 ? '' : digits.slice(-exponent)
  const grouped = groupSeparator ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, groupSeparator) : whole
  return `${minor < 0 ? '-' : ''}${grouped}${fraction ? decimalSeparator + fraction : ''}`
}
