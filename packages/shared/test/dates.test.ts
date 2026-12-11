import { describe, expect, it } from 'vitest'
import {
  addDays,
  addMonths,
  dayOfWeek,
  daysInMonth,
  diffDays,
  IsoDateSchema,
  isIsoDate,
  isLeapYear,
  localIsoDate,
  parseIsoDate,
  TimestampSchema,
  toIsoDate,
} from '../src/dates.js'

describe('parseIsoDate', () => {
  it('reads real dates', () => {
    expect(parseIsoDate('2026-12-10')).toEqual({ year: 2026, month: 12, day: 10 })
    expect(parseIsoDate('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 })
  })

  it.each(['2026-02-29', '1900-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-01-00', '2026-1-5', '26-01-05', '2026-01-05T00:00', '', 'garbage'])(
    'rejects %j',
    (s) => {
      expect(parseIsoDate(s)).toBeUndefined()
      expect(isIsoDate(s)).toBe(false)
      expect(IsoDateSchema.safeParse(s).success).toBe(false)
    },
  )
})

describe('leap years and month lengths', () => {
  it('follows the Gregorian rules', () => {
    expect(isLeapYear(2024)).toBe(true)
    expect(isLeapYear(2026)).toBe(false)
    expect(isLeapYear(1900)).toBe(false)
    expect(isLeapYear(2000)).toBe(true)
    expect(daysInMonth(2024, 2)).toBe(29)
    expect(daysInMonth(2026, 2)).toBe(28)
    expect(daysInMonth(2026, 4)).toBe(30)
    expect(daysInMonth(2026, 12)).toBe(31)
  })
})

describe('toIsoDate', () => {
  it('pads and refuses dates that do not exist', () => {
    expect(toIsoDate(2026, 3, 5)).toBe('2026-03-05')
    expect(() => toIsoDate(2026, 2, 29)).toThrow(RangeError)
    expect(() => toIsoDate(2026, 13, 1)).toThrow(RangeError)
  })
})

describe('addDays', () => {
  it('crosses month, year and leap-day boundaries', () => {
    expect(addDays('2026-12-10', 1)).toBe('2026-12-11')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31')
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29')
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01')
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29')
    expect(addDays('2026-01-01', 365)).toBe('2027-01-01')
    expect(addDays('2024-01-01', 366)).toBe('2025-01-01')
    expect(addDays('2026-12-10', 0)).toBe('2026-12-10')
  })

  it('refuses malformed input', () => {
    expect(() => addDays('2026-02-30', 1)).toThrow(RangeError)
    expect(() => addDays('2026-02-01', 1.5)).toThrow(RangeError)
  })
})

describe('addMonths', () => {
  it('clamps to the end of shorter months', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29')
    expect(addMonths('2026-03-31', 1)).toBe('2026-04-30')
    expect(addMonths('2026-01-31', 2)).toBe('2026-03-31')
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28')
    expect(addMonths('2024-02-29', 12)).toBe('2025-02-28')
    expect(addMonths('2024-02-29', 48)).toBe('2028-02-29')
  })

  it('crosses years both ways', () => {
    expect(addMonths('2026-11-15', 3)).toBe('2027-02-15')
    expect(addMonths('2026-02-15', -3)).toBe('2025-11-15')
    expect(addMonths('2026-12-10', -12)).toBe('2025-12-10')
    expect(addMonths('2026-12-10', 0)).toBe('2026-12-10')
  })
})

describe('diffDays', () => {
  it('counts whole days from b to a', () => {
    expect(diffDays('2026-03-01', '2026-02-28')).toBe(1)
    expect(diffDays('2024-03-01', '2024-02-28')).toBe(2)
    expect(diffDays('2026-02-28', '2026-03-01')).toBe(-1)
    expect(diffDays('2027-01-01', '2026-01-01')).toBe(365)
    expect(diffDays('2026-12-10', '2026-12-10')).toBe(0)
  })

  it('is unaffected by daylight-saving changes', () => {
    expect(diffDays('2026-03-30', '2026-03-28')).toBe(2)
    expect(diffDays('2026-10-26', '2026-10-24')).toBe(2)
  })

  it('agrees with addDays over a long span', () => {
    for (let n = -800; n <= 800; n += 37) expect(diffDays(addDays('2026-12-10', n), '2026-12-10')).toBe(n)
  })
})

describe('dayOfWeek', () => {
  it('matches known days', () => {
    expect(dayOfWeek('1970-01-01')).toBe(4)
    expect(dayOfWeek('2026-12-10')).toBe(4)
    expect(dayOfWeek('2026-12-13')).toBe(0)
    expect(dayOfWeek('2024-02-29')).toBe(4)
    expect(dayOfWeek('1969-12-31')).toBe(3)
  })
})

describe('localIsoDate', () => {
  it('uses the given instant, in the host zone', () => {
    expect(localIsoDate(new Date(2026, 11, 10, 23, 59))).toBe('2026-12-10')
  })
})

describe('TimestampSchema', () => {
  it('accepts UTC ISO strings only', () => {
    expect(TimestampSchema.safeParse('2026-12-10T08:30:00.000Z').success).toBe(true)
    expect(TimestampSchema.safeParse('2026-12-10T08:30:00+01:00').success).toBe(false)
    expect(TimestampSchema.safeParse('2026-12-10').success).toBe(false)
  })
})
