// Pieces every statement parser shares: options, the size limit, the never-throw guard, and
// the amount and description rules for the machine-written formats.
import { addDays, currencyExponent, CurrencySchema, parseMinor, type ParseMinorResult } from '@aide/shared'
import type { ParseError, ParseResult, ParseWarning } from '../types.js'

/**
 * Larger than any personal statement: a year of daily card payments in CAMT is about 2 MiB.
 * Checked before any decoding, so an oversized file costs nothing.
 */
export const MAX_STATEMENT_BYTES = 16 * 1024 * 1024

export type DateOrder = 'day-first' | 'month-first'

export interface ParseOptions {
  /** Overrides MAX_STATEMENT_BYTES. */
  maxBytes?: number
  /**
   * ISO 4217 code for a file that names none: always needed for QIF, and used for an OFX
   * statement without CURDEF or a CAMT statement without any currency attribute.
   */
  currency?: string
  /** QIF only: how to read `D` dates when the file alone cannot tell. */
  dateOrder?: DateOrder
}

export type StatementParser = (bytes: Uint8Array, options?: ParseOptions) => ParseResult

export function failure(code: string, detail?: string): { ok: false; error: ParseError } {
  return { ok: false, error: detail === undefined ? { code } : { code, detail } }
}

export function warning(code: string, line?: number, detail?: string): ParseWarning {
  const w: ParseWarning = { code }
  if (line !== undefined && Number.isInteger(line) && line > 0) w.line = line
  if (detail !== undefined) w.detail = detail.slice(0, 200)
  return w
}

/** The size check, an optional currency check, and a last-resort catch around a parser body. */
export function guarded(
  bytes: Uint8Array,
  options: ParseOptions,
  body: () => ParseResult,
): ParseResult {
  try {
    const max = options.maxBytes ?? MAX_STATEMENT_BYTES
    if (bytes.length > max) return failure('file-too-large', `${bytes.length} bytes, limit ${max}`)
    if (bytes.length === 0) return failure('file-empty')
    if (options.currency !== undefined && !CurrencySchema.safeParse(options.currency).success) {
      return failure('currency-invalid', options.currency.slice(0, 20))
    }
    return body()
  } catch (e) {
    // Parsers are written not to throw; this only keeps a bug from crashing an import. Tests
    // assert this code never appears.
    return failure('parser-crashed', e instanceof Error ? e.message.slice(0, 200) : undefined)
  }
}

/** A valid ISO 4217-shaped code, upper-cased, or undefined. */
export function currencyCode(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  const code = raw.trim().toUpperCase()
  return CurrencySchema.safeParse(code).success ? code : undefined
}

/**
 * An amount from a machine-written format (OFX, CAMT): optional sign, digits, and at most
 * one decimal mark, which may be a comma (French OFX files) and never groups thousands.
 */
export function readDecimal(raw: string, currency: string): ParseMinorResult {
  let s = raw.trim()
  if (!/^[-+]?(?:[0-9]+(?:[.,][0-9]*)?|[.,][0-9]+)$/.test(s)) return { ok: false, reason: s === '' ? 'empty' : 'invalid' }
  s = s.replace(/^([-+]?)([.,])/, '$10$2').replace(/[.,]$/, '')
  return parseMinor(s, currency, { decimalSeparator: s.includes(',') ? ',' : '.' })
}

/**
 * Converts minor units of one currency into another at a decimal rate written as text
 * ("1.3456"), with integer arithmetic, rounding half away from zero.
 */
export function convertMinor(amountMinor: number, from: string, rate: string, to: string): number | undefined {
  const m = /^\s*([0-9]+)(?:[.,]([0-9]+))?\s*$/.exec(rate)
  if (!m || !Number.isSafeInteger(amountMinor)) return undefined
  const fraction = m[2] ?? ''
  const rateDigits = BigInt((m[1] as string) + fraction)
  if (rateDigits === 0n) return undefined
  const shift = currencyExponent(to) - currencyExponent(from) - fraction.length
  let num = BigInt(Math.abs(amountMinor)) * rateDigits
  let den = 1n
  if (shift >= 0) num *= 10n ** BigInt(shift)
  else den = 10n ** BigInt(-shift)
  const rounded = (num * 2n + den) / (den * 2n)
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) return undefined
  const value = Number(rounded)
  return amountMinor < 0 && value !== 0 ? -value : value
}

function clean(s: string | undefined): string {
  return s === undefined ? '' : s.replace(/\s+/g, ' ').trim()
}

/**
 * Combines a payee-like field and a memo-like field into one raw description. Banks often put
 * a truncated payee in the first and the full text in the second, or repeat one in the
 * other, so a field contained in the other is not written twice. Otherwise: "payee memo".
 */
export function joinDescription(primary: string | undefined, secondary: string | undefined): string {
  const p = clean(primary)
  const s = clean(secondary)
  if (p === '') return s
  if (s === '') return p
  const P = p.toUpperCase()
  const S = s.toUpperCase()
  if (S.startsWith(P)) return s
  if (P.includes(S)) return p
  return `${p} ${s}`
}

/** Notes every external id seen more than once in one statement. */
export function duplicateIdChecker(warnings: ParseWarning[]): (id: string | undefined, line: number) => void {
  const seen = new Set<string>()
  return (id, line) => {
    if (id === undefined) return
    if (seen.has(id)) warnings.push(warning('duplicate-external-id', line, id))
    seen.add(id)
  }
}

/** The day before a balance's date, or undefined at the edge of the calendar (year 0000). */
export function dayBefore(date: string): string | undefined {
  return date.startsWith('0000-01-01') ? undefined : addDays(date, -1)
}
