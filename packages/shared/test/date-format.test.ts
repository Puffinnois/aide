import { describe, expect, it } from 'vitest'
import { isDateFormat, parseDateWithFormat } from '../src/date-format.js'

describe('parseDateWithFormat', () => {
  it('reads the numeric formats banks use', () => {
    expect(parseDateWithFormat('25/11/2026', 'DD/MM/YYYY')).toBe('2026-11-25')
    expect(parseDateWithFormat('11/25/2026', 'MM/DD/YYYY')).toBe('2026-11-25')
    expect(parseDateWithFormat('1/5/2026', 'M/D/YYYY')).toBe('2026-01-05')
    expect(parseDateWithFormat('1/5/2026', 'MM/DD/YYYY')).toBe('2026-01-05')
    expect(parseDateWithFormat('2026-11-25', 'YYYY-MM-DD')).toBe('2026-11-25')
    expect(parseDateWithFormat('2026/11/25', 'YYYY/MM/DD')).toBe('2026-11-25')
    expect(parseDateWithFormat('25-11-2026', 'DD-MM-YYYY')).toBe('2026-11-25')
    expect(parseDateWithFormat('25.11.2026', 'DD.MM.YYYY')).toBe('2026-11-25')
    expect(parseDateWithFormat('20261125', 'YYYYMMDD')).toBe('2026-11-25')
    expect(parseDateWithFormat('25112026', 'DDMMYYYY')).toBe('2026-11-25')
    expect(parseDateWithFormat(' 25/11/2026 ', 'DD/MM/YYYY')).toBe('2026-11-25')
  })

  it('reads two-digit years with a fixed pivot: 00-69 is 20YY, 70-99 is 19YY', () => {
    expect(parseDateWithFormat('25/11/26', 'DD/MM/YY')).toBe('2026-11-25')
    expect(parseDateWithFormat('01/01/69', 'DD/MM/YY')).toBe('2069-01-01')
    expect(parseDateWithFormat('01/01/70', 'DD/MM/YY')).toBe('1970-01-01')
  })

  it('reads English and French month names, abbreviated or not', () => {
    expect(parseDateWithFormat('01 nov. 2026', 'DD MMM YYYY')).toBe('2026-11-01')
    expect(parseDateWithFormat('1 Nov 2026', 'DD MMM YYYY')).toBe('2026-11-01')
    expect(parseDateWithFormat('03 févr. 2026', 'DD MMM YYYY')).toBe('2026-02-03')
    expect(parseDateWithFormat('15 août 2026', 'DD MMM YYYY')).toBe('2026-08-15')
    expect(parseDateWithFormat('15 DÉCEMBRE 2026', 'DD MMM YYYY')).toBe('2026-12-15')
    expect(parseDateWithFormat('01-Nov-26', 'DD-MMM-YY')).toBe('2026-11-01')
    expect(parseDateWithFormat('Nov 1, 2026', 'MMM D, YYYY')).toBe('2026-11-01')
    expect(parseDateWithFormat('November 1 2026', 'MMM D, YYYY')).toBe('2026-11-01')
  })

  it('ignores a time after the date', () => {
    expect(parseDateWithFormat('2026-11-25 10:22:00', 'YYYY-MM-DD')).toBe('2026-11-25')
    expect(parseDateWithFormat('2026-11-25T10:22:00Z', 'YYYY-MM-DD')).toBe('2026-11-25')
    expect(parseDateWithFormat('25/11/2026 08h30', 'DD/MM/YYYY')).toBe('2026-11-25')
  })

  it('rejects dates that do not exist or do not fit', () => {
    expect(parseDateWithFormat('31/11/2026', 'DD/MM/YYYY')).toBeUndefined()
    expect(parseDateWithFormat('29/02/2026', 'DD/MM/YYYY')).toBeUndefined()
    expect(parseDateWithFormat('29/02/2028', 'DD/MM/YYYY')).toBe('2028-02-29')
    expect(parseDateWithFormat('11/25/2026', 'DD/MM/YYYY')).toBeUndefined()
    expect(parseDateWithFormat('2026-13-01', 'YYYY-MM-DD')).toBeUndefined()
    expect(parseDateWithFormat('25/11/2026 garbage', 'DD/MM/YYYY')).toBeUndefined()
    expect(parseDateWithFormat('25-11-2026', 'DD/MM/YYYY')).toBeUndefined()
    expect(parseDateWithFormat('20261125', 'YYYY-MM-DD')).toBeUndefined()
    expect(parseDateWithFormat('2026112', 'YYYYMMDD')).toBeUndefined()
    expect(parseDateWithFormat('Foo 1, 2026', 'MMM D, YYYY')).toBeUndefined()
    expect(parseDateWithFormat('', 'DD/MM/YYYY')).toBeUndefined()
    expect(parseDateWithFormat('25/11/2026', 'nonsense')).toBeUndefined()
    expect(parseDateWithFormat('1'.repeat(10_000), 'YYYYMMDD')).toBeUndefined()
  })
})

describe('isDateFormat', () => {
  it('needs exactly one year, month and day, and known separators', () => {
    for (const f of ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD.MM.YY', 'YYYYMMDD', 'DD MMM YYYY', 'MMM D, YYYY', 'M/D/YYYY']) {
      expect(isDateFormat(f), f).toBe(true)
    }
    for (const f of ['', 'DD/MM', 'YYYY-MM-DD-DD', 'whenever', 'DD_MM_YYYY', 'MMMM D YYYY', 'DD/MM/YYYY/'.repeat(4)]) {
      expect(isDateFormat(f), f).toBe(false)
    }
  })
})
