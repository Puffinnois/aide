import type { CsvProfile } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import type { NewAlert } from '../../src/money/stores/index.js'
import { moneyStores, T0, T1, T2, uuid } from './helpers.js'

const HASH = 'a'.repeat(64)

function setup() {
  const s = moneyStores()
  const account = s.accounts.create({ name: 'Compte courant', currency: 'EUR', institution: 'Banque Exemple', externalId: 'FR00-TEST-0001' }, T0)
  return { ...s, account }
}

describe('AccountStore', () => {
  it('creates, finds by bank id, updates and counts', () => {
    const s = setup()
    expect(s.account).toMatchObject({ name: 'Compte courant', type: 'checking', currency: 'EUR', bankProfileId: null, createdAt: T0 })
    expect(s.accounts.findByExternalId('FR00-TEST-0001', 'Banque Exemple')?.id).toBe(s.account.id)
    expect(s.accounts.findByExternalId('FR00-TEST-0001')).toBeUndefined()
    const card = s.accounts.create({ name: 'Visa', currency: 'CAD', type: 'credit-card', externalId: 'XXXX0000' }, T0)
    expect(s.accounts.findByExternalId('XXXX0000')?.id).toBe(card.id)
    expect(s.accounts.update(s.account.id, { name: 'Joint' }, T1)).toMatchObject({ name: 'Joint', updatedAt: T1, createdAt: T0 })
    expect(s.accounts.update(uuid(), { name: 'x' }, T1)).toBeUndefined()
    expect(s.accounts.count()).toBe(2)
    expect(s.accounts.list().map((a) => a.name)).toEqual(['Joint', 'Visa'])
  })

  it('keeps whether a name was made up by an import, until the user gives one', () => {
    const s = setup()
    expect(s.account.nameIsDefault).toBe(false)
    const made = s.accounts.create({ name: 'Banque Exemple …4417', nameIsDefault: true, currency: 'EUR' }, T0)
    expect(made.nameIsDefault).toBe(true)
    expect(s.accounts.update(made.id, { type: 'savings' }, T1)?.nameIsDefault).toBe(true)
    expect(s.accounts.update(made.id, { name: 'Livret' }, T1)).toMatchObject({ name: 'Livret', nameIsDefault: false })
    expect(s.accounts.update(made.id, { nameIsDefault: true }, T2)).toMatchObject({ name: 'Livret', nameIsDefault: true })
  })
})

describe('TransactionStore', () => {
  it('inserts, filters and pages, newest first', () => {
    const s = setup()
    const add = (date: string, amountMinor: number, fingerprint: string) =>
      s.transactions.insert({ accountId: s.account.id, date, amountMinor, description: `TX ${fingerprint}`, fingerprint, source: 'file' }, T0)
    add('2026-11-01', -1000, 'a')
    add('2026-11-15', 250000, 'b')
    add('2026-12-01', -500, 'c')
    expect(s.transactions.list({ accountId: s.account.id }).map((t) => t.fingerprint)).toEqual(['c', 'b', 'a'])
    expect(s.transactions.list({ from: '2026-11-10', to: '2026-11-30' }).map((t) => t.fingerprint)).toEqual(['b'])
    expect(s.transactions.list({}, { limit: 1, offset: 1 }).map((t) => t.fingerprint)).toEqual(['b'])
    expect(s.transactions.count({ accountId: s.account.id })).toBe(3)
    expect(s.transactions.forAccount(s.account.id).map((t) => t.fingerprint)).toEqual(['a', 'b', 'c'])
    expect(s.transactions.span(s.account.id)).toEqual({ first: '2026-11-01', last: '2026-12-01' })
    expect(s.transactions.sumBetween(s.account.id, '2026-11-01', '2026-12-01')).toBe(249500)
    expect(s.transactions.findByFingerprint(s.account.id, 'b')?.amountMinor).toBe(250000)
    expect(s.transactions.get(uuid())).toBeUndefined()
  })

  it('reads an account for the analysis, oldest first, unvalidated', () => {
    const s = setup()
    const m = s.merchants.create({ key: 'exemple', name: 'Exemple' }, T0)
    const other = s.accounts.create({ name: 'Livret', currency: 'EUR' }, T0)
    s.transactions.insert({ accountId: s.account.id, date: '2026-11-02', amountMinor: -500, description: 'B', fingerprint: 'b', source: 'file', merchantId: m.id, category: 'dining' }, T0)
    s.transactions.insert({ accountId: s.account.id, date: '2026-11-01', amountMinor: -100, description: 'A', fingerprint: 'a', source: 'file' }, T0)
    s.transactions.insert({ accountId: other.id, date: '2026-11-01', amountMinor: 900, description: 'C', fingerprint: 'c', source: 'file' }, T0)
    const rows = s.transactions.forAnalysis(s.account.id)
    expect(rows.map(({ id: _id, ...r }) => r)).toEqual([
      { date: '2026-11-01', amountMinor: -100, description: 'A', merchantId: null, category: 'other' },
      { date: '2026-11-02', amountMinor: -500, description: 'B', merchantId: m.id, category: 'dining' },
    ])
    expect(s.merchants.summaries([m.id, m.id, uuid()])).toEqual([{ id: m.id, key: 'exemple', name: 'Exemple' }])
    expect(s.merchants.summaries([])).toEqual([])
  })

  it('rejects a known fingerprint and an unknown account', () => {
    const s = setup()
    const tx = { accountId: s.account.id, date: '2026-12-01', amountMinor: -1, description: 'X', fingerprint: 'f', source: 'file' as const }
    s.transactions.insert(tx, T0)
    expect(() => s.transactions.insert(tx, T0)).toThrow(/UNIQUE/)
    expect(() => s.transactions.insert({ ...tx, accountId: uuid(), fingerprint: 'g' }, T0)).toThrow(/FOREIGN KEY/)
  })

  it('finds every row with a bank id', () => {
    const s = setup()
    const base = { accountId: s.account.id, date: '2026-12-01', amountMinor: -1, description: 'X', source: 'file' as const }
    s.transactions.insert({ ...base, fingerprint: '1', externalId: 'FITID-1' }, T0)
    s.transactions.insert({ ...base, fingerprint: '2', externalId: 'FITID-1' }, T0)
    expect(s.transactions.findByExternalId(s.account.id, 'FITID-1')).toHaveLength(2)
  })

  it('leaves transactions the user categorised when the merchant is recategorised', () => {
    const s = setup()
    const m = s.merchants.create({ key: 'exemple marche', name: 'Exemple Marché', category: 'shopping' }, T0)
    const base = { accountId: s.account.id, date: '2026-12-01', amountMinor: -1, description: 'X', source: 'file' as const, merchantId: m.id }
    const a = s.transactions.insert({ ...base, fingerprint: '1', category: 'shopping' }, T0)
    const b = s.transactions.insert({ ...base, fingerprint: '2', category: 'shopping' }, T0)
    expect(s.transactions.setCategory(b.id, 'health')).toMatchObject({ category: 'health', categoryByUser: true })
    expect(s.transactions.applyMerchantCategory(m.id, 'groceries')).toBe(1)
    expect(s.transactions.get(a.id)?.category).toBe('groceries')
    expect(s.transactions.get(b.id)?.category).toBe('health')
  })
})

describe('BalanceAnchorStore', () => {
  it('keeps a re-imported figure once and replaces a typed-in one', () => {
    const s = setup()
    const anchor = { accountId: s.account.id, date: '2026-11-30', amountMinor: 123456, source: 'statement' as const }
    expect(s.anchors.add(anchor, T0).created).toBe(true)
    expect(s.anchors.add(anchor, T1).created).toBe(false)
    expect(s.anchors.add({ ...anchor, amountMinor: 120000 }, T1).created).toBe(true)
    s.anchors.setManual(s.account.id, '2026-12-05', 100, T0)
    s.anchors.setManual(s.account.id, '2026-12-05', 200, T1)
    expect(s.anchors.forAccount(s.account.id).map((a) => [a.date, a.source, a.amountMinor])).toEqual([
      ['2026-11-30', 'statement', 123456],
      ['2026-11-30', 'statement', 120000],
      ['2026-12-05', 'manual', 200],
    ])
  })
})

describe('ImportRunStore', () => {
  it('starts, finishes, and reports the accounts written to', () => {
    const s = setup()
    const run = s.importRuns.start({ source: 'watched-folder', filename: 'releve.ofx', fileHash: HASH }, T0)
    expect(run).toMatchObject({ status: 'running', finishedAt: null, accountIds: [], warnings: [] })
    s.transactions.insert(
      { accountId: s.account.id, date: '2026-12-01', amountMinor: -1, description: 'X', fingerprint: 'f', source: 'file', importRunId: run.id },
      T0,
    )
    const done = s.importRuns.finish(
      run.id,
      { status: 'succeeded', newCount: 1, format: 'ofx', warnings: [{ code: 'row-skipped', line: 12 }] },
      T1,
    )
    expect(done).toMatchObject({ status: 'succeeded', newCount: 1, format: 'ofx', finishedAt: T1, accountIds: [s.account.id] })
    expect(done?.warnings).toEqual([{ code: 'row-skipped', line: 12 }])
    expect(s.importRuns.findSucceededByHash(HASH)?.id).toBe(run.id)
  })

  it('records a failed run on its own and requires an error for it', () => {
    const s = setup()
    const failed = s.importRuns.record({ source: 'upload', filename: 'bad.csv' }, { status: 'failed', error: { code: 'unreadable' } }, T0, T1)
    expect(failed).toMatchObject({ status: 'failed', error: { code: 'unreadable' }, startedAt: T0, finishedAt: T1 })
    expect(() => s.importRuns.record({ source: 'upload' }, { status: 'failed' }, T0, T1)).toThrow(/CHECK/)
    expect(s.importRuns.list().map((r) => r.id)).toEqual([failed.id])
    expect(s.importRuns.findSucceededByHash(HASH)).toBeUndefined()
  })
})

describe('BankProfileStore', () => {
  const profile: CsvProfile = {
    version: 1,
    delimiter: ';',
    hasHeader: true,
    dateFormat: 'DD/MM/YYYY',
    decimalSeparator: ',',
    columns: { date: 'Date', description: ['Libellé'] },
    amount: { kind: 'debit-credit', debit: 'Débit', credit: 'Crédit' },
  }

  it('saves shipped and user profiles and matches them by header', () => {
    const s = setup()
    const shipped = s.bankProfiles.save(
      { id: 'fr/banque-exemple', name: 'Banque Exemple', origin: 'shipped', country: 'FR', headerSignature: 'date|libelle|debit|credit', profile },
      T0,
    )
    const user = s.bankProfiles.save({ name: 'Mine', origin: 'user', headerSignature: 'date|libelle|debit|credit', profile }, T1)
    expect(shipped).toMatchObject({ format: 'csv', country: 'FR', profile })
    expect(s.bankProfiles.findByHeaderSignature('date|libelle|debit|credit').map((p) => p.id)).toEqual([user.id, shipped.id])
    const again = s.bankProfiles.save({ id: 'fr/banque-exemple', name: 'Banque Exemple 2', origin: 'shipped', profile: { ...profile, delimiter: ',' } }, T2)
    expect(again).toMatchObject({ name: 'Banque Exemple 2', createdAt: T0, updatedAt: T2, profile: { delimiter: ',' } })
    expect(s.bankProfiles.list('shipped')).toHaveLength(1)
    s.accounts.update(s.account.id, { bankProfileId: user.id }, T1)
    expect(s.bankProfiles.delete(user.id)).toBe(true)
    expect(s.accounts.get(s.account.id)?.bankProfileId).toBeNull()
  })

  it('refuses a profile that does not fit the schema', () => {
    const s = setup()
    const bad = { ...profile, dateFormat: 'whenever' }
    expect(() => s.bankProfiles.save({ name: 'Bad', origin: 'user', profile: bad }, T0)).toThrow(/date format/)
    expect(s.bankProfiles.list()).toEqual([])
  })
})

describe('MerchantStore', () => {
  it('resolves by key or alias and merges two merchants', () => {
    const s = setup()
    const a = s.merchants.create({ key: 'exemple stream', name: 'Exemple Stream', category: 'subscriptions' }, T0)
    const b = s.merchants.create({ key: 'exemplestream com', name: 'EXEMPLESTREAM.COM' }, T0)
    s.merchants.addAlias(b.id, 'exmpl stream', T0)
    expect(a).toMatchObject({ category: 'subscriptions', categorySource: 'rule', aliases: [] })
    const tx = s.transactions.insert(
      { accountId: s.account.id, date: '2026-12-01', amountMinor: -1599, description: 'X', fingerprint: 'f', source: 'file', merchantId: b.id },
      T0,
    )
    const merged = s.merchants.merge(a.id, b.id, T1)
    expect(merged?.aliases).toEqual(['exemplestream com', 'exmpl stream'])
    expect(s.merchants.get(b.id)).toBeUndefined()
    expect(s.merchants.findByKey('exmpl stream')?.id).toBe(a.id)
    expect(s.merchants.findByKey('exemple stream')?.id).toBe(a.id)
    expect(s.merchants.findByKey('unknown')).toBeUndefined()
    expect(s.transactions.get(tx.id)?.merchantId).toBe(a.id)
    expect(() => s.merchants.create({ key: 'exmpl stream', name: 'X' }, T1)).toThrow(/already in use/)
  })

  it('records a user category', () => {
    const s = setup()
    const m = s.merchants.create({ key: 'k', name: 'K' }, T0)
    expect(m).toMatchObject({ category: null, categorySource: null })
    expect(s.merchants.setCategory(m.id, 'groceries', 'user', T1)).toMatchObject({ category: 'groceries', categorySource: 'user' })
    expect(s.merchants.update(m.id, { notes: 'the market on Saturdays' }, T1)?.notes).toBe('the market on Saturdays')
  })
})

describe('RecurringStore', () => {
  it('upserts by key and keeps a series the user ignored', () => {
    const s = setup()
    const m = s.merchants.create({ key: 'exemple stream', name: 'Exemple Stream' }, T0)
    const input = {
      accountId: s.account.id,
      key: 'monthly:exemple stream',
      merchantId: m.id,
      category: 'subscriptions' as const,
      cadence: 'monthly' as const,
      usualAmountMinor: -1599,
      lastAmountMinor: -1799,
      previousAmountMinor: -1599,
      firstDate: '2026-07-05',
      lastDate: '2026-12-05',
      nextExpectedDate: '2027-01-05',
      occurrences: 6,
      state: 'active' as const,
    }
    const r = s.recurring.upsert(input, T0)
    expect(r).toMatchObject({ merchantName: 'Exemple Stream', cadence: 'monthly', occurrences: 6 })
    s.recurring.setState(r.id, 'ignored', T1)
    const again = s.recurring.upsert({ ...input, occurrences: 7 }, T2)
    expect(again).toMatchObject({ id: r.id, occurrences: 7, state: 'ignored', createdAt: T0, updatedAt: T2 })
    expect(s.recurring.list({ accountId: s.account.id, states: ['active'] })).toEqual([])
    expect(s.recurring.list({ states: ['ignored'] })).toHaveLength(1)
  })
})

describe('AlertStore', () => {
  function missed(accountId: string, merchantId: string): NewAlert {
    return {
      accountId,
      kind: 'missed',
      key: 'missed:exemple stream:2026-12-05',
      severity: 'warning',
      transactionIds: [],
      suggestDueInDays: 1,
      merchantId,
      merchant: 'Exemple Stream',
      recurringId: uuid(),
      amountMinor: -1599,
      currency: 'EUR',
      expectedDate: '2026-12-05',
      occurrences: 6,
    }
  }

  it('stores the kind data and walks the lifecycle', () => {
    const s = setup()
    const m = s.merchants.create({ key: 'exemple stream', name: 'Exemple Stream' }, T0)
    const a = s.alerts.open(missed(s.account.id, m.id), T0)
    expect(a).toMatchObject({ kind: 'missed', status: 'open', amountMinor: -1599, suggestDueInDays: 1, dismissedAt: null })
    expect(() => s.alerts.open(missed(s.account.id, m.id), T0)).toThrow(/UNIQUE/)

    expect(s.alerts.dismiss(a.id, T1)).toMatchObject({ status: 'dismissed', dismissedAt: T1 })
    expect(s.alerts.findLive(s.account.id, a.key)?.id).toBe(a.id)
    expect(s.alerts.reopen(a.id, T1)).toMatchObject({ status: 'open', dismissedAt: null })
    expect(s.alerts.resolve(a.id, T2)).toMatchObject({ status: 'resolved', resolvedAt: T2 })
    expect(s.alerts.dismiss(a.id, T2)?.status).toBe('resolved')
    expect(s.alerts.findLive(s.account.id, a.key)).toBeUndefined()

    const back = s.alerts.open(missed(s.account.id, m.id), T2)
    expect(back.id).not.toBe(a.id)
    expect(s.alerts.list({ accountId: s.account.id, statuses: ['open', 'dismissed'] }).map((x) => x.id)).toEqual([back.id])
    expect(s.alerts.dismiss(uuid(), T2)).toBeUndefined()
  })

  it('refreshes the data without touching the status', () => {
    const s = setup()
    const low: NewAlert = {
      accountId: s.account.id,
      kind: 'low-balance',
      key: 'low-balance',
      severity: 'warning',
      transactionIds: [],
      date: '2026-12-20',
      balanceMinor: 5000,
      bufferMinor: 25000,
      currency: 'EUR',
    }
    const a = s.alerts.open(low, T0)
    s.alerts.dismiss(a.id, T1)
    const r = s.alerts.refresh(a.id, { ...low, balanceMinor: -100, severity: 'critical' }, T2)
    expect(r).toMatchObject({ status: 'dismissed', balanceMinor: -100, severity: 'critical', updatedAt: T2 })
  })

  it('filters by kind, and points alerts at another series without touching updated_at', () => {
    const s = setup()
    const m = s.merchants.create({ key: 'exemple stream', name: 'Exemple Stream' }, T0)
    const a = s.alerts.open(missed(s.account.id, m.id), T0)
    const from = a.kind === 'missed' ? a.recurringId : ''
    const to = uuid()
    const low = s.alerts.open(
      {
        accountId: s.account.id,
        kind: 'low-balance',
        key: 'low-balance',
        severity: 'warning',
        transactionIds: [],
        date: '2026-12-20',
        balanceMinor: 5000,
        bufferMinor: 25000,
        currency: 'EUR',
        cause: { label: 'Exemple Stream', amountMinor: -1599, recurringId: from },
      },
      T0,
    )
    expect(s.alerts.list({ kinds: ['missed'] }).map((x) => x.id)).toEqual([a.id])
    s.alerts.resolve(a.id, T1)
    expect(s.alerts.repointRecurring(s.account.id, from, to)).toBe(2)
    expect(s.alerts.get(a.id)).toMatchObject({ recurringId: to, status: 'resolved', updatedAt: T1 })
    expect(s.alerts.get(low.id)).toMatchObject({ cause: { recurringId: to }, updatedAt: T0 })
    expect(s.alerts.repointRecurring(s.account.id, from, to)).toBe(0)
  })

  it('orders by severity', () => {
    const s = setup()
    const base = { accountId: s.account.id, transactionIds: [] }
    s.alerts.open({ ...base, kind: 'stale', key: 's', severity: 'info', lastDate: '2026-10-01', rhythmDays: 30 }, T0)
    s.alerts.open(
      { ...base, kind: 'balance-gap', key: 'g', severity: 'critical', fromDate: '2026-10-01', toDate: '2026-11-01', differenceMinor: -4200, currency: 'EUR' },
      T0,
    )
    expect(s.alerts.list().map((a) => a.kind)).toEqual(['balance-gap', 'stale'])
  })
})
