// Stage 1 acceptance, France (plan task 9; spec §17 stage 1 "done when"): several months of an
// invented BPCE current account, exported as CSV in three overlapping files and then as OFX,
// dropped one by one into the watched folder of a running core. Everything is checked through
// the HTTP API and the folder. The data and what it must produce are designed in
// test/fixtures/acceptance/france.ts.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  AlertSchema,
  ImportResultSchema,
  MerchantSummarySchema,
  ROUTES,
  routePath,
  type Alert,
  type Category,
  type Transaction,
} from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { addDays, expectedCounts, expectedForecast, nearestRank, type Entry } from '../fixtures/acceptance/common.js'
import { FR_ACCT_ID, FR_BUFFER, FR_PAYEES, FR_SALARY, FR_TODAY, franceScenario, type FrPayee } from '../fixtures/acceptance/france.js'
import { pairs, newPlace, scenarioClock, scenarioCore, sleep, snapshot, TIMING, waitFor, type ScenarioCore } from './acceptance-harness.js'
import { openEvents } from './api/helpers.js'

const TEST_MS = 60_000
const PROFILE = 'fr/banque-populaire-caisse-epargne'

const s = franceScenario()
const ledgerMain = s.ledger.of('fr-checking', '0000-00-00', '2026-12-09')
const ledgerAll = s.ledger.of('fr-checking')
const counts = expectedCounts(s.files)

/** The category each payee's rows must carry; the user files the streaming service in the test. */
const categoryOf = (payee: string, streaming: Category = 'other'): Category =>
  payee === 'streaming' ? streaming : ((FR_PAYEES[payee as FrPayee] ?? 'other') as Category)
const isSpend = (e: Entry) => !['income', 'transfers'].includes(categoryOf(e.payee))

/** The ledger row an API transaction is, by date and amount (no two payees share both). */
function payeeOf(t: { date: string; amountMinor: number }): string {
  const e = ledgerAll.find((x) => x.date === t.date && x.amountMinor === t.amountMinor)
  if (e === undefined) expect.fail(`no ledger row for ${t.date} ${t.amountMinor}`)
  return e.payee
}

/** Payee -> the one merchant its rows resolved to. Fails if a payee is split or two share one. */
function merchantsByPayee(transactions: readonly Transaction[]): Map<string, string> {
  const ids = new Map<string, Set<string>>()
  for (const t of transactions) {
    const p = payeeOf(t)
    ids.set(p, (ids.get(p) ?? new Set()).add(t.merchantId as string))
  }
  const out = new Map<string, string>()
  for (const [p, set] of ids) {
    expect([...set], `payee ${p} resolves to one merchant`).toHaveLength(1)
    out.set(p, [...set][0] as string)
  }
  expect(new Set(out.values()).size, 'one merchant per payee').toBe(out.size)
  return out
}

/** The open and dismissed alerts by kind; fails on a kind twice. */
function byKind(alerts: readonly Alert[]): Map<Alert['kind'], Alert> {
  const live = alerts.filter((a) => a.status !== 'resolved')
  const map = new Map(live.map((a) => [a.kind, a]))
  expect(map.size, 'one alert per kind').toBe(live.length)
  return map
}

function only<K extends Alert['kind']>(alerts: Map<Alert['kind'], Alert>, kind: K): Extract<Alert, { kind: K }> {
  const a = alerts.get(kind)
  if (a === undefined) expect.fail(`no ${kind} alert`)
  return a as Extract<Alert, { kind: K }>
}

/** Drops a file and checks the folder and the run: moved to Imported/, counts as designed. */
async function dropAndCheck(core: ScenarioCore, file: (typeof s.files)[number], expected: { newCount: number; knownCount: number; conflictCount: number }, name = file.name) {
  const { outcome, run } = await core.drop(file, name)
  expect(outcome).toBe('imported')
  expect(run).toMatchObject({ status: 'succeeded', source: 'watched-folder', format: name.endsWith('.csv') ? 'csv' : 'ofx', ...expected })
  expect(core.listing()).toEqual(['Imported'])
  expect(core.listing('Imported')).toContain(name)
  return run
}

describe('France: a BPCE current account, CSV exports then OFX, through the watched folder', { timeout: TEST_MS }, () => {
  it('produces the designed transactions, series and alerts, adds nothing on re-import or restart, and keeps the alert lifecycle', async () => {
    const place = newPlace()
    const clock = scenarioClock(FR_TODAY)
    let core = await scenarioCore(place, clock)
    // The display currency is EUR (the default): the buffer applies to this account.
    expect(await core.settings({ safetyBufferMinor: FR_BUFFER })).toMatchObject({ displayCurrency: 'EUR', safetyBufferMinor: FR_BUFFER })

    // 1. The CSV exports, one at a time, oldest first.
    const [csvA, csvB, csvC, ofx] = s.files as [(typeof s.files)[number], (typeof s.files)[number], (typeof s.files)[number], (typeof s.files)[number]]
    // A: the first CSV creates the account (no account of that currency exists yet), bound to the shipped profile.
    expect(counts[0]).toEqual({ newCount: csvA.entries.length, knownCount: 0, conflictCount: 0 })
    const runA = await dropAndCheck(core, csvA, counts[0] as (typeof counts)[0])
    expect(runA?.bankProfileId).toBe(PROFILE)
    let [account] = await core.accounts()
    expect(await core.accounts()).toHaveLength(1)
    expect(account).toMatchObject({ currency: 'EUR', type: 'checking', externalId: null, bankProfileId: PROFILE, balance: null, transactionCount: csvA.entries.length })
    const id = account?.id as string
    // No balance yet (a BPCE CSV has none): no forecast, and the response says why.
    expect(await core.forecast(id)).toMatchObject({ forecast: null, notes: expect.arrayContaining([{ code: 'no-balance' }]) })
    // Data that ends three months ago is stale; nothing else is decidable from it yet.
    expect((await core.alerts(id)).map((a) => [a.kind, a.status, a.kind === 'stale' && a.lastDate])).toEqual([['stale', 'open', '2026-09-15']])

    // B overlaps A by two weeks (known by the bank's Reference), and holds only the first row of 31 October.
    expect(counts[1]?.knownCount).toBe(csvA.entries.filter((e) => e.date >= '2026-09-01').length)
    await dropAndCheck(core, csvB, counts[1] as (typeof counts)[0])
    expect((await core.alerts(id)).map((a) => [a.kind, a.status, a.kind === 'stale' && a.lastDate])).toEqual([['stale', 'open', '2026-10-31']])
    // C starts on 31 October: the row B had is known, the other row of that day is new.
    expect(counts[2]).toEqual({ newCount: csvC.entries.length - 1, knownCount: 1, conflictCount: 0 })
    await dropAndCheck(core, csvC, counts[2] as (typeof counts)[0])
    // Data through 20 November: fresh enough, and the duplicate and the new streaming price are in it.
    expect((await core.alerts(id)).map((a) => [a.kind, a.status]).sort()).toEqual([['duplicate', 'open'], ['price-change', 'open'], ['stale', 'resolved']])

    // 2. The OFX: same account, other wording, overlapping C (1-20 November) and running to 9 December.
    // Dropped in the folder like the rest: its rows match the CSV account's, which learns its number.
    expect(counts[3]?.knownCount).toBe(csvC.entries.filter((e) => e.date >= '2026-11-01').length)
    const runOfx = await dropAndCheck(core, ofx, counts[3] as (typeof counts)[0])
    expect(runOfx?.accountIds).toEqual([id])
    expect(runOfx?.warnings).toContainEqual({ code: 'account-number-learned' })
    expect(runOfx?.warnings.map((w) => w.code)).toContain('account-matched-by-content')

    // Accounts: one, with the OFX's number and its statement balance.
    ;[account] = await core.accounts()
    expect(await core.accounts()).toHaveLength(1)
    expect(account).toMatchObject({
      id,
      currency: 'EUR',
      type: 'checking',
      externalId: FR_ACCT_ID,
      bankProfileId: PROFILE,
      balance: { date: FR_TODAY, amountMinor: s.anchor.amountMinor, anchorDate: s.anchor.date, anchorSource: 'statement' },
      firstTransactionDate: (ledgerMain[0] as Entry).date,
      lastTransactionDate: '2026-12-09',
      transactionCount: ledgerMain.length,
    })

    // Transactions: exactly the ledger, (date, amount) by (date, amount), nothing doubled across files or formats.
    let transactions = await core.transactions(id)
    expect(pairs(transactions)).toEqual(pairs(ledgerMain))
    expect(transactions.reduce((n, t) => n + t.amountMinor, 0)).toBe(ledgerMain.reduce((n, e) => n + e.amountMinor, 0))
    for (const p of s.planted.identicalPairs) {
      expect(transactions.filter((t) => t.date === p.date && t.amountMinor === p.amountMinor), `two genuine ${p.payee} payments`).toHaveLength(2)
    }
    // Categories by payee, from the built-in rules.
    for (const t of transactions) expect(t.category, `${t.date} ${t.description}`).toBe(categoryOf(payeeOf(t)))

    // Merchants: one per payee, whatever the format wrote. The salary, rent and phone rows of
    // November and December came only from the OFX, with its own wording.
    const merchantOf = merchantsByPayee(transactions)
    expect(merchantOf.size).toBe(Object.keys(FR_PAYEES).length)
    const merchants = await core.merchants(id)
    expect(merchants).toHaveLength(merchantOf.size)
    for (const [payee, merchantId] of merchantOf) {
      expect(merchants.find((m) => m.id === merchantId)?.category, payee).toBe(FR_PAYEES[payee as FrPayee])
    }
    for (const payee of ['salary', 'rent', 'phone', 'supermarket', 'bakery']) {
      const texts = new Set(transactions.filter((t) => payeeOf(t) === payee).map((t) => t.description.split(' ').slice(0, 4).join(' ')))
      expect(texts.size, `${payee}: CSV and OFX wordings, one merchant`).toBeGreaterThan(1)
    }

    // The user files the streaming service (no rule knows it) under subscriptions: its rows follow.
    const streamingId = merchantOf.get('streaming') as string
    const patched = await core.send('PATCH', routePath(ROUTES.merchant, { id: streamingId }), { category: 'subscriptions' }, MerchantSummarySchema)
    expect(patched).toMatchObject({ category: 'subscriptions', categorySource: 'user' })
    transactions = await core.transactions(id)
    for (const t of transactions) expect(t.category).toBe(categoryOf(payeeOf(t), 'subscriptions'))

    // Recurring: the six designed series and nothing from the everyday spending.
    const recurring = await core.recurring(id)
    const seriesOf = new Map(recurring.map((r) => [r.merchantId, r]))
    expect(recurring).toHaveLength(s.series.length)
    for (const d of s.series) {
      const r = seriesOf.get(merchantOf.get(d.payee) as string)
      expect(r, d.payee).toMatchObject({
        accountId: id,
        cadence: d.cadence,
        usualAmountMinor: d.usualAmountMinor,
        lastAmountMinor: d.lastAmountMinor,
        previousAmountMinor: d.previousAmountMinor,
        firstDate: d.firstDate,
        lastDate: d.lastDate,
        nextExpectedDate: d.nextExpectedDate,
        occurrences: d.occurrences,
        state: d.state,
        category: d.category,
      })
    }
    const series = (payee: string) => seriesOf.get(merchantOf.get(payee) as string) as (typeof recurring)[number]
    const txOf = (payee: string) => transactions.filter((t) => payeeOf(t) === payee).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))

    // Alerts: exactly the five designed kinds open, and the stale episode of step 1 resolved.
    const forecastNow = expectedForecast({ rows: ledgerMain, series: s.series, isSpend, today: FR_TODAY, balanceToday: s.anchor.amountMinor })
    let alerts = await core.alerts(id)
    expect(alerts.filter((a) => a.status === 'resolved').map((a) => a.kind)).toEqual(['stale'])
    let open = byKind(alerts)
    expect([...open.keys()].sort()).toEqual(['duplicate', 'low-balance', 'missed', 'price-change', 'unfamiliar'])
    expect([...open.values()].every((a) => a.status === 'open')).toBe(true)
    const insurance = txOf('insurance')
    expect(only(open, 'missed')).toMatchObject({
      merchantId: merchantOf.get('insurance'),
      recurringId: series('insurance').id,
      amountMinor: s.planted.missed.amountMinor,
      expectedDate: s.planted.missed.expectedDate,
      occurrences: s.planted.missed.occurrences,
      currency: 'EUR',
      severity: 'warning',
      transactionIds: [insurance[insurance.length - 1]?.id],
    })
    expect(only(open, 'price-change')).toMatchObject({
      merchantId: streamingId,
      recurringId: series('streaming').id,
      amountMinor: s.planted.priceChange.amountMinor,
      previousMinor: s.planted.priceChange.previousMinor,
      date: s.planted.priceChange.date,
      transactionIds: [txOf('streaming').find((t) => t.date === s.planted.priceChange.date)?.id],
    })
    const pair = txOf('bookshop').filter((t) => t.amountMinor === s.planted.duplicate.amountMinor)
    expect(only(open, 'duplicate')).toMatchObject({
      merchantId: merchantOf.get('bookshop'),
      amountMinor: s.planted.duplicate.amountMinor,
      date: s.planted.duplicate.date,
      count: s.planted.duplicate.count,
      transactionIds: pair.map((t) => t.id),
    })
    // "Usual": the 95th percentile of the year's card payments at other shops before it.
    const usual = nearestRank(
      ledgerMain.filter((e) => e.date < s.planted.unfamiliar.date && e.amountMinor < 0 && !['salary', 'rent', 'electricity', 'phone', 'insurance', 'streaming', 'cash', 'appliances'].includes(e.payee)).map((e) => -e.amountMinor),
      95,
    )
    expect(only(open, 'unfamiliar')).toMatchObject({
      merchantId: merchantOf.get('appliances'),
      amountMinor: s.planted.unfamiliar.amountMinor,
      date: s.planted.unfamiliar.date,
      usualMinor: -usual,
      severity: 'critical',
    })
    expect(forecastNow.lowest.balanceMinor).toBeLessThan(FR_BUFFER - 10_000)
    expect(forecastNow.lowest.balanceMinor).toBeGreaterThan(0)
    // Before the next salary (28 December).
    expect(forecastNow.lowest.date < (s.series.find((x) => x.payee === 'salary')?.nextExpectedDate as string)).toBe(true)
    expect(only(open, 'low-balance')).toMatchObject({
      date: forecastNow.lowest.date,
      balanceMinor: forecastNow.lowest.balanceMinor,
      bufferMinor: FR_BUFFER,
      currency: 'EUR',
      severity: 'warning',
      cause: { label: series(forecastNow.cause?.payee as string).merchantName, amountMinor: forecastNow.cause?.amountMinor, recurringId: series(forecastNow.cause?.payee as string).id },
    })
    expect(forecastNow.cause).toEqual({ payee: 'electricity', amountMinor: s.series.find((x) => x.payee === 'electricity')?.usualAmountMinor })

    // Forecast: the lowest point and its day, as worked out from the design.
    const forecast = await core.forecast(id)
    expect(forecast.notes).toEqual([])
    expect(forecast.forecast?.lowest).toMatchObject({ date: forecastNow.lowest.date, balanceMinor: forecastNow.lowest.balanceMinor, projected: true })
    expect(forecast.forecast?.points.find((p) => p.date === FR_TODAY)).toMatchObject({ balanceMinor: s.anchor.amountMinor, projected: false })

    // Monthly estimate: the committed part is the designed charges, each once a month; income the salary.
    const estimate = await core.estimate(id)
    const committed = s.series.filter((d) => d.usualAmountMinor < 0).reduce((n, d) => n - d.usualAmountMinor, 0)
    expect(estimate.estimate.lines.reduce((n, l) => n + l.fixedMinor, 0)).toBe(committed)
    expect(estimate.estimate.incomeMinor).toBe(FR_SALARY)
    expect(estimate.estimate.lines.find((l) => l.category === 'subscriptions')?.fixedMinor).toBe(1_599)
    expect(estimate.notes).toEqual([])

    // 3. Every file again, same bytes, new names, another order: nothing new, nothing changed.
    const before = await snapshot(core)
    const runsBefore = (await core.runs()).length
    const again = [ofx, csvC, csvA, csvB]
    for (const f of again) {
      await dropAndCheck(core, f, { newCount: 0, knownCount: f.entries.length, conflictCount: 0 }, `copie-${f.name}`)
    }
    expect(await snapshot(core)).toEqual(before)
    expect((await core.runs()).length).toBe(runsBefore + again.length)

    // ...and a restart on the same data and folder: identical, and no import runs for nothing.
    await core.close()
    core = await scenarioCore(place, clock)
    await sleep(TIMING.rescanMs + 2 * TIMING.settleMs)
    expect(await snapshot(core)).toEqual(before)
    expect((await core.runs()).length).toBe(runsBefore + again.length)

    // 4. Lifecycle. Dismiss the duplicate: it stays dismissed through an import and a restart.
    const duplicate = only(open, 'duplicate')
    const dismissed = await core.send('PATCH', routePath(ROUTES.alert, { id: duplicate.id }), { status: 'dismissed' }, AlertSchema)
    expect(dismissed).toMatchObject({ id: duplicate.id, status: 'dismissed' })
    expect(dismissed.dismissedAt).not.toBeNull()

    // The late statement brings the insurance payment (10 December): the missed alert resolves.
    const late = await dropAndCheck(core, s.late, expectedCounts([s.late], new Set(ledgerMain.map((e) => e.id)))[0] as (typeof counts)[0])
    expect(late?.newCount).toBe(2)
    transactions = await core.transactions(id)
    expect(pairs(transactions)).toEqual(pairs(ledgerAll))
    alerts = await core.alerts(id)
    const missed = only(open, 'missed')
    expect(alerts.find((a) => a.id === missed.id)).toMatchObject({ status: 'resolved' })
    expect(alerts.find((a) => a.id === missed.id)?.resolvedAt).not.toBeNull()
    expect(alerts.find((a) => a.id === duplicate.id)).toEqual(dismissed)
    expect(series('insurance').id).toBe((await core.recurring(id)).find((r) => r.merchantId === merchantOf.get('insurance'))?.id)
    expect((await core.recurring(id)).find((r) => r.id === series('insurance').id)).toMatchObject({
      state: 'active',
      lastDate: s.planted.latePayment.date,
      occurrences: 6,
      nextExpectedDate: '2027-01-05',
    })
    ;[account] = await core.accounts()
    expect(account?.balance).toEqual({ date: FR_TODAY, amountMinor: s.lateAnchor.amountMinor, anchorDate: s.lateAnchor.date, anchorSource: 'statement' })
    // The rest is as it was; the low balance is worked out again from the new balance.
    const lateSeries = s.series.map((d) => (d.payee === 'insurance' ? { ...d, state: 'active' as const, nextExpectedDate: '2027-01-05', lastDate: '2026-12-10' } : d))
    const forecastLate = expectedForecast({ rows: ledgerAll, series: lateSeries, isSpend, today: FR_TODAY, balanceToday: s.lateAnchor.amountMinor })
    open = byKind(alerts)
    expect([...open.keys()].sort()).toEqual(['duplicate', 'low-balance', 'price-change', 'unfamiliar'])
    expect(only(open, 'low-balance')).toMatchObject({ id: only(byKind(before.byAccount[0]?.alerts ?? []), 'low-balance').id, date: forecastLate.lowest.date, balanceMinor: forecastLate.lowest.balanceMinor })
    for (const kind of ['price-change', 'unfamiliar'] as const) {
      expect(only(open, kind), kind).toEqual(only(byKind(before.byAccount[0]?.alerts ?? []), kind))
    }

    // Restart: the dismissal holds.
    await core.close()
    core = await scenarioCore(place, clock)
    const afterLate = await snapshot(core)
    expect((await core.alerts(id)).find((a) => a.id === duplicate.id)).toEqual(dismissed)

    // One day later. What depends on the date alone moves with it: the projection, so the low
    // balance (its day and figure). Nothing else changes: the missed check is judged at the last
    // day of data, the duplicate and unfamiliar payments are within their 45 days, the series
    // keep their dates.
    const events = await openEvents(core.port, core.token)
    clock.setToday(addDays(FR_TODAY, 1))
    await events.until((e) => e.type === 'day.changed' && e.today === addDays(FR_TODAY, 1))
    events.ws.close()
    const nextDay = await snapshot(core)
    const fx = expectedForecast({ rows: ledgerAll, series: lateSeries, isSpend, today: addDays(FR_TODAY, 1), balanceToday: s.lateAnchor.amountMinor })
    const lowBefore = only(byKind(afterLate.byAccount[0]?.alerts ?? []), 'low-balance')
    const lowAfter = only(byKind(nextDay.byAccount[0]?.alerts ?? []), 'low-balance')
    expect(lowAfter).toMatchObject({ id: lowBefore.id, status: 'open', date: fx.lowest.date, balanceMinor: fx.lowest.balanceMinor })
    const withoutLow = (snap: typeof nextDay) => ({
      ...snap,
      accounts: snap.accounts.map((a) => ({ ...a, balance: a.balance === null ? null : { ...a.balance, date: 'any' } })),
      byAccount: snap.byAccount.map((b) => ({ ...b, account: { ...b.account, balance: null }, alerts: b.alerts.filter((a) => a.kind !== 'low-balance') })),
    })
    expect(withoutLow(nextDay)).toEqual(withoutLow(afterLate))
    expect(nextDay.accounts[0]?.balance).toEqual({ ...afterLate.accounts[0]?.balance, date: addDays(FR_TODAY, 1) })

    // 5. A broken statement and a file that is no statement, dropped together: the first goes to
    // Failed/ with its reason, the second stays where it is and is counted; the data is untouched.
    const runsNow = (await core.runs()).length
    writeFileSync(join(place.folder, 'releve_casse.ofx'), 'OFXHEADER:100\r\nDATA:OFXSGML\r\nVERSION:102\r\n\r\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>EUR<BANKTRANLIST><STMTTRN><TRNAMT>-12,')
    writeFileSync(join(place.folder, 'liste de courses.txt'), 'pain, lait, cafe\r\n')
    await waitFor('the broken file in Failed/', () => core.listing('Failed').includes('releve_casse.ofx'))
    await waitFor('the text file counted', async () => (await core.watch()).folders[0]?.ignored === 1)
    expect(core.listing('Failed')).toEqual(['releve_casse.ofx', 'releve_casse.ofx.reason.txt'])
    expect(readFileSync(join(place.folder, 'Failed', 'releve_casse.ofx.reason.txt'), 'utf8')).toMatch(/Code: [a-z-]+/)
    expect(core.listing()).toEqual(['Failed', 'Imported', 'liste de courses.txt'])
    const runs = await core.runs()
    expect(runs.length).toBe(runsNow + 1)
    expect(runs.find((r) => r.filename === 'releve_casse.ofx')).toMatchObject({ status: 'failed', newCount: 0 })
    await sleep(TIMING.rescanMs + 2 * TIMING.settleMs)
    expect(await snapshot(core)).toEqual(nextDay)
    expect(core.listing()).toEqual(['Failed', 'Imported', 'liste de courses.txt'])
  })

  // Defect D1, fixed: a statement with an account number used to land in a new account when the
  // same account was first imported from CSV exports, which carry no number. The OFX now goes to
  // the CSV account (its rows match the stored ones), or waits for the user to say which account.
  it('the OFX of an account first imported from its CSV exports lands in that account (D1)', async () => {
    const place = newPlace()
    const core = await scenarioCore(place, scenarioClock(FR_TODAY))
    const [csvA, csvB, csvC, ofx] = s.files as [(typeof s.files)[number], (typeof s.files)[number], (typeof s.files)[number], (typeof s.files)[number]]
    for (const [i, f] of [csvA, csvB, csvC].entries()) await dropAndCheck(core, f, counts[i] as (typeof counts)[0])
    const [csvAccount] = await core.accounts()
    const { outcome } = await core.drop(ofx)
    if (outcome === 'waiting') {
      const waiting = (await core.watch()).waiting.find((w) => w.name === ofx.name)
      expect(waiting?.result).toMatchObject({ status: 'needs-input', needs: ['account'], accountCandidates: [csvAccount?.id] })
      const res = await core.call('POST', routePath(ROUTES.watchWaitingImport, { id: waiting?.id as string }), { accountId: csvAccount?.id })
      expect((await core.json(res, 200, ImportResultSchema)).status).toBe('imported')
    }
    const accounts = await core.accounts()
    expect(accounts.map((a) => a.id)).toEqual([csvAccount?.id])
    expect(pairs(await core.transactions(csvAccount?.id))).toEqual(pairs(ledgerMain))
  })
})
