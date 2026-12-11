// When the core fetches exchange rates (spec §7.8, §2 principle 1): only when an account needs
// one, at most once a day, and a failure keeps the last stored rates. Every fetch is a fake.
import { describe, expect, it } from 'vitest'
import type { Clock } from '../../../src/clock.js'
import { RatesService, RETRY_AFTER_MS } from '../../../src/money/rates/service.js'
import { AccountStore } from '../../../src/money/stores/accounts.js'
import { migratedDb, T0 } from '../helpers.js'
import { answering, ECB_FIXTURE, mustNotFetch, offline } from './helpers.js'
import type { FetchLike } from '../../../src/money/rates/ecb.js'
import type { ExchangeRates } from '@aide/shared'

function testClock(today = '2026-12-11', at = Date.UTC(2026, 11, 11, 17, 0, 0)) {
  let day = today
  let ms = at
  const clock: Clock = { today: () => day, now: () => new Date(ms).toISOString() }
  return {
    clock,
    later(addMs: number) {
      ms += addMs
    },
    nextDay(date: string) {
      day = date
      ms += 24 * 60 * 60 * 1000
    },
  }
}

function setup(fetchFn: FetchLike | null, currencies: string[] = [], display = 'EUR') {
  const db = migratedDb()
  const accounts = new AccountStore(db)
  for (const currency of currencies) accounts.create({ name: `Compte ${currency}`, currency, type: 'checking', institution: null }, T0)
  const time = testClock()
  const logs: string[] = []
  const changed: ExchangeRates[] = []
  let displayCurrency = display
  const rates = new RatesService({
    db,
    fetch: fetchFn,
    clock: time.clock,
    displayCurrency: () => displayCurrency,
    log: (line) => logs.push(line),
    onChanged: (r) => changed.push(r),
  })
  return {
    db,
    accounts,
    rates,
    time,
    logs,
    changed,
    setDisplay: (c: string) => {
      displayCurrency = c
    },
  }
}

describe('when the rates are fetched', () => {
  it('never fetches while every account is in the display currency, or there is none', async () => {
    const fetchFn = mustNotFetch()
    const t = setup(fetchFn)
    await t.rates.refreshIfDue()
    t.accounts.create({ name: 'Courant', currency: 'EUR', type: 'checking', institution: null }, T0)
    t.accounts.create({ name: 'Livret', currency: 'EUR', type: 'savings', institution: null }, T0)
    for (let i = 0; i < 3; i++) {
      await t.rates.refreshIfDue()
      t.time.nextDay(`2026-12-1${2 + i}`)
    }
    expect(t.rates.needed()).toBe(false)
    expect(fetchFn).not.toHaveBeenCalled()
    expect(t.rates.current()).toBeNull()
    expect(t.logs).toEqual([])
  })

  it('never fetches without a fetch function, whatever the accounts', async () => {
    const t = setup(null, ['EUR', 'CAD'])
    expect(t.rates.needed()).toBe(true)
    expect(t.rates.due()).toBe(false)
    await t.rates.refreshIfDue()
    expect(t.rates.current()).toBeNull()
  })

  it('fetches for an account in another currency, also when it is the only one', async () => {
    for (const [currencies, display] of [[['EUR', 'CAD'], 'EUR'], [['CAD'], 'EUR'], [['EUR'], 'CAD']] as const) {
      const fetchFn = answering(ECB_FIXTURE)
      const t = setup(fetchFn, [...currencies], display)
      await t.rates.refreshIfDue()
      expect(fetchFn, `${currencies.join('+')} shown in ${display}`).toHaveBeenCalledTimes(1)
    }
  })

  it('stores the rates with their date, once a day', async () => {
    const fetchFn = answering(ECB_FIXTURE)
    const t = setup(fetchFn, ['EUR', 'CAD'])
    await t.rates.refreshIfDue()
    expect(t.rates.current()).toMatchObject({ source: 'ecb', date: '2026-12-11', base: 'EUR', rates: { CAD: '1.5524', USD: '1.0820' } })
    expect(t.changed.map((r) => r.date)).toEqual(['2026-12-11'])
    expect(t.logs).toEqual(['exchange rates: 29 rates of 2026-12-11 from the ECB'])

    t.time.later(3 * RETRY_AFTER_MS)
    await t.rates.refreshIfDue()
    expect(fetchFn).toHaveBeenCalledTimes(1)

    // A new day: fetched again; the same set is not announced again.
    t.time.nextDay('2026-12-12')
    await t.rates.refreshIfDue()
    expect(fetchFn).toHaveBeenCalledTimes(2)
    expect(t.changed).toHaveLength(1)
    expect(t.db.prepare('SELECT count(*) FROM exchange_rates').pluck().get()).toBe(29)
  })

  it('remembers across a restart that today is done', async () => {
    const first = setup(answering(ECB_FIXTURE), ['CAD'])
    await first.rates.refreshIfDue()
    const fetchFn = mustNotFetch()
    const again = new RatesService({ db: first.db, fetch: fetchFn, clock: first.time.clock, displayCurrency: () => 'EUR', log: () => {}, onChanged: () => {} })
    await again.refreshIfDue()
    expect(fetchFn).not.toHaveBeenCalled()
    expect(again.current()?.date).toBe('2026-12-11')
  })

  it('fetches when the display currency changes to one an account is not in', async () => {
    const fetchFn = answering(ECB_FIXTURE)
    const t = setup(fetchFn, ['CAD'], 'CAD')
    await t.rates.refreshIfDue()
    expect(fetchFn).not.toHaveBeenCalled()
    t.setDisplay('EUR')
    await t.rates.refreshIfDue()
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })
})

describe('a failed fetch', () => {
  it('is logged, keeps the last stored rates, and is tried again an hour later, not before', async () => {
    let fetchFn: ReturnType<typeof offline> | ReturnType<typeof answering> = answering(ECB_FIXTURE)
    const t = setup((url, init) => fetchFn(url, init), ['EUR', 'CAD'])
    await t.rates.refreshIfDue()
    expect(t.rates.current()?.date).toBe('2026-12-11')

    t.time.nextDay('2026-12-12')
    fetchFn = offline()
    await t.rates.refreshIfDue()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(t.logs.at(-1)).toBe('exchange rates: fetch failed (network-error); keeping the last stored rates, trying again in an hour')
    expect(t.rates.current()?.date).toBe('2026-12-11')

    t.time.later(RETRY_AFTER_MS - 1000)
    await t.rates.refreshIfDue()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    t.time.later(1000)
    await t.rates.refreshIfDue()
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it('stores nothing for an HTTP error or a refused document', async () => {
    for (const [fetchFn, code] of [
      [answering('busy', { status: 503 }), 'http-error 503'],
      [answering('<!DOCTYPE x><x/>'), 'xml-refused xml-declaration-refused'],
      [answering(ECB_FIXTURE.replace("rate='1.5524'", "rate='1,5524'")), 'bad-rate CAD'],
    ] as const) {
      const t = setup(fetchFn, ['CAD'])
      await t.rates.refreshIfDue()
      expect(t.rates.current()).toBeNull()
      expect(t.logs).toEqual([`exchange rates: fetch failed (${code}); keeping the last stored rates, trying again in an hour`])
      expect(t.changed).toEqual([])
    }
  })

  it('never rejects, even when the fetch function itself throws at once', async () => {
    const t = setup(() => {
      throw new Error('boom')
    }, ['CAD'])
    await expect(t.rates.refreshIfDue()).resolves.toBeUndefined()
    expect(t.rates.current()).toBeNull()
  })
})

describe('stopping', () => {
  it('aborts a fetch in progress and records nothing', async () => {
    const t = setup(
      (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
      ['CAD'],
    )
    const pending = t.rates.refreshIfDue()
    await t.rates.stop()
    await pending
    expect(t.db.prepare('SELECT count(*) FROM exchange_rate_fetches').pluck().get()).toBe(0)
    expect(t.rates.due()).toBe(true)
  })
})
