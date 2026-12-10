// Sample bank feed. Everything downstream (recurring detection, alerts,
// forecast, budget) is computed from this list, so replacing it with a real
// feed — same Txn shape — is the only change a bank connection needs.
import type { Category, Txn } from './types'
import { addDays, addMonths, iso, startOfToday } from './dates'

export const SAMPLE_BALANCE = 1560.18

function rng(seed: number) {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Fixed {
  merchant: string
  category: Category
  amount: number
  /** Days from today to the nearest occurrence (negative = already happened). */
  offset: number
  jitter?: number
  skipLatest?: boolean
  latestAmount?: number
}

const FIXED: Fixed[] = [
  { merchant: 'Northwind Labs Payroll', category: 'Income', amount: 3150, offset: 3 },
  { merchant: 'Belmont Property Mgmt', category: 'Rent', amount: -1180, offset: 1 },
  { merchant: 'Metro Transit Pass', category: 'Transport', amount: -86, offset: 1 },
  { merchant: 'Hydro Power', category: 'Utilities', amount: -74, offset: -9, jitter: 3 },
  { merchant: 'Fibra Internet', category: 'Utilities', amount: -39.99, offset: -12 },
  { merchant: 'Koa Mobile', category: 'Utilities', amount: -19.99, offset: 6 },
  { merchant: 'Aegis Insurance', category: 'Insurance', amount: -46.2, offset: -4, skipLatest: true },
  { merchant: 'Pulse Fitness', category: 'Subscriptions', amount: -34.9, offset: -20 },
  { merchant: 'Streamly', category: 'Subscriptions', amount: -13.49, offset: -6, latestAmount: -15.99 },
  { merchant: 'Tonal Music', category: 'Subscriptions', amount: -10.99, offset: 10 },
  { merchant: 'Nimbus Cloud 200GB', category: 'Subscriptions', amount: -2.99, offset: -15 },
]

const VARIABLE: { category: Category; p: number; min: number; max: number; merchants: string[] }[] = [
  { category: 'Groceries', p: 0.33, min: 24, max: 86, merchants: ['Greenleaf Market', 'Marché Central', 'Corner Grocer'] },
  { category: 'Dining', p: 0.22, min: 9, max: 48, merchants: ['Bistro Lumen', 'Kumo Ramen', 'Café Alba', 'Taco Verde'] },
  { category: 'Transport', p: 0.08, min: 11, max: 38, merchants: ['Glide Rides', 'Station Fuel'] },
  { category: 'Shopping', p: 0.06, min: 20, max: 135, merchants: ['Atelier Nord', 'Volt Electronics', 'Paper & Co'] },
  { category: 'Other', p: 0.04, min: 8, max: 60, merchants: ['City Pharmacy', 'Postal Service'] },
]

export function sampleTransactions(): Txn[] {
  const today = startOfToday()
  const rand = rng(20261130)
  const out: Omit<Txn, 'id'>[] = []

  for (const f of FIXED) {
    const anchor = addDays(today, f.offset)
    for (let k = f.offset > 0 ? 1 : 0; k <= 6; k++) {
      const latest = k === 0
      if (latest && f.skipLatest) continue
      let amount = latest && f.latestAmount ? f.latestAmount : f.amount
      if (f.jitter) amount += Math.round((rand() - 0.5) * 2 * f.jitter * 100) / 100
      out.push({ date: iso(addMonths(anchor, -k)), merchant: f.merchant, category: f.category, amount })
    }
  }

  for (let d = 185; d >= 0; d--) {
    const date = iso(addDays(today, -d))
    for (const v of VARIABLE) {
      if (rand() < v.p) {
        const amount = -Math.round((v.min + rand() * (v.max - v.min)) * 100) / 100
        const merchant = v.merchants[Math.floor(rand() * v.merchants.length)]
        out.push({ date, merchant, category: v.category, amount })
      }
    }
  }

  // Things the assistant should catch.
  out.push({ date: iso(addDays(today, -2)), merchant: 'CRYPTOVLT*ONLINE VILNIUS', category: 'Other', amount: -249 })
  out.push({ date: iso(addDays(today, -1)), merchant: 'Maison Sora', category: 'Dining', amount: -54.9 })
  out.push({ date: iso(addDays(today, -1)), merchant: 'Maison Sora', category: 'Dining', amount: -54.9 })

  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return out.map((t, i) => ({ ...t, id: `t${i}` }))
}
