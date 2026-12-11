// Every shipped profile is valid and reads its own invented fixture, value for value.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseCsv } from '../../../src/money/parsers/index.js'
import { loadShippedProfiles, repositoryProfilesDir, syncShippedProfiles, type ShippedProfile } from '../../../src/money/profiles/index.js'
import { tempDir } from '../../helpers.js'
import { moneyStores, T0, T1, T2 } from '../helpers.js'
import { fixture, statementsOf } from '../parsers/helpers.js'

const loaded = loadShippedProfiles(repositoryProfilesDir())

function shipped(id: string): ShippedProfile {
  const p = loaded.profiles.find((x) => x.id === id)
  if (p === undefined) expect.fail(`no shipped profile ${id}`)
  return p
}

describe('the profiles folder', () => {
  it('loads without problems, with at least two French and two Canadian banks', () => {
    expect(loaded.problems).toEqual([])
    expect(loaded.profiles.map((p) => p.id)).toEqual([
      'ca/rbc', 'ca/tangerine', 'ca/td', 'fr/banque-populaire-caisse-epargne', 'fr/boursorama', 'fr/credit-agricole', 'fr/societe-generale',
    ])
    // Only the BPCE layout was derived from real (published, anonymised) exports.
    expect(loaded.profiles.filter((p) => p.status === 'verified').map((p) => p.id)).toEqual(['fr/banque-populaire-caisse-epargne'])
  })

  it('derives each header signature from the header row', () => {
    expect(shipped('fr/credit-agricole').headerSignature).toBe('date|libelle|debit euros|credit euros')
    expect(shipped('ca/rbc').headerSignature).toBe('account type|account number|transaction date|cheque number|description 1|description 2|cad|usd')
    expect(shipped('ca/td').headerSignature).toBeNull()
  })
})

describe('each shipped profile reads its fixture', () => {
  it('fr/credit-agricole: preamble with the account, Windows-1252, debit and credit, quoted lines, summary line', () => {
    const [s] = statementsOf(parseCsv(fixture('csv/fr-credit-agricole-1252.csv'), shipped('fr/credit-agricole').profile))
    expect(s).toEqual({
      format: 'csv',
      account: { externalId: '00000000001', currency: 'EUR', type: 'checking' },
      transactions: [
        { date: '2026-11-28', amountMinor: -420, description: 'CARTE X1234 27/11 BOULANGERIE FICTIVE', line: 8 },
        { date: '2026-11-25', amountMinor: 215000, description: 'VIREMENT EN VOTRE FAVEUR EMPLOYEUR EXEMPLE SARL SALAIRE NOVEMBRE', line: 9 },
        { date: '2026-11-15', amountMinor: -8530, description: 'PRLV SEPA EDF EXEMPLE', line: 12 },
        { date: '2026-11-05', amountMinor: -1250, description: 'CARTE X1234 04/11 CAFÉ DE LA GARE', line: 13 },
        { date: '2026-11-02', amountMinor: -75000, description: 'PRÉLÈVEMENT LOYER "RÉSIDENCE ÉTÉ"', line: 14 },
      ],
      balances: [],
      warnings: [{ code: 'summary-line-skipped', line: 16, detail: 'date-invalid: Total des opérations' }],
    })
  })

  it('fr/banque-populaire-caisse-epargne: signed debit and credit, unpadded dates, reference as id, no repeated label', () => {
    const [s] = statementsOf(parseCsv(fixture('csv/fr-bpce.csv'), shipped('fr/banque-populaire-caisse-epargne').profile))
    expect(s).toEqual({
      format: 'csv',
      account: { currency: 'EUR', type: 'checking' },
      transactions: [
        { date: '2026-11-30', amountMinor: -6410, description: 'PRLV SEPA FOURNISSEUR FICTIF ECH/301126 ID EMETTEUR/FR00ZZZ000000', externalId: 'AB12CD3', line: 2 },
        { date: '2026-11-28', amountMinor: 215000, description: 'VIR SEPA EMPLOYEUR EXEMPLE SALAIRE NOVEMBRE', externalId: '0XY98ZT', line: 3 },
        { date: '2026-11-03', amountMinor: -420, description: 'CB BOULANGERIE FICTIVE 021126 021126 CB****0000', externalId: 'KL45MN6', line: 4 },
      ],
      balances: [],
      warnings: [],
    })
  })

  it('fr/boursorama: ISO dates, signed amounts with grouped thousands, account column', () => {
    const [s] = statementsOf(parseCsv(fixture('csv/fr-boursorama.csv'), shipped('fr/boursorama').profile))
    expect(s).toEqual({
      format: 'csv',
      account: { externalId: '00000000002', currency: 'EUR' },
      transactions: [
        { date: '2026-11-28', amountMinor: -5678, description: 'CARTE 27/11/26 SUPERMARCHE FICTIF CB*1234', line: 2 },
        { date: '2026-11-27', amountMinor: 150000, description: 'VIR SEPA MME EXEMPLE CLAIRE', line: 3 },
        { date: '2026-11-26', amountMinor: -1999, description: 'PRLV SEPA ABONNEMENT FICTIF', line: 4 },
        { date: '2026-11-03', amountMinor: -4000, description: 'RETRAIT DAB 02/11/26 PARIS', line: 5 },
      ],
      balances: [],
      warnings: [],
    })
  })

  it('fr/societe-generale: preamble, Windows-1252, currency column', () => {
    const [s] = statementsOf(parseCsv(fixture('csv/fr-societe-generale-1252.csv'), shipped('fr/societe-generale').profile))
    expect(s).toEqual({
      format: 'csv',
      account: { currency: 'EUR' },
      transactions: [
        { date: '2026-11-30', amountMinor: -420, description: 'CARTE X1234 29/11 BOULANGERIE FICTIVE', line: 4 },
        { date: '2026-11-28', amountMinor: 215000, description: 'VIR RECU 1234567 DE: EMPLOYEUR EXEMPLE MOTIF: SALAIRE NOV', line: 5 },
        { date: '2026-11-20', amountMinor: -3210, description: 'PRELEVEMENT EUROPEEN 9876 DE: ASSURANCE FICTIVE', line: 6 },
        { date: '2026-11-13', amountMinor: -2700, description: "CARTE X1234 12/11 RESTAURANT L'ÉTÉ", line: 7 },
      ],
      balances: [],
      warnings: [],
    })
  })

  it('ca/rbc: month-first dates, two descriptions, two accounts in one file', () => {
    const statements = statementsOf(parseCsv(fixture('csv/ca-rbc.csv'), shipped('ca/rbc').profile))
    expect(statements).toEqual([
      {
        format: 'csv',
        account: { externalId: '00000-1234567', currency: 'CAD' },
        transactions: [
          { date: '2026-11-03', amountMinor: 250000, description: 'PAYROLL DEPOSIT EMPLOYER EXAMPLE INC', line: 2 },
          { date: '2026-11-15', amountMinor: -8745, description: 'Interac purchase - 1234 GROCERY EXAMPLE', line: 3 },
          { date: '2026-11-20', amountMinor: -120000, description: 'CHEQUE 123', line: 4 },
          { date: '2026-11-28', amountMinor: -9510, description: 'Online Banking payment - 5678 HYDRO EXAMPLE', line: 5 },
        ],
        balances: [],
        warnings: [],
      },
      {
        format: 'csv',
        account: { externalId: '4500XXXXXXXX1234', currency: 'CAD' },
        transactions: [{ date: '2026-11-22', amountMinor: -475, description: 'COFFEE EXAMPLE TORONTO ON', line: 6 }],
        balances: [],
        warnings: [],
      },
    ])
  })

  it('ca/td: no header, withdrawal and deposit columns, running balance into end-of-day anchors', () => {
    const [s] = statementsOf(parseCsv(fixture('csv/ca-td.csv'), shipped('ca/td').profile))
    expect(s).toEqual({
      format: 'csv',
      account: { currency: 'CAD' },
      transactions: [
        { date: '2026-11-02', amountMinor: 250000, description: 'PAYROLL EXAMPLE CORP', line: 1 },
        { date: '2026-11-05', amountMinor: -525, description: 'TIM EXAMPLE #123', line: 2 },
        { date: '2026-11-05', amountMinor: -8540, description: 'GROCERY EXAMPLE', line: 3 },
        { date: '2026-11-16', amountMinor: -150000, description: 'RENT FICTIONAL PROPERTIES', line: 4 },
        { date: '2026-11-28', amountMinor: -12000, description: 'HYDRO, EXAMPLE', line: 5 },
      ],
      balances: [
        { date: '2026-11-02', amountMinor: 350000 },
        { date: '2026-11-05', amountMinor: 340935 },
        { date: '2026-11-16', amountMinor: 190935 },
        { date: '2026-11-28', amountMinor: 178935 },
      ],
      warnings: [],
    })
  })

  it('ca/tangerine: name and memo joined, whole-dollar amounts', () => {
    const [s] = statementsOf(parseCsv(fixture('csv/ca-tangerine.csv'), shipped('ca/tangerine').profile))
    expect(s).toEqual({
      format: 'csv',
      account: { currency: 'CAD' },
      transactions: [
        { date: '2026-11-01', amountMinor: -1699, description: 'Streamflix Example Purchase', line: 2 },
        { date: '2026-11-03', amountMinor: 210000, description: 'EFT Deposit from EMPLOYER EXAMPLE Payroll', line: 3 },
        { date: '2026-11-14', amountMinor: -45000, description: 'INTERAC e-Transfer To: JANE EXAMPLE Rent share', line: 4 },
        { date: '2026-11-20', amountMinor: 12, description: 'Interest Paid', line: 5 },
      ],
      balances: [],
      warnings: [],
    })
  })
})

describe('loadShippedProfiles', () => {
  it('reports each bad file and keeps the good ones', () => {
    const dir = tempDir()
    const good = JSON.stringify({ ...shipped('fr/credit-agricole'), id: undefined, headerSignature: undefined })
    mkdirSync(join(dir, 'fr'))
    mkdirSync(join(dir, 'France'))
    writeFileSync(join(dir, 'README.md'), '# not a profile')
    writeFileSync(join(dir, 'fr', 'banque-ok.json'), good)
    writeFileSync(join(dir, 'fr', 'notes.txt'), 'ignored')
    writeFileSync(join(dir, 'fr', 'Bad_Name.json'), good)
    writeFileSync(join(dir, 'fr', 'broken.json'), '{ "name": ')
    writeFileSync(join(dir, 'fr', 'wrong-country.json'), good.replace('"country":"FR"', '"country":"CA"'))
    writeFileSync(join(dir, 'fr', 'missing-column.json'), good.replace('"Débit euros","Crédit euros"]', '"Débit","Crédit euros"]'))
    writeFileSync(join(dir, 'fr', 'extra-key.json'), good.replace('"status"', '"colour":"red","status"'))
    writeFileSync(join(dir, 'fr', 'huge.json'), ' '.repeat(70_000))
    const result = loadShippedProfiles(dir)
    expect(result.profiles.map((p) => p.id)).toEqual(['fr/banque-ok'])
    expect(result.problems.map((p) => p.file)).toEqual([
      'France',
      'fr/Bad_Name.json',
      'fr/broken.json',
      'fr/extra-key.json',
      'fr/huge.json',
      'fr/missing-column.json',
      'fr/wrong-country.json',
    ])
    expect(result.problems.find((p) => p.file === 'fr/missing-column.json')?.problem).toBe('column "Débit euros" is not in the header')
    expect(loadShippedProfiles(join(dir, 'absent')).problems).toHaveLength(1)
  })
})

describe('syncShippedProfiles', () => {
  it('saves new and changed profiles, leaves unchanged ones and removes deleted ones', () => {
    const s = moneyStores()
    const [a, b] = loaded.profiles as [ShippedProfile, ShippedProfile]
    expect(syncShippedProfiles(s.bankProfiles, [a, b], T0)).toEqual({ saved: [a.id, b.id], removed: [] })
    expect(s.bankProfiles.get(a.id)).toMatchObject({ origin: 'shipped', format: 'csv', headerSignature: a.headerSignature, profile: a.profile })
    expect(syncShippedProfiles(s.bankProfiles, [a, b], T1)).toEqual({ saved: [], removed: [] })
    expect(s.bankProfiles.get(a.id)?.updatedAt).toBe(T0)
    const changed = { ...a, name: `${a.name} (new layout)` }
    const user = s.bankProfiles.save({ name: 'Mine', origin: 'user', profile: a.profile }, T1)
    expect(syncShippedProfiles(s.bankProfiles, [changed], T2)).toEqual({ saved: [a.id], removed: [b.id] })
    expect(s.bankProfiles.list().map((p) => p.id).sort()).toEqual([a.id, user.id].sort())
  })
})
