import { describe, expect, it } from 'vitest'
import {
  AlertQuerySchema,
  CsvPreviewRequestSchema,
  CsvPreviewResultSchema,
  EventSchema,
  ImportAnswersSchema,
  ImportSettingsPatchSchema,
  ImportUploadOptionsSchema,
  ROUTES,
  routePath,
  TransactionQuerySchema,
} from '../src/index.js'

const ID = '0b0e5c8e-6a3f-4f43-9d55-7d6b2a1f4c11'

describe('query schemas', () => {
  it('read strings into numbers, lists and booleans', () => {
    expect(TransactionQuerySchema.parse({ limit: '20', offset: '40', minAmount: '-5000', q: ' café ' })).toEqual({ limit: 20, offset: 40, minAmount: -5000, q: 'café' })
    expect(AlertQuerySchema.parse({ status: 'open,dismissed', kind: 'missed' })).toEqual({ status: ['open', 'dismissed'], kind: ['missed'] })
  })

  it.each([{ colour: 'red' }, { limit: '-1' }, { limit: '1001' }, { minAmount: '1.5' }, { from: '2026-02-30' }, { accountId: 'x' }, { q: '' }])(
    'refuse %j',
    (query) => expect(TransactionQuerySchema.safeParse(query).success).toBe(false),
  )

  it('refuse an unknown value in a list', () => {
    expect(AlertQuerySchema.safeParse({ status: 'open,gone' }).success).toBe(false)
  })
})

describe('import answers and upload options', () => {
  it('are strict and keep exclusive choices apart', () => {
    expect(ImportAnswersSchema.safeParse({ currency: 'EUR', dateOrder: 'day-first' }).success).toBe(true)
    expect(ImportAnswersSchema.safeParse({ currency: 'EUR', extra: 1 }).success).toBe(false)
    expect(ImportAnswersSchema.safeParse({ accountId: ID, newAccount: { name: 'A' } }).success).toBe(false)
    expect(ImportAnswersSchema.safeParse({ profileId: 'fr/example-bank' }).success).toBe(true)
    expect(ImportAnswersSchema.safeParse({ profileId: '../etc' }).success).toBe(false)
    expect(ImportUploadOptionsSchema.safeParse({ filename: 'x'.repeat(256) }).success).toBe(false)
  })

  it('a CSV preview request takes a valid profile and nothing else', () => {
    const profile = {
      version: 1,
      hasHeader: true,
      dateFormat: 'DD/MM/YYYY',
      decimalSeparator: ',',
      columns: { date: 'Date', description: ['Libellé'] },
      amount: { kind: 'signed', column: 'Montant', expenses: 'negative' },
    }
    expect(CsvPreviewRequestSchema.safeParse({ profile }).success).toBe(true)
    expect(CsvPreviewRequestSchema.safeParse({ profile, currency: 'EUR' }).success).toBe(true)
    expect(CsvPreviewRequestSchema.safeParse({ profile, currency: 'eur' }).success).toBe(false)
    expect(CsvPreviewRequestSchema.safeParse({ profile, answers: {} }).success).toBe(false)
    expect(CsvPreviewRequestSchema.safeParse({ profile: { ...profile, dateFormat: 'nonsense' } }).success).toBe(false)
    expect(CsvPreviewResultSchema.safeParse({ status: 'failed', error: { code: 'csv-header-not-found' } }).success).toBe(true)
    expect(CsvPreviewResultSchema.safeParse({ status: 'imported' }).success).toBe(false)
  })

  it('import settings patches are strict and not empty', () => {
    expect(ImportSettingsPatchSchema.safeParse({}).success).toBe(false)
    expect(ImportSettingsPatchSchema.safeParse({ folder: null }).success).toBe(true)
    expect(ImportSettingsPatchSchema.safeParse({ watch: true, other: 1 }).success).toBe(false)
  })
})

describe('routes and events', () => {
  it('fill parameters, keeping a shipped profile id whole', () => {
    expect(routePath(ROUTES.account, { id: ID })).toBe(`/v1/accounts/${ID}`)
    expect(routePath(ROUTES.bankProfile, { id: 'fr/example-bank' })).toBe('/v1/bank-profiles/fr/example-bank')
    expect(routePath(ROUTES.account, { id: 'a/b c' })).toBe('/v1/accounts/a%2Fb%20c')
    expect(() => routePath(ROUTES.account, {})).toThrow(RangeError)
    expect(ROUTES.estimate).toBe('/v1/estimate')
  })

  it('accept the money events', () => {
    for (const event of [
      { type: 'accounts.changed', accountIds: [ID] },
      { type: 'day.changed', today: '2026-12-10' },
      { type: 'rates.changed', source: 'ecb', date: '2026-12-11' },
      { type: 'watch.changed', watch: { state: 'off', folders: [], waiting: [] } },
      {
        type: 'import.finished',
        import: { source: 'upload', filename: null, status: 'needs-input', runId: null, format: 'qif', accountIds: [], newCount: 0, knownCount: 0, conflictCount: 0, needs: ['currency'], errorCode: null },
      },
    ]) {
      expect(EventSchema.safeParse(event).success, event.type).toBe(true)
    }
    expect(EventSchema.safeParse({ type: 'accounts.changed', accountIds: ['x'] }).success).toBe(false)
    expect(EventSchema.safeParse({ type: 'rates.changed', source: 'elsewhere', date: '2026-12-11' }).success).toBe(false)
  })
})
