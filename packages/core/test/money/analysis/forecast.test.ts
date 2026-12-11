import { addDays, addMonths, ForecastSchema, MonthlyEstimateSchema } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { Book } from './helpers.js'

const TODAY = '2026-12-10'

describe('forecast', () => {
  it('rebuilds the past from the balance and projects the series on their dates', () => {
    const book = new Book()
    for (let i = 0; i < 4; i++) book.add(addMonths('2026-11-15', -i), -2000, 'Gym', 'subscriptions')
    book.add('2026-12-05', -1000, 'Corner Grocer', 'groceries')
    book.anchor('2026-12-01', 50000)
    const result = book.analyse(TODAY, { settings: { safetyBufferMinor: 0, forecastPastDays: 10, forecastFutureDays: 10 } })
    const forecast = ForecastSchema.parse(result.forecast)
    expect(forecast.points).toHaveLength(21)
    const at = (d: string) => forecast.points.find((p) => p.date === d)
    expect(at('2026-12-04')).toMatchObject({ balanceMinor: 50000, projected: false, events: [] })
    expect(at('2026-12-05')).toMatchObject({ balanceMinor: 49000, events: [{ label: 'Corner Grocer', amountMinor: -1000 }] })
    expect(at(TODAY)).toMatchObject({ balanceMinor: 49000, projected: false })
    // Day-to-day spend keeps the projection falling: its lowest point is the last day.
    const dec15 = at('2026-12-15')
    expect(dec15?.projected).toBe(true)
    expect(dec15?.events).toMatchObject([{ label: 'Gym', amountMinor: -2000 }])
    expect(forecast.lowest?.date).toBe('2026-12-20')
  })

  it('schedules every cadence, clamping month ends', () => {
    const book = new Book()
    for (let i = 0; i < 6; i++) book.add(addDays('2026-12-07', -7 * i), -1000, 'Cleaner', 'other')
    for (let i = 0; i < 4; i++) book.add(addDays('2026-12-04', -14 * i), 150000, 'Acme Payroll', 'income')
    book.series(['2026-04-28', '2026-07-28', '2026-10-28'], -9000, 'Water Board', 'utilities')
    book.series(['2025-01-15', '2026-01-15'], -12000, 'Car Insurer', 'insurance')
    book.anchor(TODAY, 1_000_000)
    const result = book.analyse(TODAY, { settings: { safetyBufferMinor: 0, forecastFutureDays: 70 } })
    const projected = (result.forecast?.points ?? []).filter((p) => p.projected)
    const datesOf = (label: string) => projected.filter((p) => p.events.some((e) => e.label === label)).map((p) => p.date)
    expect(datesOf('Cleaner').slice(0, 3)).toEqual(['2026-12-14', '2026-12-21', '2026-12-28'])
    expect(datesOf('Acme Payroll').slice(0, 2)).toEqual(['2026-12-18', '2027-01-01'])
    expect(datesOf('Water Board')).toEqual(['2027-01-28'])
    expect(datesOf('Car Insurer')).toEqual(['2027-01-15'])
  })

  it('projects a 31st charge onto the last day of February', () => {
    const book = new Book()
    book.series(['2026-09-30', '2026-10-31', '2026-11-30', '2026-12-31'], -3000, 'Month End', 'utilities')
    book.anchor('2027-01-05', 100000)
    const result = book.analyse('2027-01-05', { settings: { safetyBufferMinor: 0, forecastFutureDays: 90 } })
    const dates = (result.forecast?.points ?? []).filter((p) => p.events.length > 0 && p.projected).map((p) => p.date)
    expect(dates).toEqual(['2027-01-31', '2027-02-28', '2027-03-31'])
  })

  it('assumes an overdue charge still comes tomorrow, but not overdue income; ended and ignored series not at all', () => {
    const book = new Book()
    book.series(['2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01'], -4000, 'Insurer', 'insurance')
    book.series(['2026-07-03', '2026-08-03', '2026-09-03', '2026-10-03', '2026-11-03'], 200000, 'Acme Payroll', 'income')
    book.series(['2026-04-20', '2026-05-20', '2026-06-20', '2026-07-20'], -1500, 'Old Gym', 'subscriptions')
    book.anchor(TODAY, 100000)
    const result = book.analyse(TODAY, { settings: { safetyBufferMinor: 0, forecastFutureDays: 30 } })
    expect(result.recurring.map((s) => [s.merchantName, s.state]).sort()).toEqual([
      ['Acme Payroll', 'overdue'],
      ['Insurer', 'overdue'],
      ['Old Gym', 'ended'],
    ])
    const projected = (result.forecast?.points ?? []).filter((p) => p.projected)
    const tomorrow = projected[0]
    expect(tomorrow?.events.map((e) => e.label)).toEqual(['Insurer'])
    expect(projected.flatMap((p) => p.events.map((e) => `${p.date} ${e.label}`))).toEqual([
      '2026-12-11 Insurer',
      '2027-01-01 Insurer',
      '2027-01-03 Acme Payroll',
    ])
  })

  it('averages day-to-day spend without series, transfers or a one-off outlier', () => {
    const book = new Book()
    // 90 days of 20.00 a day at the grocer, 1,500.00 once, a transfer to savings, and rent.
    for (let i = 0; i < 90; i++) book.add(addDays(TODAY, -i), -2000, `Grocer ${i % 3}`, 'groceries')
    book.add('2026-11-20', -150000, 'Volt Electronics', 'shopping')
    book.add('2026-11-21', -80000, 'Savings', 'transfers')
    for (let i = 0; i < 4; i++) book.add(addMonths('2026-12-01', -i), -95000, 'Landlord', 'rent')
    book.anchor(TODAY, 1_000_000)
    const result = book.analyse(TODAY, { settings: { safetyBufferMinor: 0, forecastFutureDays: 10 } })
    const points = result.forecast?.points ?? []
    const day10 = points[points.length - 1]
    expect(day10?.balanceMinor).toBe(1_000_000 - 10 * 2000)
    expect(result.estimate.lines.find((l) => l.category === 'shopping')).toBeUndefined()
  })
  it('nets irregular money in only while no income series is known', () => {
    const book = new Book()
    // Six weeks of history: 30.00 out a day, pay twice (not yet a series).
    for (let i = 0; i < 42; i++) book.add(addDays(TODAY, -i), -3000, `Shop ${i % 5}`, 'groceries')
    book.add('2026-10-30', 63000, 'Acme Payroll', 'income')
    book.add('2026-11-30', 63000, 'Acme Payroll', 'income')
    book.anchor(TODAY, 100000)
    const flat = book.analyse(TODAY, { settings: { safetyBufferMinor: 0, forecastFutureDays: 42 } })
    const last = (r: typeof flat) => (r.forecast?.points ?? []).at(-1)?.balanceMinor
    expect(last(flat)).toBe(100000 - 42 * 3000 + 126000)
    // Once the pay is a series, it is scheduled, and other money in is no longer counted.
    book.add('2026-09-30', 63000, 'Acme Payroll', 'income')
    book.add('2026-12-05', 5000, 'Shop 1', 'groceries')
    const scheduled = book.analyse(TODAY, { settings: { safetyBufferMinor: 0, forecastFutureDays: 42 } })
    expect(scheduled.recurring.map((r) => r.merchantName)).toEqual(['Acme Payroll'])
    const days = 72 // the window now starts at the first pay, 2026-09-30
    expect(last(scheduled)).toBe(100000 + 63000 - Math.round((42 * 3000 * 42) / days))
  })
})

describe('monthly estimate', () => {
  it('normalises every cadence to a month with integer rounding', () => {
    const book = new Book()
    for (let i = 0; i < 6; i++) book.add(addDays('2026-12-07', -7 * i), -1001, 'Cleaner', 'other') // x 52/12
    for (let i = 0; i < 4; i++) book.add(addDays('2026-12-04', -14 * i), -999, 'Veg Box', 'groceries') // x 26/12
    book.series(['2026-04-28', '2026-07-28', '2026-10-28'], -10000, 'Water Board', 'utilities') // / 3
    book.series(['2025-01-15', '2026-01-15'], -12001, 'Car Insurer', 'insurance') // / 12
    book.series(['2026-09-25', '2026-10-25', '2026-11-25'], 250000, 'Acme Payroll', 'income')
    const estimate = MonthlyEstimateSchema.parse(book.analyse(TODAY).estimate)
    const line = (c: string) => estimate.lines.find((l) => l.category === c)
    expect(line('other')).toEqual({ category: 'other', monthlyMinor: 4338, fixedMinor: 4338 }) // 1001 * 52 / 12 = 4337.67
    expect(line('groceries')).toEqual({ category: 'groceries', monthlyMinor: 2165, fixedMinor: 2165 }) // 999 * 26 / 12 = 2164.5
    expect(line('utilities')).toEqual({ category: 'utilities', monthlyMinor: 3333, fixedMinor: 3333 })
    expect(line('insurance')).toEqual({ category: 'insurance', monthlyMinor: 1000, fixedMinor: 1000 }) // 1000.08
    expect(estimate.incomeMinor).toBe(250000)
    expect(estimate.spendMinor).toBe(4338 + 2165 + 3333 + 1000)
  })

  it('averages over the data there is, nets refunds within a category and leaves transfers out', () => {
    const book = new Book()
    // Five weeks of data: 35 days of 10.00 a day.
    for (let i = 0; i < 35; i++) book.add(addDays(TODAY, -i), -1000, `Shop ${i % 4}`, 'shopping')
    book.add('2026-12-01', 3500, 'Shop 1', 'shopping') // a refund
    book.add('2026-12-02', -50000, 'Savings', 'transfers')
    book.add('2026-12-03', 12000, 'Friend', 'other') // money in, nothing to net against
    const estimate = book.analyse(TODAY).estimate
    // (35,000 - 3,500) over 35 days, times 365/12: 27,375.
    expect(estimate.lines).toEqual([{ category: 'shopping', monthlyMinor: 27375, fixedMinor: 0 }])
    expect(estimate.incomeMinor).toBe(0)
  })

  it('notes a history too short to average', () => {
    const book = new Book()
    for (let i = 0; i < 10; i++) book.add(addDays(TODAY, -i), -1000, 'Shop', 'shopping')
    expect(book.analyse(TODAY).notes).toContainEqual({ code: 'short-history' })
  })
})
