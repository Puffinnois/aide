import { describe, expect, it } from 'vitest'
import { canConvert, convertMinor, datesFollowOn, ExchangeRatesSchema, ratesFor, RateSchema, type ExchangeRates } from '../src/index.js'

const RATES: ExchangeRates = {
  source: 'ecb',
  date: '2026-12-11',
  base: 'EUR',
  rates: { CAD: '1.5524', USD: '1.0820', JPY: '174.42', KWD: '0.3321', GBP: '0.83505' },
}

describe('convertMinor', () => {
  it('leaves an amount in its own currency alone, with or without rates', () => {
    expect(convertMinor(12345, 'EUR', 'EUR', null)).toBe(12345)
    expect(convertMinor(-1, 'CAD', 'CAD', RATES)).toBe(-1)
  })

  it('converts to and from the base', () => {
    // 1 962.40 CAD / 1.5524 = 1 264.10…
    expect(convertMinor(196240, 'CAD', 'EUR', RATES)).toBe(126411)
    // 100.00 EUR * 1.5524 = 155.24 CAD exactly
    expect(convertMinor(10000, 'EUR', 'CAD', RATES)).toBe(15524)
  })

  it('crosses through the euro, with one rounding at the end', () => {
    // 100.00 USD -> EUR -> CAD = 100 / 1.0820 * 1.5524 = 143.4750…
    expect(convertMinor(10000, 'USD', 'CAD', RATES)).toBe(14348)
    // Converting twice with two roundings could give another figure; one fraction gives this one.
    expect(convertMinor(10000, 'CAD', 'USD', RATES)).toBe(6970)
  })

  it('uses each currency’s minor unit', () => {
    // 1 000 JPY (no decimals) = 1000 / 174.42 EUR = 5.733… EUR
    expect(convertMinor(1000, 'JPY', 'EUR', RATES)).toBe(573)
    // 10.00 EUR = 1744.2 JPY -> 1744
    expect(convertMinor(1000, 'EUR', 'JPY', RATES)).toBe(1744)
    // 10.00 EUR = 3.321 KWD, three decimals
    expect(convertMinor(1000, 'EUR', 'KWD', RATES)).toBe(3321)
  })

  it('rounds half away from zero, the same way for debts', () => {
    const half: ExchangeRates = { ...RATES, rates: { XTS: '2' } }
    // 0.01 EUR * 2 = 0.02; 0.01 XTS / 2 = 0.005 EUR -> 0.01
    expect(convertMinor(1, 'XTS', 'EUR', half)).toBe(1)
    expect(convertMinor(-1, 'XTS', 'EUR', half)).toBe(-1)
    expect(convertMinor(3, 'XTS', 'EUR', half)).toBe(2)
    expect(convertMinor(-3, 'XTS', 'EUR', half)).toBe(-2)
    // A card's debt converts to the opposite of the same credit.
    expect(convertMinor(-57640, 'CAD', 'EUR', RATES)).toBe(-(convertMinor(57640, 'CAD', 'EUR', RATES) as number))
  })

  it('never goes through floating point: large amounts stay exact', () => {
    // 90 071 992 547.40 EUR in CAD: a float would lose the last digits.
    const big = 9_007_199_254_740
    const expected = (BigInt(big) * 15524n + 5000n) / 10000n
    expect(convertMinor(big, 'EUR', 'CAD', RATES)).toBe(Number(expected))
  })

  it('answers undefined without rates, without a rate, or past an exact integer', () => {
    expect(convertMinor(100, 'CAD', 'EUR', null)).toBeUndefined()
    expect(convertMinor(100, 'CHF', 'EUR', RATES)).toBeUndefined()
    expect(convertMinor(100, 'EUR', 'CHF', RATES)).toBeUndefined()
    expect(convertMinor(Number.MAX_SAFE_INTEGER, 'EUR', 'JPY', RATES)).toBeUndefined()
    expect(convertMinor(1.5, 'EUR', 'CAD', RATES)).toBeUndefined()
    expect(canConvert('CAD', 'EUR', RATES)).toBe(true)
    expect(canConvert('CHF', 'EUR', RATES)).toBe(false)
    expect(canConvert('EUR', 'EUR', null)).toBe(true)
    expect(canConvert('CAD', 'EUR', null)).toBe(false)
  })
})

describe('rates', () => {
  it('accepts positive decimals only', () => {
    for (const ok of ['1', '1.5524', '19898.95', '0.000001']) expect(RateSchema.safeParse(ok).success, ok).toBe(true)
    for (const bad of ['0', '0.0000', '-1.2', '1e3', '1,5', '.5', '1.', ' 1.2', 'NaN', '1234567.1']) expect(RateSchema.safeParse(bad).success, bad).toBe(false)
    expect(ExchangeRatesSchema.safeParse({ ...RATES, rates: { cad: '1.5' } }).success).toBe(false)
  })

  it('keeps only the currencies asked for, never the base', () => {
    expect(ratesFor(RATES, ['CAD', 'EUR', 'CAD', 'CHF'])).toEqual({ ...RATES, rates: { CAD: '1.5524' } })
  })
})

describe('datesFollowOn', () => {
  it('says a file continues an account when it starts within a few days after its data, or overlaps it', () => {
    expect(datesFollowOn('2026-10-31', '2026-11-01', '2026-11-30')).toBe(true)
    expect(datesFollowOn('2026-10-31', '2026-11-05', '2026-11-30')).toBe(true)
    expect(datesFollowOn('2026-10-31', '2026-10-15', '2026-11-30')).toBe(true)
  })

  it('says not when there is a gap, nothing new, or no data', () => {
    expect(datesFollowOn('2026-10-31', '2026-11-06', '2026-11-30')).toBe(false)
    expect(datesFollowOn('2026-10-31', '2026-10-01', '2026-10-31')).toBe(false)
    expect(datesFollowOn(null, '2026-11-01', '2026-11-30')).toBe(false)
  })
})
