import { addDays, addMonths, type Category } from '@aide/shared'
import { expect, it } from 'vitest'
import { analyseAccount } from '../../../src/money/analysis/index.js'
import { T0 } from '../helpers.js'
import { world } from './helpers.js'

const SPEND: readonly Category[] = ['groceries', 'dining', 'shopping', 'health', 'other', 'transport']

it('loads, analyses and reconciles 20,000 transactions quickly, and the repeat run writes nothing', () => {
  const w = world({ buffer: 50000 })
  const today = '2026-12-10'
  // A seeded spread of payments at 400 shops over three years, plus rent, pay and a subscription.
  let seed = 7
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
  const shops = Array.from({ length: 400 }, (_, i) => w.merchant(`Shop ${i}`).id)
  const landlord = w.merchant('Bailleur Exemple').id
  const payroll = w.merchant('Acme Paie').id
  w.db.transaction(() => {
    for (let i = 0; i < 20000; i++) {
      const shop = Math.floor(rand() * 400)
      w.transactions.add(
        {
          accountId: w.account.id,
          date: addDays(today, -Math.floor(rand() * 1100)),
          amountMinor: -(300 + Math.floor(rand() * 12000)),
          description: `Shop ${shop}`,
          fingerprint: `p${i}`,
          source: 'file',
          merchantId: shops[shop] as string,
          category: SPEND[shop % SPEND.length] as Category,
        },
        T0,
      )
    }
    for (let i = 0; i < 36; i++) {
      const base = { accountId: w.account.id, source: 'file' as const }
      w.transactions.add({ ...base, date: addMonths('2026-12-01', -i), amountMinor: -95000, description: 'Bailleur', fingerprint: `r${i}`, merchantId: landlord, category: 'rent' }, T0)
      w.transactions.add({ ...base, date: addMonths('2026-11-28', -i), amountMinor: 250000, description: 'Paie', fingerprint: `s${i}`, merchantId: payroll, category: 'income' }, T0)
    }
  })()
  w.statement(today, 300000)

  let start = performance.now()
  const first = w.run(today)
  const firstMs = performance.now() - start
  start = performance.now()
  const second = w.run(today)
  const secondMs = performance.now() - start
  expect(first.changed).toBe(true)
  expect(second.changed).toBe(false)

  // The analysis alone, on the same input, for comparison.
  const input = {
    account: w.account,
    transactions: w.transactions.forAnalysis(w.account.id),
    anchors: w.anchors.forAccount(w.account.id),
    merchants: w.merchants.summaries(w.transactions.forAnalysis(w.account.id).flatMap((t) => (t.merchantId === null ? [] : [t.merchantId]))),
    existingRecurring: w.recurring.list({ accountId: w.account.id }),
    settings: { safetyBufferMinor: 50000 },
    today,
  }
  start = performance.now()
  analyseAccount(input)
  const analysisMs = performance.now() - start
  // Generous bounds for slow CI machines. On a laptop: first run about 200 ms (two passes and
  // the writes), repeat about 85 ms, the analysis alone about 60 ms of it.
  expect(secondMs).toBeLessThan(analysisMs + 1000)
  expect(firstMs).toBeLessThan(20_000)
})
