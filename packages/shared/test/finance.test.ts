import { describe, expect, it } from 'vitest'
import { AlertSchema, CategorySchema, TransactionSchema } from '../src/finance.js'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ts = '2026-12-10T08:00:00.000Z'

const base = {
  id: id(1),
  accountId: id(2),
  key: 'missed:netflix:2026-12-05',
  severity: 'warning',
  status: 'open',
  transactionIds: [],
  createdAt: ts,
  updatedAt: ts,
  dismissedAt: null,
  resolvedAt: null,
}

describe('CategorySchema', () => {
  it('is the lowercase list', () => {
    expect(CategorySchema.safeParse('groceries').success).toBe(true)
    expect(CategorySchema.safeParse('Groceries').success).toBe(false)
  })
})

describe('TransactionSchema', () => {
  it('rejects a fractional amount and a bad date', () => {
    const tx = {
      id: id(3),
      accountId: id(2),
      date: '2026-12-10',
      amountMinor: -1250,
      description: 'CB EXAMPLE SHOP 09/12',
      merchantId: null,
      category: 'other',
      categoryByUser: false,
      externalId: null,
      fingerprint: 'fp',
      source: 'file',
      importRunId: null,
      createdAt: ts,
    }
    expect(TransactionSchema.safeParse(tx).success).toBe(true)
    expect(TransactionSchema.safeParse({ ...tx, amountMinor: -12.5 }).success).toBe(false)
    expect(TransactionSchema.safeParse({ ...tx, date: '2026-02-30' }).success).toBe(false)
  })
})

describe('AlertSchema', () => {
  it('discriminates by kind and checks the data of each', () => {
    const missed = {
      ...base,
      kind: 'missed',
      merchantId: id(4),
      merchant: 'Example Stream',
      recurringId: id(5),
      amountMinor: -1599,
      currency: 'EUR',
      expectedDate: '2026-12-05',
      occurrences: 6,
    }
    expect(AlertSchema.parse(missed).kind).toBe('missed')
    expect(AlertSchema.safeParse({ ...missed, kind: 'duplicate' }).success).toBe(false)
    expect(AlertSchema.safeParse({ ...missed, kind: 'nope' }).success).toBe(false)
    expect(AlertSchema.safeParse({ ...base, kind: 'stale', lastDate: '2026-10-01', rhythmDays: 30 }).success).toBe(true)
  })
})
