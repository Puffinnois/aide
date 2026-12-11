// Stage 1 acceptance, Canada (plan task 9; spec §17 stage 1 "done when"): a chequing account
// exported as CSV in the RBC layout (two overlapping files) and then as QFX, and a credit card
// exported as two overlapping QFX statements, dropped one by one into the watched folder of a
// running core, oldest period first. Everything is checked through the HTTP API and the folder.
// The data and what it must produce are designed in test/fixtures/acceptance/canada.ts.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AlertSchema, ROUTES, routePath, type Alert, type Category, type Transaction } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { addDays, expectedCounts, expectedForecast, type Entry, type ScenarioFile } from '../fixtures/acceptance/common.js'
import {
  CA_BUFFER,
  CA_CARD_ACCTID,
  CA_CHEQUING_NUMBER,
  CA_PAY,
  CA_PAYEES,
  CA_TODAY,
  canadaScenario,
  CARD,
  CHEQUING,
  type CaPayee,
} from '../fixtures/acceptance/canada.js'
import { pairs, newPlace, scenarioClock, scenarioCore, sleep, snapshot, TIMING, waitFor, type ScenarioCore } from './acceptance-harness.js'
import { openEvents } from './api/helpers.js'

const TEST_MS = 60_000

const s = canadaScenario()
const counts = expectedCounts(s.files)
const ledger = (account: string, to = '2026-12-09') => s.ledger.of(account, '0000-00-00', to)

const categoryOf = (payee: string): Category => (CA_PAYEES[payee as CaPayee] ?? 'other') as Category
const isSpend = (e: Entry) => !['income', 'transfers'].includes(categoryOf(e.payee))

function payeeOf(account: string, t: { date: string; amountMinor: number }): string {
  const e = s.ledger.of(account).find((x) => x.date === t.date && x.amountMinor === t.amountMinor)
  if (e === undefined) expect.fail(`no ledger row for ${t.date} ${t.amountMinor}`)
  return e.payee
}

function merchantsByPayee(account: string, transactions: readonly Transaction[]): Map<string, string> {
  const ids = new Map<string, Set<string>>()
  for (const t of transactions) {
    const p = payeeOf(account, t)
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

async function dropAndCheck(core: ScenarioCore, file: ScenarioFile, expected: { newCount: number; knownCount: number; conflictCount: number }, name = file.name) {
  const { outcome, run } = await core.drop(file, name)
  expect(outcome).toBe('imported')
  expect(run).toMatchObject({ status: 'succeeded', source: 'watched-folder', format: name.endsWith('.csv') ? 'csv' : 'qfx', ...expected })
  expect(core.listing()).toEqual(['Imported'])
  expect(core.listing('Imported')).toContain(name)
  return run
}

describe('Canada: chequing as RBC CSV then QFX, a credit card as QFX, through the watched folder', { timeout: TEST_MS }, () => {
  it('produces the designed transactions, series and alerts, adds nothing on re-import or restart, and keeps the alert lifecycle', async () => {
    const place = newPlace()
    const clock = scenarioClock(CA_TODAY)
    let core = await scenarioCore(place, clock)
    // The buffer is in the display currency; these accounts are in CAD, so CAD it is.
    expect(await core.settings({ displayCurrency: 'CAD', safetyBufferMinor: CA_BUFFER })).toMatchObject({ displayCurrency: 'CAD', safetyBufferMinor: CA_BUFFER })

    // 1. The files, oldest period first.
    const [csv1, card1, csv2, card2, chequingQfx] = s.files as [ScenarioFile, ScenarioFile, ScenarioFile, ScenarioFile, ScenarioFile]
    // CSV 1 creates the chequing account from the account number on its rows, read with the shipped profile.
    const run1 = await dropAndCheck(core, csv1, counts[0] as (typeof counts)[0])
    expect(run1?.bankProfileId).toBe('ca/rbc')
    const chequing = (await core.accounts()).find((a) => a.externalId === CA_CHEQUING_NUMBER)
    expect(chequing).toMatchObject({ currency: 'CAD', type: 'checking', bankProfileId: 'ca/rbc', balance: null })
    const chqId = chequing?.id as string
    expect(await core.forecast(chqId)).toMatchObject({ forecast: null, notes: expect.arrayContaining([{ code: 'no-balance' }]) })
    // The card's first statement: a new credit-card account.
    await dropAndCheck(core, card1, counts[1] as (typeof counts)[0])
    const card = (await core.accounts()).find((a) => a.externalId === CA_CARD_ACCTID)
    expect(card).toMatchObject({ currency: 'CAD', type: 'credit-card' })
    const cardId = card?.id as string
    // Both end on 30 September: stale on 10 December, nothing else yet.
    for (const accountId of [chqId, cardId]) {
      expect((await core.alerts(accountId)).map((a) => [a.kind, a.status, a.kind === 'stale' && a.lastDate])).toEqual([['stale', 'open', '2026-09-30']])
    }
    // CSV 2 overlaps CSV 1 from 15 September, and holds both rows of 30 September where CSV 1 had
    // one: without transaction ids, the content and the occurrence index decide.
    expect(counts[2]?.knownCount).toBe(csv1.entries.filter((e) => e.date >= '2026-09-15').length)
    await dropAndCheck(core, csv2, counts[2] as (typeof counts)[0])
    // The card's second statement overlaps the first by a week (FITIDs).
    expect(counts[3]?.knownCount).toBe(card1.entries.filter((e) => e.date >= '2026-09-24').length)
    await dropAndCheck(core, card2, counts[3] as (typeof counts)[0])
    // The chequing QFX: the same account by its number, other wording, overlapping CSV 2 for November.
    expect(counts[4]?.knownCount).toBe(csv2.entries.filter((e) => e.date >= '2026-11-01').length)
    await dropAndCheck(core, chequingQfx, counts[4] as (typeof counts)[0])

    // 2. Accounts: two, with the statements' balances (the card's is what is owed, negative).
    const accounts = await core.accounts()
    expect(accounts).toHaveLength(2)
    expect(accounts.find((a) => a.id === chqId)).toMatchObject({
      currency: 'CAD',
      type: 'checking',
      externalId: CA_CHEQUING_NUMBER,
      balance: { date: CA_TODAY, amountMinor: s.anchors.chequing.amountMinor, anchorDate: s.anchors.chequing.date, anchorSource: 'statement' },
      transactionCount: ledger(CHEQUING).length,
    })
    expect(accounts.find((a) => a.id === cardId)).toMatchObject({
      currency: 'CAD',
      type: 'credit-card',
      externalId: CA_CARD_ACCTID,
      balance: { date: CA_TODAY, amountMinor: s.anchors.card.amountMinor, anchorDate: s.anchors.card.date, anchorSource: 'statement' },
      transactionCount: ledger(CARD).length,
    })
    expect(s.anchors.card.amountMinor).toBeLessThan(0)

    // Transactions: exactly the ledger, per account.
    const chqTx = await core.transactions(chqId)
    const cardTx = await core.transactions(cardId)
    expect(pairs(chqTx)).toEqual(pairs(ledger(CHEQUING)))
    expect(pairs(cardTx)).toEqual(pairs(ledger(CARD)))
    expect(chqTx.reduce((n, t) => n + t.amountMinor, 0)).toBe(ledger(CHEQUING).reduce((n, e) => n + e.amountMinor, 0))
    expect(cardTx.reduce((n, t) => n + t.amountMinor, 0)).toBe(ledger(CARD).reduce((n, e) => n + e.amountMinor, 0))
    for (const p of s.planted.identicalPairs) {
      expect(chqTx.filter((t) => t.date === p.date && t.amountMinor === p.amountMinor), `two genuine coffees on ${p.date}`).toHaveLength(2)
    }
    // An evening card purchase keeps its local date (the QFX writes 21:30 EST): checked by the pairs above.
    for (const t of chqTx) expect(t.category, `${t.date} ${t.description}`).toBe(categoryOf(payeeOf(CHEQUING, t)))
    for (const t of cardTx) expect(t.category, `${t.date} ${t.description}`).toBe(categoryOf(payeeOf(CARD, t)))

    // Merchants: one per payee in each account; the grocer is one merchant across both accounts and three wordings.
    const chqMerchants = merchantsByPayee(CHEQUING, chqTx)
    const cardMerchants = merchantsByPayee(CARD, cardTx)
    expect(chqMerchants.get('grocer')).toBe(cardMerchants.get('grocer'))
    for (const payee of ['payroll', 'rent', 'grocer']) {
      const texts = new Set(chqTx.filter((t) => payeeOf(CHEQUING, t) === payee).map((t) => t.description.split(' ').slice(0, 2).join(' ')))
      expect(texts.size, `${payee}: CSV and QFX wordings, one merchant`).toBeGreaterThan(1)
    }
    const merchants = await core.merchants()
    for (const [payee, merchantId] of [...chqMerchants, ...cardMerchants]) {
      expect(merchants.find((m) => m.id === merchantId)?.category, payee).toBe(CA_PAYEES[payee as CaPayee])
    }

    // Recurring: the designed series only. Card payments, e-transfers to friends, coffees and groceries form none.
    for (const [accountId, designed, merchantOf] of [
      [chqId, s.series.chequing, chqMerchants],
      [cardId, s.series.card, cardMerchants],
    ] as const) {
      const recurring = await core.recurring(accountId)
      expect(recurring).toHaveLength(designed.length)
      for (const d of designed) {
        expect(recurring.find((r) => r.merchantId === merchantOf.get(d.payee)), d.payee).toMatchObject({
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
    }
    const chqSeries = await core.recurring(chqId)
    const seriesId = (payee: string) => chqSeries.find((r) => r.merchantId === chqMerchants.get(payee))?.id

    // Alerts: chequing has the missed insurance and the phone's new price; the card its double
    // charge; each account's stale episode from step 1 is resolved. Nothing else, no low balance.
    const chqAlerts = await core.alerts(chqId)
    const cardAlerts = await core.alerts(cardId)
    for (const list of [chqAlerts, cardAlerts]) expect(list.filter((a) => a.status === 'resolved').map((a) => a.kind)).toEqual(['stale'])
    const chqOpen = byKind(chqAlerts)
    const cardOpen = byKind(cardAlerts)
    expect([...chqOpen.keys()].sort()).toEqual(['missed', 'price-change'])
    expect([...cardOpen.keys()].sort()).toEqual(['duplicate'])
    const insurance = chqTx.filter((t) => payeeOf(CHEQUING, t) === 'insurance').sort((a, b) => (a.date < b.date ? -1 : 1))
    expect(only(chqOpen, 'missed')).toMatchObject({
      status: 'open',
      merchantId: chqMerchants.get('insurance'),
      recurringId: seriesId('insurance'),
      amountMinor: s.planted.missed.amountMinor,
      expectedDate: s.planted.missed.expectedDate,
      occurrences: s.planted.missed.occurrences,
      currency: 'CAD',
      transactionIds: [insurance[insurance.length - 1]?.id],
    })
    expect(only(chqOpen, 'price-change')).toMatchObject({
      status: 'open',
      merchantId: chqMerchants.get('phone'),
      recurringId: seriesId('phone'),
      amountMinor: s.planted.priceChange.amountMinor,
      previousMinor: s.planted.priceChange.previousMinor,
      date: s.planted.priceChange.date,
    })
    expect(only(cardOpen, 'duplicate')).toMatchObject({
      status: 'open',
      merchantId: cardMerchants.get('resto'),
      amountMinor: s.planted.duplicate.amountMinor,
      date: s.planted.duplicate.date,
      count: 2,
    })
    // Two charges the same day: the alert names both, in either order.
    expect([...only(cardOpen, 'duplicate').transactionIds].sort()).toEqual(
      cardTx.filter((t) => t.date === s.planted.duplicate.date && t.amountMinor === s.planted.duplicate.amountMinor).map((t) => t.id).sort(),
    )

    // Forecast: chequing projects, well above the buffer; the card has none, and says why.
    const fx = expectedForecast({ rows: ledger(CHEQUING), series: s.series.chequing, isSpend, today: CA_TODAY, balanceToday: s.anchors.chequing.amountMinor })
    expect(fx.lowest.balanceMinor).toBeGreaterThan(CA_BUFFER * 4)
    const chqForecast = await core.forecast(chqId)
    expect(chqForecast.notes).toEqual([])
    expect(chqForecast.forecast?.lowest).toMatchObject({ date: fx.lowest.date, balanceMinor: fx.lowest.balanceMinor })
    expect(await core.forecast(cardId)).toMatchObject({ forecast: null, notes: [{ code: 'credit-card' }] })

    // Monthly estimate: committed charges once a month, pay every other week (26 a year).
    const chqEstimate = (await core.estimate(chqId)).estimate
    expect(chqEstimate.lines.reduce((n, l) => n + l.fixedMinor, 0)).toBe(s.series.chequing.filter((d) => d.usualAmountMinor < 0).reduce((n, d) => n - d.usualAmountMinor, 0))
    expect(chqEstimate.incomeMinor).toBe(Math.floor((2 * CA_PAY * 26 + 12) / 24))
    const cardEstimate = (await core.estimate(cardId)).estimate
    expect(cardEstimate.lines.reduce((n, l) => n + l.fixedMinor, 0)).toBe(-(s.series.card[0]?.usualAmountMinor as number))
    expect(cardEstimate.incomeMinor).toBe(0)

    // 3. Every file again under new names, in another order: nothing new, nothing changed; then a restart.
    const before = await snapshot(core)
    const runsBefore = (await core.runs()).length
    const again = [chequingQfx, card2, csv2, card1, csv1]
    for (const f of again) await dropAndCheck(core, f, { newCount: 0, knownCount: f.entries.length, conflictCount: 0 }, `copy-${f.name}`)
    expect(await snapshot(core)).toEqual(before)
    await core.close()
    core = await scenarioCore(place, clock)
    await sleep(TIMING.rescanMs + 2 * TIMING.settleMs)
    expect(await snapshot(core)).toEqual(before)
    expect((await core.runs()).length).toBe(runsBefore + again.length)

    // 4. Lifecycle: dismiss the price change; the late statement brings the insurance payment.
    const priceChange = only(chqOpen, 'price-change')
    const dismissed = await core.send('PATCH', routePath(ROUTES.alert, { id: priceChange.id }), { status: 'dismissed' }, AlertSchema)
    expect(dismissed).toMatchObject({ status: 'dismissed' })
    const known = new Set(s.ledger.entries.filter((e) => e.date <= '2026-12-09').map((e) => e.id))
    const late = await dropAndCheck(core, s.late, expectedCounts([s.late], known)[0] as (typeof counts)[0])
    expect(late?.newCount).toBe(2)
    expect(pairs(await core.transactions(chqId))).toEqual(pairs(ledger(CHEQUING, '2026-12-10')))
    const afterLate = await core.alerts(chqId)
    expect(afterLate.find((a) => a.id === only(chqOpen, 'missed').id)).toMatchObject({ status: 'resolved' })
    expect(afterLate.find((a) => a.id === priceChange.id)).toEqual(dismissed)
    expect([...byKind(afterLate).keys()]).toEqual(['price-change'])
    expect((await core.recurring(chqId)).find((r) => r.id === seriesId('insurance'))).toMatchObject({ state: 'active', lastDate: '2026-12-10', occurrences: 6, nextExpectedDate: '2027-01-02' })
    expect((await core.accounts()).find((a) => a.id === chqId)?.balance).toMatchObject({ amountMinor: s.anchors.lateChequing.amountMinor, anchorDate: '2026-12-10' })
    // The card was not touched.
    expect((await core.alerts(cardId)).sort((a, b) => (a.id < b.id ? -1 : 1))).toEqual(before.byAccount.find((b) => b.account.id === cardId)?.alerts)

    // Restart: the dismissal holds.
    await core.close()
    core = await scenarioCore(place, clock)
    const settled = await snapshot(core)
    expect((await core.alerts(chqId)).find((a) => a.id === priceChange.id)).toEqual(dismissed)

    // One day later: no alert here depends on the date alone (no low balance, nothing stale),
    // so no stored record changes; only the balances' "as of" date moves.
    const events = await openEvents(core.port, core.token)
    clock.setToday(addDays(CA_TODAY, 1))
    await events.until((e) => e.type === 'day.changed' && e.today === addDays(CA_TODAY, 1))
    events.ws.close()
    const nextDay = await snapshot(core)
    const asOf = (snap: typeof nextDay) => ({
      ...snap,
      accounts: snap.accounts.map((a) => ({ ...a, balance: a.balance === null ? null : { ...a.balance, date: 'any' } })),
      byAccount: snap.byAccount.map((b) => ({ ...b, account: { ...b.account, balance: b.account.balance === null ? null : { ...b.account.balance, date: 'any' } } })),
    })
    expect(asOf(nextDay)).toEqual(asOf(settled))
    expect(nextDay.accounts.map((a) => a.balance?.date)).toEqual([addDays(CA_TODAY, 1), addDays(CA_TODAY, 1)])

    // 5. A broken statement and a photo: Failed/ with the reason, and left alone and counted.
    writeFileSync(join(place.folder, 'Visa_4510_broken.qfx'), 'OFXHEADER:100\r\nDATA:OFXSGML\r\n<OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CURDEF>CAD<BANKTRANLIST><STMTTRN><TRNAMT>-4')
    writeFileSync(join(place.folder, 'receipt.jpg'), new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]))
    await waitFor('the broken file in Failed/', () => core.listing('Failed').includes('Visa_4510_broken.qfx'))
    await waitFor('the photo counted', async () => (await core.watch()).folders[0]?.ignored === 1)
    expect(core.listing('Failed')).toEqual(['Visa_4510_broken.qfx', 'Visa_4510_broken.qfx.reason.txt'])
    expect(readFileSync(join(place.folder, 'Failed', 'Visa_4510_broken.qfx.reason.txt'), 'utf8')).toMatch(/Code: [a-z-]+/)
    await sleep(TIMING.rescanMs + 2 * TIMING.settleMs)
    expect(core.listing()).toEqual(['Failed', 'Imported', 'receipt.jpg'])
    expect(await snapshot(core)).toEqual(nextDay)
  })
})
