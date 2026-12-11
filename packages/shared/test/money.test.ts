import { describe, expect, it } from 'vitest'
import { currencyExponent, formatMinor, MinorSchema, parseMinor } from '../src/money.js'

const minor = (input: string, currency = 'EUR', decimalSeparator?: ',' | '.') => {
  const r = parseMinor(input, currency, decimalSeparator ? { decimalSeparator } : {})
  return r.ok ? r.minor : r.reason
}

describe('currencyExponent', () => {
  it('knows the currencies that are not two decimals', () => {
    expect(currencyExponent('EUR')).toBe(2)
    expect(currencyExponent('CAD')).toBe(2)
    expect(currencyExponent('JPY')).toBe(0)
    expect(currencyExponent('KRW')).toBe(0)
    expect(currencyExponent('KWD')).toBe(3)
    expect(currencyExponent('CLF')).toBe(4)
  })
})

describe('parseMinor', () => {
  it.each([
    ['1 234,56', 123456],
    ['1 234,56', 123456],
    ['1 234,56', 123456],
    ['1,234.56', 123456],
    ['1.234,56', 123456],
    ["1'234.56", 123456],
    ['1234.56', 123456],
    ['1234,56', 123456],
    ['-0,05', -5],
    ['-0.05', -5],
    ['0,5', 50],
    ['12', 1200],
    ['+12.30', 1230],
    ['-1 234,56', -123456],
    ['1 234,56-', -123456],
    ['(12.50)', -1250],
    ['−42,00', -4200],
    ['12,50 €', 1250],
    ['-12,50 €', -1250],
    ['€-12.50', -1250],
    ['-€12.50', -1250],
    ['EUR 3,00', 300],
    ['12.500', 1250000],
    ['12.345', 1234500],
    ['1,234,567', 123456700],
    ['1.234.567,89', 123456789],
    ['0', 0],
    ['-0,00', 0],
    ['12.50000', 1250],
  ])('reads %j as %d', (input, expected) => {
    expect(minor(input)).toBe(expected)
  })

  it('never returns negative zero', () => {
    expect(Object.is(minor('-0'), 0)).toBe(true)
  })

  it('handles zero-decimal currencies', () => {
    expect(minor('1,234', 'JPY')).toBe(1234)
    expect(minor('1 234', 'JPY')).toBe(1234)
    expect(minor('-500', 'JPY')).toBe(-500)
    expect(minor('500.00', 'JPY')).toBe(500)
    expect(minor('500.5', 'JPY')).toBe('too-precise')
  })

  it('handles three-decimal currencies', () => {
    expect(minor('1.250', 'KWD', '.')).toBe(1250)
    expect(minor('1,5', 'KWD')).toBe(1500)
    expect(minor('1 234,567', 'KWD')).toBe(1234567)
    expect(minor('1,234', 'KWD')).toBe('ambiguous')
  })

  it('follows a declared decimal separator', () => {
    expect(minor('1.234', 'EUR', ',')).toBe(123400)
    expect(minor('1.234,5', 'EUR', ',')).toBe(123450)
    expect(minor('1,5', 'EUR', '.')).toBe('invalid')
    expect(minor('12.345', 'EUR', '.')).toBe('too-precise')
  })

  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['abc', 'invalid'],
    ['12a', 'invalid'],
    ['1e5', 'invalid'],
    ['--5', 'invalid'],
    ['-5-', 'invalid'],
    ['1,2,3', 'invalid'],
    ['12.34.56', 'invalid'],
    ['1.234 567', 'invalid'],
    ['1,23.45', 'invalid'],
    ['1.234.56,7,8', 'invalid'],
    ['.5', 'invalid'],
    ['5.', 'invalid'],
    ['0,123', 'invalid'],
    ['1,5,', 'invalid'],
    ['USD 12.00', 'invalid'],
    ['1.2345', 'too-precise'],
    ['99999999999999999999', 'too-large'],
  ])('rejects %j (%s)', (input, reason) => {
    expect(minor(input)).toBe(reason)
  })
})

describe('formatMinor', () => {
  it('writes the decimal string with the currency exponent', () => {
    expect(formatMinor(123456, 'EUR')).toBe('1234.56')
    expect(formatMinor(-5, 'EUR')).toBe('-0.05')
    expect(formatMinor(0, 'EUR')).toBe('0.00')
    expect(formatMinor(1234, 'JPY')).toBe('1234')
    expect(formatMinor(-1, 'KWD')).toBe('-0.001')
  })

  it('takes separators', () => {
    expect(formatMinor(-123456789, 'EUR', { decimalSeparator: ',', groupSeparator: ' ' })).toBe('-1 234 567,89')
    expect(formatMinor(1234567, 'JPY', { groupSeparator: ',' })).toBe('1,234,567')
  })

  it('round-trips through parseMinor', () => {
    for (const n of [0, 1, -1, 99, -100, 123456, -987654321]) {
      expect(parseMinor(formatMinor(n, 'EUR', { decimalSeparator: ',', groupSeparator: ' ' }), 'EUR')).toEqual({
        ok: true,
        minor: n,
      })
    }
  })

  it('refuses a non-integer', () => {
    expect(() => formatMinor(1.5, 'EUR')).toThrow(RangeError)
  })
})

describe('MinorSchema', () => {
  it('accepts safe integers only', () => {
    expect(MinorSchema.safeParse(-5).success).toBe(true)
    expect(MinorSchema.safeParse(1.5).success).toBe(false)
    expect(MinorSchema.safeParse(2 ** 60).success).toBe(false)
  })
})
