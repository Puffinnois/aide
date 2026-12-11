// Dates are calendar dates written YYYY-MM-DD, with no time zone. Arithmetic is done on day
// numbers rather than Date objects, so a daylight-saving change or the host's zone cannot shift
// a date. Nothing here reads the clock: callers pass `today`.
import { z } from 'zod'

export interface CalendarDate {
  year: number
  month: number // 1-12
  day: number
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31
}

/** Reads a YYYY-MM-DD string, or returns undefined if it is not a real date ("2026-02-30"). */
export function parseIsoDate(s: string): CalendarDate | undefined {
  const m = ISO_DATE.exec(s)
  if (!m) return undefined
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return undefined
  return { year, month, day }
}

export function isIsoDate(s: string): boolean {
  return parseIsoDate(s) !== undefined
}

/** Writes a date as YYYY-MM-DD. Throws RangeError for a date that does not exist. */
export function toIsoDate(year: number, month: number, day: number): string {
  if (
    !Number.isInteger(year) || year < 0 || year > 9999 ||
    !Number.isInteger(month) || month < 1 || month > 12 ||
    !Number.isInteger(day) || day < 1 || day > daysInMonth(year, month)
  ) {
    throw new RangeError(`Not a date: ${year}-${month}-${day}`)
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function mustParse(s: string): CalendarDate {
  const d = parseIsoDate(s)
  if (!d) throw new RangeError(`Not a YYYY-MM-DD date: ${s}`)
  return d
}

// Days since 1970-01-01, after Howard Hinnant's days_from_civil: exact integer arithmetic.
function toDayNumber({ year, month, day }: CalendarDate): number {
  const y = month <= 2 ? year - 1 : year
  const era = Math.floor(y / 400)
  const yoe = y - era * 400
  const doy = Math.floor((153 * ((month + 9) % 12) + 2) / 5) + day - 1
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy
  return era * 146097 + doe - 719468
}

function fromDayNumber(n: number): string {
  const z = n + 719468
  const era = Math.floor(z / 146097)
  const doe = z - era * 146097
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365)
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100))
  const mp = Math.floor((5 * doy + 2) / 153)
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1
  const month = mp < 10 ? mp + 3 : mp - 9
  return toIsoDate(yoe + era * 400 + (month <= 2 ? 1 : 0), month, day)
}

/** `date` plus `days` (negative goes back). Throws RangeError on a malformed date. */
export function addDays(date: string, days: number): string {
  if (!Number.isInteger(days)) throw new RangeError(`Not a whole number of days: ${days}`)
  return fromDayNumber(toDayNumber(mustParse(date)) + days)
}

/**
 * `date` plus `months`, clamped to the last day of a shorter month: 2026-01-31 plus one month
 * is 2026-02-28. Always computed from the original date, so a 31st stays a 31st where it can.
 */
export function addMonths(date: string, months: number): string {
  if (!Number.isInteger(months)) throw new RangeError(`Not a whole number of months: ${months}`)
  const { year, month, day } = mustParse(date)
  const index = year * 12 + (month - 1) + months
  const y = Math.floor(index / 12)
  const m = index - y * 12 + 1
  return toIsoDate(y, m, Math.min(day, daysInMonth(y, m)))
}

/** Whole days from `b` to `a`: diffDays('2026-03-01', '2026-02-28') is 1. */
export function diffDays(a: string, b: string): number {
  return toDayNumber(mustParse(a)) - toDayNumber(mustParse(b))
}

/** 0 for Sunday through 6 for Saturday, as Date.getDay. */
export function dayOfWeek(date: string): number {
  return (((toDayNumber(mustParse(date)) + 4) % 7) + 7) % 7
}

/** The calendar date of an instant in the host's time zone. The caller supplies the instant. */
export function localIsoDate(instant: Date): string {
  return toIsoDate(instant.getFullYear(), instant.getMonth() + 1, instant.getDate())
}

export const IsoDateSchema = z.string().refine(isIsoDate, 'Expected a YYYY-MM-DD date')

/** A UTC instant, e.g. "2026-12-10T08:30:00.000Z". */
export const TimestampSchema = z.iso.datetime()
