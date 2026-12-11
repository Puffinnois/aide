import type { CsvProfile } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { StatementImporter } from '../../../src/money/import/index.js'
import { TransactionStore, type NewTransaction } from '../../../src/money/stores/index.js'
import { fixture } from '../parsers/helpers.js'
import { caCsv, counts, imported, ofx, setup, unknownCsv, type OfxRow } from './helpers.js'

// One account's November, as an OFX export with bank ids words it...
const NOVEMBER_OFX: OfxRow[] = [
  { date: '2026-11-02', amount: '-4.20', name: 'CB BOULANGERIE FICTI', memo: 'CB BOULANGERIE FICTIVE 01/11', fitid: 'N01' },
  { date: '2026-11-05', amount: '2150.00', name: 'VIR EMPLOYEUR EXEMPLE', memo: 'SALAIRE NOVEMBRE', fitid: 'N02' },
  { date: '2026-11-05', amount: '-12.50', name: 'CB CAFE DE LA GARE', fitid: 'N03' },
  { date: '2026-11-15', amount: '-85.30', name: 'PRLV EDF EXEMPLE', fitid: 'N04' },
  { date: '2026-11-15', amount: '-4.20', name: 'CB BOULANGERIE FICTI', memo: 'CB BOULANGERIE FICTIVE 14/11', fitid: 'N05' },
  { date: '2026-11-28', amount: '-750.00', name: 'PRLV LOYER RESIDENCE', fitid: 'N06' },
]
// ...and as the same bank's CSV export words it, one card payment dated a day later (operation
// against booking date).
const NOVEMBER_CSV = [
  { date: '2026-11-02', label: 'CARTE X1234 01/11 BOULANGERIE FICTIVE', amount: '-4,20' },
  { date: '2026-11-05', label: 'VIREMENT EN VOTRE FAVEUR EMPLOYEUR EXEMPLE SARL', amount: '2150,00' },
  { date: '2026-11-06', label: 'CARTE X1234 05/11 CAFE DE LA GARE', amount: '-12,50' },
  { date: '2026-11-15', label: 'PRELEVEMENT EDF EXEMPLE', amount: '-85,30' },
  { date: '2026-11-15', label: 'CARTE X1234 14/11 BOULANGERIE FICTIVE', amount: '-4,20' },
  { date: '2026-11-28', label: 'PRELEVEMENT LOYER RESIDENCE ETE', amount: '-750,00' },
]

describe('importStatement: re-import and overlap', () => {
  it('imports an OFX file, then adds nothing when the same file comes again', () => {
    const t = setup()
    const file = fixture('ofx/fr-banque-fictive-1252.ofx')
    const first = imported(t.run(file, { filename: 'releve.ofx' }))
    expect(first.run.status).toBe('succeeded')
    expect(first.run.filename).toBe('releve.ofx')
    expect(first.run.fileHash).toMatch(/^[0-9a-f]{64}$/)
    // Two statements, two accounts (multi-statement file), with their balances.
    expect(first.accounts).toHaveLength(2)
    expect(first.accounts.map((a) => [a.created, a.newCount, a.anchorsAdded])).toEqual([[true, 6, 1], [true, 1, 1]])
    const accounts = t.accounts.list()
    expect(accounts.map((a) => [a.type, a.currency, a.institution, a.externalId]).sort()).toEqual([
      ['checking', 'EUR', 'Banque Fictive', '00000123456'],
      ['savings', 'EUR', 'Banque Fictive', '00000654321'],
    ])
    expect(accounts.every((a) => !a.name.includes('00000123456'))).toBe(true)
    expect(t.transactions.count()).toBe(7)
    const merchants = t.merchants.list().length
    expect(merchants).toBeGreaterThan(0)

    const again = imported(t.run(file, { filename: 'releve.ofx' }))
    expect(counts(again)).toEqual([0, 7, 0])
    expect(again.accounts.every((a) => !a.created && a.anchorsAdded === 0)).toBe(true)
    expect(t.transactions.count()).toBe(7)
    expect(t.accounts.count()).toBe(2)
    expect(t.merchants.list()).toHaveLength(merchants)
    expect(t.importRuns.list()).toHaveLength(2)
  })

  it('adds nothing twice from overlapping OFX exports', () => {
    const t = setup()
    const a = ofx({ org: 'Banque Fictive', statements: [{ acctId: '111', currency: 'EUR', rows: NOVEMBER_OFX.slice(0, 4) }] })
    const b = ofx({ org: 'Banque Fictive', statements: [{ acctId: '111', currency: 'EUR', rows: NOVEMBER_OFX.slice(2) }] })
    expect(counts(t.run(a))).toEqual([4, 0, 0])
    expect(counts(t.run(b))).toEqual([2, 2, 0])
    expect(t.transactions.count()).toBe(6)
  })

  it('adds nothing twice from overlapping CSV exports without ids, and keeps identical payments of one day', () => {
    const t = setup()
    const coffee = { date: '2026-11-20', label: 'CARTE X1234 20/11 CAFE DE LA GARE', amount: '-2,10' }
    const rows = [...NOVEMBER_CSV.slice(0, 3), coffee, coffee, ...NOVEMBER_CSV.slice(3)]
    expect(counts(t.run(caCsv(rows.slice(0, 5))))).toEqual([5, 0, 0])
    expect(counts(t.run(caCsv(rows.slice(2))))).toEqual([3, 3, 0])
    expect(t.transactions.count({ from: '2026-11-20', to: '2026-11-20' })).toBe(2)
    expect(counts(t.run(caCsv(rows)))).toEqual([0, 8, 0])
    expect(t.transactions.count()).toBe(8)
  })

  it('counts identical rows of a day when an export holds only part of that day, in either order', () => {
    const coffee = { date: '2026-11-20', label: 'CARTE CAFE DE LA GARE', amount: '-2,10' }
    const bread = { date: '2026-11-20', label: 'CARTE BOULANGERIE', amount: '-1,10' }
    const before = { date: '2026-11-19', label: 'CARTE LIBRAIRIE', amount: '-15,00' }
    const after = { date: '2026-11-21', label: 'CARTE PRESSE', amount: '-3,00' }
    // The whole of the 20th has two coffees and a loaf; the later export starts part way into
    // the 20th and holds only the second coffee.
    const full = caCsv([before, coffee, bread, coffee])
    const partial = caCsv([coffee, after])

    const forward = setup()
    expect(counts(forward.run(full))).toEqual([4, 0, 0])
    expect(counts(forward.run(partial))).toEqual([1, 1, 0])
    expect(forward.transactions.count()).toBe(5)

    const backward = setup()
    expect(counts(backward.run(partial))).toEqual([2, 0, 0])
    expect(counts(backward.run(full))).toEqual([3, 1, 0])
    expect(backward.transactions.count()).toBe(5)
    expect(backward.transactions.count({ from: '2026-11-20', to: '2026-11-20' })).toBe(3)
  })

  it('reports a known bank id with another amount or date as a conflict and leaves the stored row alone', () => {
    const t = setup()
    const rows = NOVEMBER_OFX.slice(0, 3)
    t.run(ofx({ org: 'Banque Fictive', statements: [{ acctId: '111', currency: 'EUR', rows }] }))
    const changed = [{ ...rows[0], amount: '-4.40' } as OfxRow, { ...rows[1], date: '2026-11-06' } as OfxRow, rows[2] as OfxRow]
    const result = imported(t.run(ofx({ org: 'Banque Fictive', statements: [{ acctId: '111', currency: 'EUR', rows: changed }] })))
    expect(counts(result)).toEqual([0, 1, 2])
    expect(result.conflicts.map((c) => [c.externalId, c.existing, c.incoming])).toEqual([
      ['N01', { date: '2026-11-02', amountMinor: -420 }, { date: '2026-11-02', amountMinor: -440 }],
      ['N02', { date: '2026-11-05', amountMinor: 215000 }, { date: '2026-11-06', amountMinor: 215000 }],
    ])
    expect(result.warnings.filter((w) => w.code === 'external-id-conflict')).toHaveLength(2)
    expect(t.transactions.get(result.conflicts[0]?.transactionId as string)?.amountMinor).toBe(-420)
    expect(t.transactions.count()).toBe(3)
  })

  it('imports every row of a file that gives every row the same bank id, and re-imports it cleanly', () => {
    const t = setup()
    const file = fixture('ofx/fr-caisse-fictive-repeated-fitid.ofx')
    const first = imported(t.run(file))
    expect(counts(first)).toEqual([5, 0, 0])
    expect(first.warnings.filter((w) => w.code === 'duplicate-external-id').length).toBeGreaterThan(0)
    expect(t.transactions.count({ from: '2026-11-02', to: '2026-11-02' })).toBe(2)
    expect(counts(t.run(file))).toEqual([0, 5, 0])
    // A one-row export of the same account, with the same id: not an identity either, so not a conflict.
    const one = ofx({ statements: [{ bankId: '99998', acctId: '04000000001', currency: 'EUR', rows: [{ date: '2026-12-04', amount: '-9.99', name: 'CB KIOSQUE', fitid: '0000000' }] }] })
    expect(counts(t.run(one))).toEqual([1, 0, 0])
    expect(counts(t.run(file))).toEqual([0, 5, 0])
    expect(t.transactions.count()).toBe(6)
  })
})

describe('importStatement: bank ids that change or repeat', () => {
  // A bank that gives the export day's rows temporary ids, and its final ids in the next export.
  const july = ofx({
    org: 'Banque Fictive',
    statements: [{
      acctId: '999', currency: 'EUR', balance: { amount: '1000.00', date: '2026-08-02' },
      rows: [
        { date: '2026-07-30', amount: '-20.00', name: 'CB LIBRAIRIE', fitid: '20260730AB01' },
        { date: '2026-08-02', amount: '-4.20', name: 'CB BOULANGERIE', fitid: 'TMP 01' },
        { date: '2026-08-02', amount: '-31.15', name: 'CB SUPERMARCHE', fitid: 'TMP 02' },
      ],
    }],
  })
  const august = ofx({
    org: 'Banque Fictive',
    statements: [{
      acctId: '999', currency: 'EUR', balance: { amount: '900.00', date: '2026-08-28' },
      rows: [
        { date: '2026-08-02', amount: '-4.20', name: 'CB BOULANGERIE', fitid: '20260802AB01' },
        { date: '2026-08-02', amount: '-31.15', name: 'CB SUPERMARCHE 01/08 PARIS', fitid: '20260802AB02' },
        { date: '2026-08-10', amount: '-44.65', name: 'CB PHARMACIE', fitid: '20260810AB01' },
      ],
    }],
  })

  it('matches rows of the export day whose ids were temporary, in either order', () => {
    const forward = setup()
    expect(counts(forward.run(july))).toEqual([3, 0, 0])
    expect(counts(forward.run(august))).toEqual([1, 2, 0])
    expect(forward.transactions.count()).toBe(4)
    expect(counts(forward.run(july))).toEqual([0, 3, 0])
    expect(counts(forward.run(august))).toEqual([0, 3, 0])

    const backward = setup()
    expect(counts(backward.run(august))).toEqual([3, 0, 0])
    expect(counts(backward.run(july))).toEqual([1, 2, 0])
    expect(backward.transactions.count()).toBe(4)
  })

  it('imports a row whose id the bank reused for another transaction, with a warning, and re-imports both cleanly', () => {
    const t = setup()
    const a = ofx({ statements: [{ acctId: '321', currency: 'EUR', rows: [{ date: '2026-06-20', amount: '-10.00', name: 'CB KIOSQUE', fitid: 'R1' }] }] })
    const b = ofx({ statements: [{ acctId: '321', currency: 'EUR', rows: [{ date: '2026-06-27', amount: '-55.00', name: 'CB GARAGE', fitid: 'R1' }] }] })
    expect(counts(t.run(a))).toEqual([1, 0, 0])
    const second = imported(t.run(b))
    expect(counts(second)).toEqual([1, 0, 0])
    expect(second.warnings.map((w) => w.code)).toContain('external-id-reused')
    expect(counts(t.run(a))).toEqual([0, 1, 0])
    expect(counts(t.run(b))).toEqual([0, 1, 0])
    expect(t.transactions.count()).toBe(2)
  })
})

describe('importStatement: the same transactions from another format', () => {
  const csvAccount = '00000000001'

  it('OFX with ids, then the CSV of the same period without ids, adds nothing', () => {
    const t = setup()
    const first = imported(t.run(ofx({ org: 'Banque Fictive', statements: [{ acctId: csvAccount, currency: 'EUR', rows: NOVEMBER_OFX }] })))
    expect(first.run.newCount).toBe(6)
    const second = imported(t.run(caCsv(NOVEMBER_CSV, csvAccount)))
    // The CSV names the account number but no bank: it is the OFX file's account.
    expect(second.accounts.map((a) => a.created)).toEqual([false])
    // The CSV names no bank, so there is nothing to tell the user.
    expect(second.warnings.map((w) => w.code)).not.toContain('account-matched-other-bank')
    expect(counts(second)).toEqual([0, 6, 0])
    expect(t.transactions.count()).toBe(6)
    expect(counts(t.run(caCsv(NOVEMBER_CSV, csvAccount)))).toEqual([0, 6, 0])
    expect(counts(t.run(ofx({ org: 'Banque Fictive', statements: [{ acctId: csvAccount, currency: 'EUR', rows: NOVEMBER_OFX }] })))).toEqual([0, 6, 0])
  })

  it('the CSV first, then the OFX of the same period, adds nothing', () => {
    const t = setup()
    expect(counts(t.run(caCsv(NOVEMBER_CSV, csvAccount)))).toEqual([6, 0, 0])
    const second = imported(t.run(ofx({ org: 'Banque Fictive', statements: [{ acctId: csvAccount, currency: 'EUR', rows: NOVEMBER_OFX }] })))
    expect(counts(second)).toEqual([0, 6, 0])
    expect(t.accounts.count()).toBe(1)
    expect(counts(t.run(ofx({ org: 'Banque Fictive', statements: [{ acctId: csvAccount, currency: 'EUR', rows: NOVEMBER_OFX }] })))).toEqual([0, 6, 0])
    expect(t.transactions.count()).toBe(6)
  })

  it('adds the one genuinely new payment of the same amount, in either order', () => {
    const extraOfx: OfxRow = { date: '2026-11-15', amount: '-4.20', name: 'CB KIOSQUE PRESSE', fitid: 'N07' }
    const extraCsv = { date: '2026-11-15', label: 'CARTE X1234 14/11 KIOSQUE PRESSE', amount: '-4,20' }

    const a = setup()
    a.run(ofx({ org: 'Banque Fictive', statements: [{ acctId: csvAccount, currency: 'EUR', rows: NOVEMBER_OFX }] }))
    expect(counts(a.run(caCsv([...NOVEMBER_CSV, extraCsv], csvAccount)))).toEqual([1, 6, 0])
    expect(a.transactions.count()).toBe(7)
    // The new row is the kiosk, not one of the two bakery payments of that day.
    const added = a.transactions.list({ from: '2026-11-15', to: '2026-11-15' }).filter((x) => x.externalId === null)
    expect(added.map((x) => x.description)).toEqual([extraCsv.label])

    const b = setup()
    b.run(caCsv(NOVEMBER_CSV, csvAccount))
    expect(counts(b.run(ofx({ org: 'Banque Fictive', statements: [{ acctId: csvAccount, currency: 'EUR', rows: [...NOVEMBER_OFX, extraOfx] }] })))).toEqual([1, 6, 0])
    expect(b.transactions.count()).toBe(7)
  })

  it('never pairs two different bank ids of one format, even with the same date and amount', () => {
    const t = setup()
    const row: OfxRow = { date: '2026-11-15', amount: '-4.20', name: 'CB BOULANGERIE', fitid: 'A1' }
    t.run(ofx({ statements: [{ acctId: '222', currency: 'EUR', rows: [row] }] }))
    expect(counts(t.run(ofx({ statements: [{ acctId: '222', currency: 'EUR', rows: [{ ...row, fitid: 'A2' }] }] })))).toEqual([1, 0, 0])
  })
})

describe('importStatement: accounts', () => {
  it('matches the account when one export path gives the bank name and another the bank code', () => {
    const t = setup()
    t.run(ofx({ org: 'Banque Fictive', statements: [{ bankId: '99999', acctId: '333', currency: 'EUR', rows: NOVEMBER_OFX.slice(0, 2) }] }))
    const second = imported(t.run(ofx({ statements: [{ bankId: '99999', acctId: '333', currency: 'EUR', rows: NOVEMBER_OFX.slice(1, 3) }] })))
    expect(t.accounts.count()).toBe(1)
    // Both bank names came from statement files and differ: worth a word.
    expect(second.warnings.map((w) => w.code)).toContain('account-matched-other-bank')
    expect(counts(second)).toEqual([1, 1, 0])
  })

  it('refuses a file in another currency than its account, writing nothing but a failed run', () => {
    const t = setup()
    t.run(ofx({ org: 'Banque Fictive', statements: [{ acctId: '444', currency: 'EUR', rows: NOVEMBER_OFX.slice(0, 2) }] }))
    const result = t.run(ofx({ org: 'Banque Fictive', statements: [{ acctId: '444', currency: 'CAD', rows: NOVEMBER_OFX.slice(2, 4) }] }))
    expect(result.status).toBe('failed')
    if (result.status !== 'failed') return
    expect(result.error.code).toBe('currency-mismatch')
    expect(result.run.status).toBe('failed')
    expect(t.transactions.count()).toBe(2)
  })

  it('matches a masked card number to the account with the full number, and only one', () => {
    const t = setup()
    t.run(ofx({ statements: [{ type: 'CC', acctId: '4970000012345678', currency: 'CAD', rows: [{ date: '2026-11-03', amount: '-20.00', name: 'GROCERY', fitid: 'C1' }] }] }))
    const masked = imported(t.run(ofx({ statements: [{ type: 'CC', acctId: '************5678', currency: 'CAD', rows: [{ date: '2026-11-04', amount: '-30.00', name: 'GAS', fitid: 'C2' }] }] })))
    expect(masked.accounts[0]?.created).toBe(false)
    expect(masked.warnings.map((w) => w.code)).toContain('account-matched-masked-number')
    expect(t.accounts.list()[0]?.type).toBe('credit-card')
    // Three visible digits are not enough.
    const short = imported(t.run(ofx({ statements: [{ type: 'CC', acctId: '*************678', currency: 'CAD', rows: [] }] })))
    expect(short.accounts[0]?.created).toBe(true)
  })

  it('refuses a file naming another account than the one the caller chose; an account without a number takes the file\'s', () => {
    const t = setup()
    t.run(ofx({ statements: [{ acctId: '555', currency: 'EUR', rows: NOVEMBER_OFX.slice(0, 1) }] }))
    const other = t.accounts.create({ name: 'Livret', currency: 'EUR' }, '2026-12-10T08:00:00.000Z')
    const mismatch = t.run(ofx({ statements: [{ acctId: '555', currency: 'EUR', rows: NOVEMBER_OFX.slice(1, 2) }] }), { accountId: other.id })
    expect(mismatch.status === 'failed' && mismatch.error.code).toBe('account-mismatch')
    const learn = imported(t.run(ofx({ statements: [{ acctId: '666', currency: 'EUR', rows: NOVEMBER_OFX.slice(1, 2) }] }), { accountId: other.id }))
    expect(learn.accounts[0]?.accountId).toBe(other.id)
    expect(t.accounts.get(other.id)?.externalId).toBe('666')
    expect(imported(t.run(ofx({ statements: [{ acctId: '666', currency: 'EUR', rows: NOVEMBER_OFX.slice(1, 3) }] }))).accounts[0]?.accountId).toBe(other.id)
  })

  it('asks which account a CSV without a number goes to, then remembers it through the profile', () => {
    const t = setup()
    const rows = [{ date: '2026-11-20', label: 'CARTE LIBRAIRIE', amount: '-15,00' }]
    // No account in this currency yet: one is created, named after the bank.
    const first = imported(t.run(caCsv(rows, '')))
    expect(first.accounts[0]?.created).toBe(true)
    const created = t.accounts.get(first.accounts[0]?.accountId as string)
    expect(created?.name).toBe('Crédit Agricole')
    expect(created?.nameIsDefault).toBe(true)
    expect(created?.bankProfileId).toBe('fr/credit-agricole')
    // Later files of that profile go to the one account bound to it.
    expect(imported(t.run(caCsv([...rows, { date: '2026-11-21', label: 'CARTE PRESSE', amount: '-3,00' }], ''))).accounts[0]?.accountId).toBe(created?.id)

    // A second EUR account bound to the same profile: the importer can no longer tell.
    const other = t.accounts.create({ name: 'Joint', currency: 'EUR', bankProfileId: 'fr/credit-agricole' }, '2026-12-10T08:00:00.000Z')
    const december = caCsv([{ date: '2026-12-01', label: 'CARTE MARCHE', amount: '-9,00' }], '')
    const ask = t.run(december)
    expect(ask.status).toBe('needs-input')
    if (ask.status !== 'needs-input') return
    expect(ask.needs).toEqual(['account'])
    expect(ask.accountCandidates.sort()).toEqual([created?.id, other.id].sort())
    const runs = t.importRuns.list().length
    expect(counts(t.run(december, { accountId: other.id }))).toEqual([1, 0, 0])
    expect(t.importRuns.list()).toHaveLength(runs + 1)
    // The very same file again goes where it went last time, without asking.
    const again = imported(t.run(december))
    expect(again.accounts[0]?.accountId).toBe(other.id)
    expect(counts(again)).toEqual([0, 1, 0])
    // Even when that last time added nothing.
    expect(imported(t.run(december)).accounts[0]?.accountId).toBe(other.id)
  })

  it('sends a QIF file dropped twice to the same account without asking again', () => {
    const t = setup()
    const file = fixture('qif/us-month-first.qif')
    const first = imported(t.run(file, { currency: 'USD' }))
    t.accounts.create({ name: 'Other USD', currency: 'USD' }, '2026-12-10T08:00:00.000Z')
    const second = imported(t.run(file, { currency: 'USD' }))
    expect(second.accounts[0]?.accountId).toBe(first.accounts[0]?.accountId)
    expect(second.run.newCount).toBe(0)
    // Once that account is gone, the question comes back.
    t.accounts.delete(first.accounts[0]?.accountId as string)
    expect(t.run(file, { currency: 'USD' }).status).toBe('needs-input')
  })
})

describe('importStatement: what the user must say', () => {
  const profile: CsvProfile = {
    version: 1,
    delimiter: ';',
    hasHeader: true,
    dateFormat: 'DD/MM/YYYY',
    decimalSeparator: ',',
    columns: { date: 'Jour', description: ['Texte'] },
    amount: { kind: 'signed', column: 'Valeur', expenses: 'negative' },
  }
  const rows = [
    { date: '2026-11-13', label: 'MARCHE EXEMPLE', amount: '-23,40' },
    { date: '2026-11-25', label: 'SALAIRE EXEMPLE', amount: '1800,00' },
  ]

  it('needs a profile for an unknown CSV, imports once it is confirmed, then reads the next file silently', () => {
    const t = setup()
    const file = unknownCsv(rows)
    const first = t.run(file, { filename: 'export.csv' })
    expect(first.status).toBe('needs-profile')
    if (first.status !== 'needs-profile') return
    expect(first.run.status).toBe('needs-profile')
    expect(first.inference.preview.rows.length).toBe(2)
    expect(t.transactions.count()).toBe(0)
    expect(t.accounts.count()).toBe(0)

    // The user confirms the proposal, here with a currency the file does not give.
    const confirmed = t.run(file, { filename: 'export.csv', profile: { profile: first.inference.profile, name: 'Ma banque' }, currency: 'EUR' })
    const result = imported(confirmed)
    expect(counts(result)).toEqual([2, 0, 0])
    const saved = t.bankProfiles.get(result.bankProfileId as string)
    expect(saved?.origin).toBe('user')
    expect(saved?.name).toBe('Ma banque')
    expect(saved?.headerSignature).toBe('jour|texte|valeur')
    const account = t.accounts.get(result.accounts[0]?.accountId as string)
    expect(account?.bankProfileId).toBe(saved?.id)

    // The next export from that bank: matched by its header, account and currency from the binding.
    const next = imported(t.run(unknownCsv([...rows, { date: '2026-11-28', label: 'PHARMACIE EXEMPLE', amount: '-8,90' }])))
    expect(counts(next)).toEqual([1, 2, 0])
    expect(next.bankProfileId).toBe(saved?.id)
    expect(t.accounts.count()).toBe(1)
  })

  it('remembers a suggested profile the user picked for a layout variant', () => {
    const t = setup()
    const file = fixture('csv/fr-credit-agricole-variant.csv')
    const first = t.run(file)
    expect(first.status).toBe('needs-profile')
    if (first.status !== 'needs-profile') return
    expect(first.suggestions).toContain('fr/credit-agricole')
    const picked = imported(t.run(file, { profileId: 'fr/credit-agricole' }))
    expect(picked.run.newCount).toBeGreaterThan(0)
    const copy = t.bankProfiles.get(picked.bankProfileId as string)
    expect(copy?.origin).toBe('user')
    expect(copy?.name).toBe('Crédit Agricole')
    const again = imported(t.run(file))
    expect(again.bankProfileId).toBe(copy?.id)
    expect(again.run.newCount).toBe(0)
  })

  it('saves no profile when the confirmed import fails', () => {
    const t = setup()
    const result = t.run(unknownCsv(rows), { profile: { profile: { ...profile, columns: { ...profile.columns, date: 'Absent' } } }, currency: 'EUR' })
    expect(result.status).toBe('failed')
    expect(t.bankProfiles.list('user')).toHaveLength(0)
  })

  it('needs a currency for QIF, and a date order when its dates read both ways', () => {
    const t = setup()
    const us = t.run(fixture('qif/us-month-first.qif'))
    expect(us.status === 'needs-input' && us.needs).toEqual(['currency'])
    const ambiguous = fixture('qif/ambiguous-dates.qif')
    const both = t.run(ambiguous)
    expect(both.status === 'needs-input' && both.needs).toEqual(['currency', 'date-order'])
    const order = t.run(ambiguous, { currency: 'EUR' })
    expect(order.status === 'needs-input' && order.needs).toEqual(['date-order'])
    expect(t.importRuns.list()).toHaveLength(0)
    const done = imported(t.run(ambiguous, { currency: 'EUR', dateOrder: 'day-first' }))
    expect(done.run.newCount).toBeGreaterThan(0)
    expect(t.transactions.list({}).some((x) => x.date === '2026-04-03')).toBe(true)
    expect(imported(t.run(fixture('qif/us-month-first.qif'), { currency: 'USD' })).accounts[0]?.currency).toBe('USD')
  })

  it('takes the currency of the caller\'s account', () => {
    const t = setup()
    const account = t.accounts.create({ name: 'Chèques', currency: 'CAD' }, '2026-12-10T08:00:00.000Z')
    const result = imported(t.run(fixture('qif/us-month-first.qif'), { accountId: account.id }))
    expect(result.accounts[0]?.accountId).toBe(account.id)
  })

  it('fails without writing a run for nothing it can read', () => {
    const t = setup()
    const result = t.run(new TextEncoder().encode('just some words\n'))
    expect(result.status).toBe('failed')
    if (result.status !== 'failed') return
    expect(result.error.code).toBe('format-unknown')
    expect(result.run.status).toBe('failed')
  })
})

describe('importStatement: atomicity', () => {
  class FailingTransactions extends TransactionStore {
    calls = 0
    constructor(
      db: ConstructorParameters<typeof TransactionStore>[0],
      private readonly failAt: number,
    ) {
      super(db)
    }

    override add(input: NewTransaction, now: string): string {
      if (++this.calls === this.failAt) throw new Error('disk full (injected)')
      return super.add(input, now)
    }
  }

  it('leaves no transaction, anchor, merchant, account or profile behind when an insert fails part way', () => {
    const base = setup()
    const failing = new FailingTransactions(base.db, 3)
    const stores = { ...base, transactions: failing }
    const importer = new StatementImporter(base.db, { stores })
    const before = { merchants: base.merchants.list().length, profiles: base.bankProfiles.list().length }
    const result = importer.import(fixture('ofx/fr-banque-fictive-1252.ofx'), { source: 'watched-folder', now: '2026-12-10T09:00:00.000Z' })
    expect(failing.calls).toBe(3)
    expect(result.status).toBe('failed')
    if (result.status !== 'failed') return
    expect(result.error).toEqual({ code: 'import-failed', detail: 'disk full (injected)' })
    expect(result.run.status).toBe('failed')
    expect(result.run.format).toBe('ofx')
    expect(base.transactions.count()).toBe(0)
    expect(base.accounts.count()).toBe(0)
    expect(base.db.prepare('SELECT count(*) FROM balance_anchors').pluck().get()).toBe(0)
    expect(base.merchants.list()).toHaveLength(before.merchants)
    expect(base.importRuns.list()).toHaveLength(1)

    // Also for a confirmed CSV profile: it is not saved.
    const csvFailing = new FailingTransactions(base.db, 1)
    const csvImporter = new StatementImporter(base.db, { stores: { ...base, transactions: csvFailing } })
    const profile: CsvProfile = {
      version: 1, delimiter: ';', hasHeader: true, dateFormat: 'DD/MM/YYYY', decimalSeparator: ',',
      columns: { date: 'Jour', description: ['Texte'] }, amount: { kind: 'signed', column: 'Valeur', expenses: 'negative' },
    }
    const csv = csvImporter.import(unknownCsv([{ date: '2026-11-13', label: 'MARCHE', amount: '-1,00' }]), {
      source: 'upload', now: '2026-12-10T09:00:01.000Z', profile: { profile }, currency: 'EUR',
    })
    expect(csv.status).toBe('failed')
    expect(base.bankProfiles.list()).toHaveLength(before.profiles)
    expect(base.accounts.count()).toBe(0)

    // The same files with working stores import normally.
    expect(imported(base.importer.import(fixture('ofx/fr-banque-fictive-1252.ofx'), { source: 'upload', now: '2026-12-10T09:00:02.000Z' })).run.newCount).toBe(7)
  })
})

describe('importStatement: other formats and limits', () => {
  it('imports both statements of a CAMT.053 file with their opening and closing balances', () => {
    const t = setup()
    const result = imported(t.run(fixture('camt/camt053-v02-two-statements.xml')))
    expect(result.run.format).toBe('camt053')
    expect(result.accounts.reduce((n, a) => n + a.anchorsAdded, 0)).toBeGreaterThanOrEqual(2)
    expect(counts(t.run(fixture('camt/camt053-v02-two-statements.xml')))[0]).toBe(0)
  })

  it('keeps parser warnings on the run, capped', () => {
    const t = setup()
    const rows: OfxRow[] = []
    for (let i = 0; i < 700; i++) rows.push({ date: '2026-11-02', amount: 'abc', name: 'BAD ROW' })
    rows.push({ date: '2026-11-03', amount: '-1.00', name: 'GOOD ROW', fitid: 'G1' })
    const result = imported(t.run(ofx({ statements: [{ acctId: '777', currency: 'EUR', rows }] })))
    expect(result.run.newCount).toBe(1)
    expect(result.run.warnings).toHaveLength(501)
    expect(result.run.warnings.at(-1)?.code).toBe('warnings-truncated')
  })

  it('imports 5,000 rows quickly, and re-imports them as known', () => {
    const t = setup()
    const rows: OfxRow[] = []
    for (let i = 0; i < 5000; i++) {
      const day = String(1 + (i % 28)).padStart(2, '0')
      const month = String(1 + Math.floor(i / 28 / 1) % 12).padStart(2, '0')
      rows.push({ date: `2026-${month}-${day}`, amount: `-${1 + (i % 50)}.${String(i % 100).padStart(2, '0')}`, name: `CB MARCHAND ${i % 300}`, fitid: `P${i}` })
    }
    const file = ofx({ statements: [{ acctId: '888', currency: 'EUR', rows }] })
    let start = performance.now()
    expect(counts(t.run(file))).toEqual([5000, 0, 0])
    const first = performance.now() - start
    start = performance.now()
    expect(counts(t.run(file))).toEqual([0, 5000, 0])
    const second = performance.now() - start
    expect(first).toBeLessThan(15_000)
    expect(second).toBeLessThan(15_000)
  })
})

describe('importStatement: an empty statement without an account number', () => {
  it('creates no account, and the same file again asks nothing', () => {
    const t = setup()
    const empty = ofx({ statements: [{ currency: 'EUR', rows: [] }] })
    const first = imported(t.run(empty))
    expect(first.accounts).toEqual([])
    expect(first.warnings).toContainEqual({ code: 'statement-empty-skipped', detail: '1' })
    expect(t.accounts.count()).toBe(0)

    // With two accounts of that currency, a statement without a number would need a choice.
    t.accounts.create({ name: 'A', currency: 'EUR' }, '2026-12-10T08:00:00.000Z')
    t.accounts.create({ name: 'B', currency: 'EUR' }, '2026-12-10T08:00:00.000Z')
    const again = imported(t.run(empty))
    expect(again.run).toMatchObject({ newCount: 0, knownCount: 0 })
    expect(t.accounts.count()).toBe(2)
  })

  it('still imports the other statements of the file', () => {
    const t = setup()
    const file = ofx({
      statements: [
        { currency: 'EUR', rows: [] },
        { acctId: '777', currency: 'EUR', rows: [{ date: '2026-11-02', amount: '-4.20', name: 'CB BOULANGERIE', fitid: 'E1' }] },
      ],
    })
    const result = imported(t.run(file))
    expect(result.accounts).toHaveLength(1)
    expect(result.run.newCount).toBe(1)
  })
})

describe('importStatement: a numbered statement of an account first imported without a number', () => {
  const NUMBER = '04000000777'
  const csvAccount = (t: ReturnType<typeof setup>) => {
    const r = imported(t.run(caCsv(NOVEMBER_CSV, '')))
    expect(r.accounts[0]?.created).toBe(true)
    return t.accounts.get(r.accounts[0]?.accountId as string)
  }
  const statement = (rows: OfxRow[], acctId = NUMBER, currency = 'EUR') => ofx({ org: 'Banque Fictive', statements: [{ acctId, currency, rows }] })

  it('lands in the account its rows match, which learns the number; later files of either format follow', () => {
    const t = setup()
    const account = csvAccount(t)
    expect(account?.externalId).toBeNull()
    const result = imported(t.run(statement(NOVEMBER_OFX)))
    expect(result.accounts.map((a) => [a.accountId, a.created])).toEqual([[account?.id, false]])
    expect(counts(result)).toEqual([0, 6, 0])
    expect(result.warnings).toEqual(expect.arrayContaining([{ code: 'account-number-learned' }, { code: 'account-matched-by-content', detail: '6 of 6 rows' }]))
    // The account keeps the bank name its profile gave it.
    expect(t.accounts.get(account?.id as string)).toMatchObject({ externalId: NUMBER, institution: 'Crédit Agricole', bankProfileId: 'fr/credit-agricole' })
    expect(t.accounts.count()).toBe(1)
    // December: the OFX by its number, the CSV by its profile, nothing asked, nothing doubled.
    const dec: OfxRow = { date: '2026-12-02', amount: '-9.00', name: 'CB MARCHE', fitid: 'D01' }
    const byNumber = imported(t.run(statement([...NOVEMBER_OFX.slice(3), dec])))
    expect(counts(byNumber)).toEqual([1, 3, 0])
    expect(byNumber.warnings.map((w) => w.code)).not.toContain('account-matched-by-content')
    expect(counts(t.run(caCsv([...NOVEMBER_CSV.slice(4), { date: '2026-12-02', label: 'CARTE X1234 01/12 MARCHE', amount: '-9,00' }], '')))).toEqual([0, 3, 0])
    expect(t.accounts.count()).toBe(1)
    expect(t.transactions.count()).toBe(7)
  })

  it('asks when the rows overlap too little, then the answer sticks: re-dropping the file imports silently', () => {
    const t = setup()
    const account = csvAccount(t)
    const file = statement(NOVEMBER_OFX.slice(1, 4))
    const ask = t.run(file)
    expect(ask).toMatchObject({ status: 'needs-input', needs: ['account'], accountCandidates: [account?.id] })
    expect(t.importRuns.list().filter((r) => r.format === 'ofx')).toHaveLength(0)
    // The watcher's waiting file, answered with the account.
    const answered = imported(t.run(file, { source: 'watched-folder', accountId: account?.id as string }))
    expect(answered.accounts[0]?.accountId).toBe(account?.id)
    expect(counts(answered)).toEqual([0, 3, 0])
    expect(t.accounts.get(account?.id as string)?.externalId).toBe(NUMBER)
    const again = imported(t.run(file, { source: 'watched-folder' }))
    expect(again.accounts[0]?.accountId).toBe(account?.id)
    expect(counts(again)).toEqual([0, 3, 0])
    expect(t.accounts.count()).toBe(1)
  })

  it('asks for an unrelated account of the same currency; a new account keeps the number and is never asked about again', () => {
    const t = setup()
    const account = csvAccount(t)
    const december: OfxRow[] = [
      { date: '2026-12-03', amount: '-61.00', name: 'CB GARAGE', fitid: 'G01' },
      { date: '2026-12-04', amount: '-7.50', name: 'CB KIOSQUE', fitid: 'G02' },
    ]
    const file = statement(december, '55500011')
    expect(t.run(file)).toMatchObject({ status: 'needs-input', needs: ['account'], accountCandidates: [account?.id] })
    const answered = imported(t.run(file, { newAccount: { name: 'Livret' } }))
    expect(answered.accounts[0]?.created).toBe(true)
    const created = t.accounts.get(answered.accounts[0]?.accountId as string)
    expect(created).toMatchObject({ name: 'Livret', externalId: '55500011', currency: 'EUR' })
    expect(counts(t.run(file))).toEqual([0, 2, 0])
    expect(imported(t.run(statement([...december, { date: '2026-12-09', amount: '-3.00', name: 'CB PRESSE', fitid: 'G03' }], '55500011'))).accounts[0]?.accountId).toBe(created?.id)
    expect(t.accounts.count()).toBe(2)
    expect(t.accounts.get(account?.id as string)?.externalId).toBeNull()
  })

  it('does not choose between two accounts its rows both match', () => {
    const t = setup()
    const a = csvAccount(t)
    const b = t.accounts.create({ name: 'Copie', currency: 'EUR' }, '2026-12-10T08:00:00.000Z')
    expect(counts(t.run(caCsv(NOVEMBER_CSV, ''), { accountId: b.id }))).toEqual([6, 0, 0])
    const ask = t.run(statement(NOVEMBER_OFX))
    expect(ask.status).toBe('needs-input')
    if (ask.status !== 'needs-input') return
    expect(ask.accountCandidates.sort()).toEqual([a?.id, b.id].sort())
  })

  it('picks the one account matching strongly over one matching weakly', () => {
    const t = setup()
    const a = csvAccount(t)
    const b = t.accounts.create({ name: 'Joint', currency: 'EUR' }, '2026-12-10T08:00:00.000Z')
    // The joint account shares the rent and the electricity: two rows.
    t.run(caCsv([NOVEMBER_CSV[3] as (typeof NOVEMBER_CSV)[number], NOVEMBER_CSV[5] as (typeof NOVEMBER_CSV)[number]], ''), { accountId: b.id })
    const result = imported(t.run(statement(NOVEMBER_OFX)))
    expect(result.accounts[0]?.accountId).toBe(a?.id)
    expect(t.accounts.get(b.id)?.externalId).toBeNull()
  })

  it('does not consider accounts in another currency: a new account, no question', () => {
    const t = setup()
    csvAccount(t)
    const result = imported(t.run(statement(NOVEMBER_OFX, '999000', 'CAD')))
    expect(result.accounts[0]?.created).toBe(true)
    expect(t.accounts.count()).toBe(2)
  })
})
