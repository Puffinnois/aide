import { describe, expect, it } from 'vitest'
import { divRound, majorUnits, median, mulDivRound, percentile } from '../../../src/money/analysis/arith.js'
import { anchorDay, fitCadence, graceDays, nextOccurrence, skipAllowance } from '../../../src/money/analysis/cadence.js'
import { CADENCE_RULE } from '../../../src/money/analysis/constants.js'

const monthly = CADENCE_RULE.monthly
const min3 = () => 3

describe('integer arithmetic', () => {
  it('rounds half away from zero, exactly, with no floating point on the amount', () => {
    expect(divRound(5, 2)).toBe(3)
    expect(divRound(-5, 2)).toBe(-3)
    expect(divRound(4, 3)).toBe(1)
    expect(mulDivRound(999, 26, 12)).toBe(2165) // 2164.5
    expect(mulDivRound(-1001, 52, 12)).toBe(-4338)
    expect(mulDivRound(9_007_199_254_740_991, 3, 3)).toBe(9_007_199_254_740_991)
  })

  it('takes medians and nearest-rank percentiles of integers', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([-9600, -8800])).toBe(-9200)
    expect(median([1, 2])).toBe(2) // 1.5 rounds away from zero
    expect(median([])).toBe(0)
    expect(percentile([5, 1, 4, 2, 3], 90)).toBe(5)
    expect(percentile(Array.from({ length: 100 }, (_, i) => i + 1), 95)).toBe(95)
  })

  it('scales major units by the currency exponent', () => {
    expect(majorUnits('EUR', 100)).toBe(10000)
    expect(majorUnits('JPY', 100)).toBe(100)
    expect(majorUnits('KWD', 1, [1, 2])).toBe(500)
    expect(majorUnits('JPY', 1, [1, 2])).toBe(1)
  })
})

describe('cadence fit', () => {
  it('needs every gap to be one period, or a skip the series has earned', () => {
    expect(fitCadence(['2026-01-05', '2026-02-05', '2026-03-05'], min3)?.rule.cadence).toBe('monthly')
    expect(fitCadence(['2026-01-05', '2026-02-05'], min3)).toBeUndefined()
    expect(fitCadence(['2026-01-05', '2026-02-05', '2026-04-05'], min3)).toBeUndefined()
    expect(fitCadence(['2026-01-05', '2026-02-05', '2026-03-05', '2026-05-05'], min3)).toMatchObject({ skips: 1, regular: 2 })
    expect(fitCadence(['2026-01-05', '2026-01-19', '2026-02-02', '2026-02-16'], min3)?.rule.cadence).toBe('biweekly')
  })

  it('accepts an occurrence off schedule only in a fixed-amount series', () => {
    const late = ['2026-01-10', '2026-02-10', '2026-03-10', '2026-04-10', '2026-05-22', '2026-06-10']
    expect(fitCadence(late, min3)).toBeUndefined()
    expect(fitCadence(late, min3, true)).toMatchObject({ skips: 1 })
    expect(fitCadence(late.slice(0, 5), min3, true)).toMatchObject({ skips: 1, regular: 3 })
  })

  it('allows one more skip per six regular gaps', () => {
    expect([0, 1, 2, 7, 8, 14].map(skipAllowance)).toEqual([0, 0, 1, 1, 2, 3])
  })
})

describe('next occurrence', () => {
  it('keeps a month-end series on its day, clamped to short months', () => {
    const day = anchorDay(monthly, ['2025-12-31', '2026-01-31', '2026-02-28'])
    expect(day).toBe(31)
    expect(nextOccurrence(monthly, '2026-01-31', day)).toBe('2026-02-28')
    expect(nextOccurrence(monthly, '2026-02-28', day)).toBe('2026-03-31')
    expect(nextOccurrence(monthly, '2026-03-31', day)).toBe('2026-04-30')
    expect(nextOccurrence(monthly, '2028-01-31', day)).toBe('2028-02-29')
  })

  it('finds the right month after a payment moved across a month boundary', () => {
    // A series on the 1st, paid early on 30 November: the next is 1 January, not 1 December.
    expect(nextOccurrence(monthly, '2026-11-30', 1)).toBe('2027-01-01')
    // Paid late on 3 August: the next is 1 September.
    expect(nextOccurrence(monthly, '2026-08-03', 1)).toBe('2026-09-01')
  })

  it('adds the period for week-based cadences, and months for the others', () => {
    expect(nextOccurrence(CADENCE_RULE.weekly, '2026-12-28', 0)).toBe('2027-01-04')
    expect(nextOccurrence(CADENCE_RULE.biweekly, '2026-12-28', 0)).toBe('2027-01-11')
    expect(nextOccurrence(CADENCE_RULE.quarterly, '2026-11-30', 30)).toBe('2027-02-28')
    expect(nextOccurrence(CADENCE_RULE.yearly, '2024-02-29', 29)).toBe('2025-02-28')
  })

  it('widens the grace for a series that is often late, within the cadence maximum', () => {
    expect(graceDays(monthly, ['2026-01-10', '2026-02-10', '2026-03-10'], 10)).toBe(3)
    expect(graceDays(monthly, ['2026-01-10', '2026-02-15', '2026-03-10'], 10)).toBe(5)
    expect(graceDays(monthly, ['2026-01-10', '2026-02-24', '2026-03-10'], 10)).toBe(7)
  })
})
