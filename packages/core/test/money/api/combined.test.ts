// Contract tests for what stage 2 added for the interface: the combined total and monthly estimate
// in the display currency (with a recorded ECB response, and with a failed fetch), the converted
// transaction totals, the account fields the screens show, withdrawing a transaction's category,
// renaming a merchant, and the dates a "which account" question carries. Every fetch is a fake.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  AccountListSchema,
  AccountSummarySchema,
  CombinedEstimateResponseSchema,
  ErrorSchema,
  EstimateResponseSchema,
  ImportResultSchema,
  ManualBalanceResultSchema,
  MerchantPageSchema,
  MerchantSummarySchema,
  ROUTES,
  routePath,
  TransactionPageSchema,
  TransactionSchema,
  type CoreEvent,
} from '@aide/shared'
import { describe, expect, it } from 'vitest'
import type { FetchLike } from '../../../src/money/rates/ecb.js'
import { ofx } from '../import/helpers.js'
import { answering, ECB_FIXTURE, mustNotFetch, offline } from '../rates/helpers.js'
import { apiCore, openEvents, sixMonthsOfx, type ApiCore } from './helpers.js'

const path = (route: string, id: string) => routePath(route, { id })
const fixture = (...parts: string[]) => new Uint8Array(readFileSync(join(import.meta.dirname, '..', '..', 'fixtures', ...parts)))

async function errorCode(res: Response, status: number): Promise<string> {
  const text = await res.text()
  if (res.status !== status) expect.fail(`expected ${status}, got ${res.status}: ${text}`)
  return ErrorSchema.parse(JSON.parse(text)).error.code
}

async function upload(core: ApiCore, bytes: Uint8Array) {
  const result = await core.json(await core.upload(bytes), 200, ImportResultSchema)
  if (result.status !== 'imported') expect.fail(`expected imported, got ${result.status}`)
  return result
}

/**
 * A household in two currencies: a euro current account (balance 1 520.40), a Canadian chequing
 * account (CA$1 520.40) with the same rows, a euro card owing 576.40, and a euro savings account
 * with no balance yet.
 */
async function household(fetchFn: FetchLike) {
  const core = await apiCore({ fetch: fetchFn })
  const events = await openEvents(core.port, core.token)
  const eur = (await upload(core, sixMonthsOfx({ acctId: '30004000010001234567' }))).accounts[0]!.accountId
  const cad = (await upload(core, sixMonthsOfx({ acctId: '0012-2290', currency: 'CAD' }))).accounts[0]!.accountId
  const card = await core.send('POST', ROUTES.accounts, { name: 'Carte', currency: 'EUR', type: 'credit-card' }, AccountSummarySchema, 201)
  await core.send('POST', path(ROUTES.accountBalance, card.id), { date: '2026-12-09', amountMinor: -57640 }, ManualBalanceResultSchema)
  const savings = await core.send('POST', ROUTES.accounts, { name: 'Livret', currency: 'EUR', type: 'savings' }, AccountSummarySchema, 201)
  return { core, events, eur, cad, card: card.id, savings: savings.id }
}

describe('combined total on the account list', () => {
  it('converts with the recorded ECB rates, counts a card as debt, and names the account without a balance', async () => {
    const fetchFn = answering(ECB_FIXTURE)
    const h = await household(fetchFn)
    await h.events.until((e: CoreEvent) => e.type === 'rates.changed' && e.date === '2026-12-11')
    expect(fetchFn).toHaveBeenCalledTimes(1)

    const list = await h.core.get(ROUTES.accounts, AccountListSchema)
    const { total } = list
    // CA$1 520.40 / 1.5524 = €979.39 (979.3867… rounded half away from zero).
    // In the order of the account list.
    expect(total.accounts.map((a) => a.accountId)).toEqual(list.items.map((a) => a.id).filter((id) => id !== h.savings))
    expect(total.accounts).toHaveLength(3)
    expect(total.accounts).toEqual(
      expect.arrayContaining([
        { accountId: h.eur, currency: 'EUR', balanceMinor: 152040, amountMinor: 152040, converted: false },
        { accountId: h.cad, currency: 'CAD', balanceMinor: 152040, amountMinor: 97939, converted: true },
        { accountId: h.card, currency: 'EUR', balanceMinor: -57640, amountMinor: -57640, converted: false },
      ]),
    )
    expect(total.amountMinor).toBe(152040 + 97939 - 57640)
    expect(total.leftOut).toEqual([{ accountId: h.savings, currency: 'EUR', reason: 'no-balance' }])
    expect(total).toMatchObject({ currency: 'EUR', rates: { source: 'ecb', date: '2026-12-11', base: 'EUR', rates: { CAD: '1.5524' } } })
    // Only the currencies concerned travel with the answer.
    expect(Object.keys(total.rates!.rates)).toEqual(['CAD'])
    h.events.ws.close()
  })

  it('after a failed fetch, covers only the display-currency accounts and says what it left out', async () => {
    const fetchFn = offline()
    const logs: string[] = []
    const core = await apiCore({ fetch: fetchFn, log: (line) => logs.push(line) })
    const eur = (await upload(core, sixMonthsOfx({ acctId: '30004000010001234567' }))).accounts[0]!.accountId
    const cad = (await upload(core, sixMonthsOfx({ acctId: '0012-2290', currency: 'CAD' }))).accounts[0]!.accountId
    for (let i = 0; i < 100 && !logs.some((l) => l.startsWith('exchange rates: fetch failed')); i++) await new Promise((r) => setTimeout(r, 20))
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(logs).toContain('exchange rates: fetch failed (network-error); keeping the last stored rates, trying again in an hour')

    const { total } = await core.get(ROUTES.accounts, AccountListSchema)
    expect(total).toEqual({
      currency: 'EUR',
      rates: null,
      amountMinor: 152040,
      accounts: [{ accountId: eur, currency: 'EUR', balanceMinor: 152040, amountMinor: 152040, converted: false }],
      leftOut: [{ accountId: cad, currency: 'CAD', reason: 'no-rate' }],
    })
    const estimate = await core.get(ROUTES.estimate, CombinedEstimateResponseSchema)
    expect(estimate.leftOut).toEqual([{ accountId: cad, currency: 'CAD', reason: 'no-rate' }])
    const page = await core.get(ROUTES.transactions, TransactionPageSchema)
    expect(page.combined).toMatchObject({ currency: 'EUR', rates: null, convertedCurrencies: [], leftOutCurrencies: ['CAD'] })
  })

  it('never calls the rates module while every account is in the display currency', async () => {
    const fetchFn = mustNotFetch()
    const core = await apiCore({ fetch: fetchFn, dayCheckMs: 10 })
    const events = await openEvents(core.port, core.token)
    await upload(core, sixMonthsOfx())
    await core.send('POST', ROUTES.accounts, { name: 'Livret', currency: 'EUR', type: 'savings' }, AccountSummarySchema, 201)
    expect((await core.call('PATCH', ROUTES.settings, { safetyBufferMinor: 10_000 })).status).toBe(200)
    // A new day: the timer that would fetch due rates runs, and still nothing is fetched.
    core.clock.setToday('2026-12-11')
    await events.until((e: CoreEvent) => e.type === 'day.changed')
    await new Promise((r) => setTimeout(r, 50))
    const { total } = await core.get(ROUTES.accounts, AccountListSchema)
    expect(total).toMatchObject({ currency: 'EUR', rates: null, leftOut: [{ reason: 'no-balance' }] })
    expect(fetchFn).not.toHaveBeenCalled()
    events.ws.close()
  })

  it('fetches once an account in another currency appears, or the display currency changes', async () => {
    const fetchFn = answering(ECB_FIXTURE)
    const core = await apiCore({ fetch: fetchFn })
    const events = await openEvents(core.port, core.token)
    await upload(core, sixMonthsOfx())
    expect(fetchFn).not.toHaveBeenCalled()
    await core.call('PATCH', ROUTES.settings, { displayCurrency: 'CAD' })
    await events.until((e: CoreEvent) => e.type === 'rates.changed')
    expect(fetchFn).toHaveBeenCalledTimes(1)
    const { total } = await core.get(ROUTES.accounts, AccountListSchema)
    // €1 520.40 * 1.5524 = CA$2 360.27 (2360.2689…).
    expect(total).toMatchObject({ currency: 'CAD', amountMinor: 236027, accounts: [{ converted: true }], leftOut: [] })
    events.ws.close()
  })
})

describe('combined monthly estimate', () => {
  it('sums the accounts by category in the display currency, with what is committed and what is day to day', async () => {
    const h = await household(answering(ECB_FIXTURE))
    await h.events.until((e: CoreEvent) => e.type === 'rates.changed')
    const combined = await h.core.get(ROUTES.estimate, CombinedEstimateResponseSchema)
    const perAccount = await h.core.get(path(ROUTES.accountEstimate, h.eur), EstimateResponseSchema)
    const e = perAccount.estimate
    expect(e.committedCount).toBeGreaterThan(0)
    expect(e.averageDays).toBeGreaterThan(28)

    expect(combined.currency).toBe('EUR')
    expect(combined.rates?.date).toBe('2026-12-11')
    expect(new Map(combined.accounts.map((a) => [a.accountId, a.converted]))).toEqual(
      new Map([
        [h.eur, false],
        [h.cad, true],
        [h.card, false],
        [h.savings, false],
      ]),
    )
    expect(combined.leftOut).toEqual([])
    // The two current accounts have the same rows: the CAD one adds its euro value to each line.
    for (const line of e.lines) {
      const sum = combined.lines.find((l) => l.category === line.category)!
      const cadValue = Math.round((line.monthlyMinor * 10000) / 15524)
      expect(Math.abs(sum.monthlyMinor - (line.monthlyMinor + cadValue)), line.category).toBeLessThanOrEqual(1)
    }
    expect(combined.committedCount).toBe(2 * e.committedCount)
    expect(combined.spendMinor).toBe(combined.lines.reduce((n, l) => n + l.monthlyMinor, 0))
    expect(combined.committedMinor).toBe(combined.lines.reduce((n, l) => n + l.fixedMinor, 0))
    expect(combined.dayToDayMinor).toBe(combined.spendMinor - combined.committedMinor)
    expect(combined.averageDays).toBe(e.averageDays)
    expect(combined.today).toBe('2026-12-10')
    h.events.ws.close()
  })

  it('answers an empty estimate with no account, and refuses query parameters', async () => {
    const core = await apiCore()
    expect(await core.get(ROUTES.estimate, CombinedEstimateResponseSchema)).toEqual({
      currency: 'EUR',
      rates: null,
      today: '2026-12-10',
      incomeMinor: 0,
      spendMinor: 0,
      committedMinor: 0,
      committedCount: 0,
      dayToDayMinor: 0,
      averageDays: null,
      lines: [],
      accounts: [],
      leftOut: [],
    })
    expect(await errorCode(await core.call('GET', `${ROUTES.estimate}?accountId=x`), 400)).toBe('BAD_REQUEST')
  })
})

describe('transactions for the list', () => {
  it('carry the merchant name and whether anything categorised them, and sum every currency in the display currency', async () => {
    const h = await household(answering(ECB_FIXTURE))
    await h.events.until((e: CoreEvent) => e.type === 'rates.changed')
    const page = await h.core.get(`${ROUTES.transactions}?limit=5`, TransactionPageSchema)
    expect(page.total).toBe(60)
    expect(page.items).toHaveLength(5)
    for (const t of page.items) expect(t.merchantName).toEqual(expect.any(String))
    const eurTotals = page.totals.find((t) => t.currency === 'EUR')!
    const cadTotals = page.totals.find((t) => t.currency === 'CAD')!
    expect(page.combined).toEqual({
      currency: 'EUR',
      rates: { source: 'ecb', date: '2026-12-11', base: 'EUR', rates: { CAD: '1.5524' } },
      inMinor: eurTotals.inMinor + Math.round((cadTotals.inMinor * 10000) / 15524),
      outMinor: eurTotals.outMinor - Math.round((-cadTotals.outMinor * 10000) / 15524),
      convertedCurrencies: ['CAD'],
      leftOutCurrencies: [],
    })
    // Only euro rows: nothing to convert, no rates shown.
    const eurOnly = await h.core.get(`${ROUTES.transactions}?accountId=${h.eur}`, TransactionPageSchema)
    expect(eurOnly.combined).toMatchObject({ rates: null, inMinor: eurOnly.totals[0]!.inMinor, outMinor: eurOnly.totals[0]!.outMinor, convertedCurrencies: [] })
    h.events.ws.close()
  })

  it('says a transaction is uncategorised until a rule, its merchant or the user categorises it', async () => {
    const core = await apiCore()
    const rows = [{ date: '2026-12-01', amount: '-12.00', name: 'ACHAT ZZQX FICTIF', fitid: 'U1' }]
    await upload(core, ofx({ statements: [{ acctId: '999', currency: 'EUR', rows }] }))
    const [t] = (await core.get(ROUTES.transactions, TransactionPageSchema)).items
    expect(t).toMatchObject({ category: 'other', uncategorised: true })
    await core.send('PATCH', path(ROUTES.merchant, t!.merchantId!), { category: 'shopping' }, MerchantSummarySchema)
    expect((await core.get(ROUTES.transactions, TransactionPageSchema)).items[0]).toMatchObject({ category: 'shopping', uncategorised: false })
  })

  it("withdraws a transaction's own category with null: its merchant's category applies again", async () => {
    const core = await apiCore()
    await upload(core, sixMonthsOfx())
    const page = await core.get(`${ROUTES.transactions}?q=SUPERMARCHE&limit=1`, TransactionPageSchema)
    const t = page.items[0]!
    const merchantCategory = t.category
    const own = await core.send('PATCH', path(ROUTES.transaction, t.id), { category: 'dining' }, TransactionSchema)
    expect(own).toMatchObject({ category: 'dining', categoryByUser: true })
    const back = await core.send('PATCH', path(ROUTES.transaction, t.id), { category: null }, TransactionSchema)
    expect(back).toMatchObject({ category: merchantCategory, categoryByUser: false })
    // It follows its merchant again.
    await core.send('PATCH', path(ROUTES.merchant, t.merchantId!), { category: 'health' }, MerchantSummarySchema)
    expect((await core.get(`${ROUTES.transactions}?q=SUPERMARCHE&limit=1`, TransactionPageSchema)).items.find((x) => x.id === t.id)?.category).toBe('health')
    expect(await errorCode(await core.call('PATCH', path(ROUTES.transaction, t.id), { category: 'food' }), 400)).toBe('BAD_REQUEST')
    expect(await errorCode(await core.call('PATCH', path(ROUTES.transaction, t.id), {}), 400)).toBe('BAD_REQUEST')
  })
})

describe('accounts as the screens show them', () => {
  it('give the last data date, the last four of the number, and where the balance came from', async () => {
    const core = await apiCore()
    const id = (await upload(core, sixMonthsOfx({ acctId: '3000 4000 0100 0441 7' }))).accounts[0]!.accountId
    const account = await core.get(path(ROUTES.account, id), AccountSummarySchema)
    expect(account).toMatchObject({
      numberEnding: '4417',
      firstTransactionDate: '2026-06-01',
      lastTransactionDate: '2026-11-20',
      // The statement balance of Nov 30 is later than the last transaction.
      lastDataDate: '2026-11-30',
      transactionCount: 30,
      balance: { anchorSource: 'statement', anchorDate: '2026-11-30' },
    })
    await core.send('POST', path(ROUTES.accountBalance, id), { date: '2026-12-09', amountMinor: 100 }, ManualBalanceResultSchema)
    expect(await core.get(path(ROUTES.account, id), AccountSummarySchema)).toMatchObject({
      lastDataDate: '2026-12-09',
      balance: { anchorSource: 'manual', anchorDate: '2026-12-09', amountMinor: 100 },
    })
    const typed = await core.send('POST', ROUTES.accounts, { name: 'Sans numéro', currency: 'EUR' }, AccountSummarySchema, 201)
    expect(typed).toMatchObject({ numberEnding: null, lastDataDate: null, balance: null })
  })
})

describe('renaming a merchant', () => {
  it('changes the name only: its key, aliases and the user’s category stay, and the old wording still finds it', async () => {
    const core = await apiCore()
    await upload(core, sixMonthsOfx())
    const page = await core.get(ROUTES.merchants, MerchantPageSchema)
    const grocer = page.items.find((m) => m.key.includes('supermarche'))!
    const streaming = page.items.find((m) => m.key.includes('streaming'))!
    await core.send('PATCH', path(ROUTES.merchant, grocer.id), { category: 'groceries' }, MerchantSummarySchema)
    await core.send('POST', path(ROUTES.merchantMerge, grocer.id), { mergedId: streaming.id }, MerchantSummarySchema)
    const renamed = await core.send('PATCH', path(ROUTES.merchant, grocer.id), { name: 'Monoprix' }, MerchantSummarySchema)
    expect(renamed).toMatchObject({ name: 'Monoprix', key: grocer.key, aliases: [streaming.key], category: 'groceries', categorySource: 'user' })
    expect((await core.get(`${ROUTES.transactions}?q=Monoprix`, TransactionPageSchema)).items[0]?.merchantName).toBe('Monoprix')
    // A later file with the old wording lands on the renamed merchant.
    await upload(core, ofx({ statements: [{ acctId: '12345678901', currency: 'EUR', rows: [{ date: '2026-12-02', amount: '-20.00', name: 'CB SUPERMARCHE FICTIF', fitid: 'N1' }] }] }))
    const after = await core.get(path(ROUTES.merchant, grocer.id), MerchantSummarySchema)
    expect(after).toMatchObject({ name: 'Monoprix', aliases: [streaming.key] })
    expect(after.transactionCount).toBe(19)
    expect(await errorCode(await core.call('PATCH', path(ROUTES.merchant, grocer.id), { name: '  ' }), 400)).toBe('BAD_REQUEST')
  })
})

describe('the "which account" question', () => {
  it('carries the dates the file covers, so the interface can tell which candidate it follows on', async () => {
    const core = await apiCore()
    await core.send('POST', ROUTES.accounts, { name: 'Courant', currency: 'EUR' }, AccountSummarySchema, 201)
    await core.send('POST', ROUTES.accounts, { name: 'Livret', currency: 'EUR', type: 'savings' }, AccountSummarySchema, 201)
    const qif = fixture('qif', 'fr-day-first-1252.qif')
    const result = await core.json(await core.upload(qif, { answers: { currency: 'EUR' } }), 200, ImportResultSchema)
    if (result.status !== 'needs-input') expect.fail(`expected needs-input, got ${result.status}`)
    expect(result.needs).toEqual(['account'])
    expect(result.accountCandidates).toHaveLength(2)
    expect(result.dates).toEqual({ first: expect.stringMatching(/^2026-1[01]-\d\d$/), last: expect.stringMatching(/^2026-1[12]-\d\d$/) })
    expect(result.dates!.first <= result.dates!.last).toBe(true)

    // A question about the currency alone has no dates to give.
    const asked = await core.json(await core.upload(qif), 200, ImportResultSchema)
    expect(asked).toMatchObject({ status: 'needs-input', dates: null })
  })
})

describe('the column check of an unknown CSV', () => {
  it('counts the rows an import would write and skip, with the money in and out', async () => {
    const core = await apiCore()
    const csv = new TextEncoder().encode(
      'Jour;Texte;Valeur\n02/11/2026;CB BOULANGERIE FICTIVE;-4,20\n05/11/2026;VIR EMPLOYEUR EXEMPLE;2150,00\n20/11/2026;PRLV LOYER RESIDENCE;-750,00\nTotal;;1395,80\n',
    )
    const result = await core.json(await core.upload(csv), 200, ImportResultSchema)
    if (result.status !== 'needs-profile') expect.fail(`expected needs-profile, got ${result.status}`)
    expect(result.inference.preview).toMatchObject({ readableRows: 3, skippedRows: 1, inMinor: 215000, outMinor: -75420 })
  })
})
