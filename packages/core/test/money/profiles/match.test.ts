import type { BankProfile, CsvProfile } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { csvHeaderSignatures, loadShippedProfiles, matchCsvProfile, readCsvStatement, repositoryProfilesDir } from '../../../src/money/profiles/index.js'
import { moneyStores, T0, T1, T2 } from '../helpers.js'
import { bytes, fixture } from '../parsers/helpers.js'

const TS = '2026-12-10T08:00:00.000Z'

/** The shipped profiles as the store returns them. */
function shippedRecords(): BankProfile[] {
  return loadShippedProfiles(repositoryProfilesDir()).profiles.map((p) => ({
    id: p.id,
    name: p.name,
    country: p.country,
    institution: p.institution,
    origin: 'shipped',
    format: 'csv',
    headerSignature: p.headerSignature,
    profile: p.profile,
    createdAt: TS,
    updatedAt: TS,
  }))
}

function userProfile(id: string, headerSignature: string | null, profile: CsvProfile, updatedAt = TS): BankProfile {
  return { id, name: id, country: null, institution: null, origin: 'user', format: 'csv', headerSignature, profile, createdAt: TS, updatedAt }
}

describe('csvHeaderSignatures', () => {
  it('offers a signature for each of the first rows, with each delimiter', () => {
    const signatures = csvHeaderSignatures(fixture('csv/fr-credit-agricole-1252.csv'))
    expect(signatures.has('date|libelle|debit euros|credit euros')).toBe(true)
    // Accented headers in Windows-1252 give the same signature as in UTF-8.
    expect(csvHeaderSignatures(bytes('Date;Libellé;Débit euros;Crédit euros\n')).has('date|libelle|debit euros|credit euros')).toBe(true)
  })
})

describe('matchCsvProfile', () => {
  const shipped = shippedRecords()

  it('finds the shipped profile of each fixture with a header, past any preamble', () => {
    const cases: Array<[string, string]> = [
      ['csv/fr-credit-agricole-1252.csv', 'fr/credit-agricole'],
      ['csv/fr-boursorama.csv', 'fr/boursorama'],
      ['csv/fr-societe-generale-1252.csv', 'fr/societe-generale'],
      ['csv/ca-rbc.csv', 'ca/rbc'],
      ['csv/ca-tangerine.csv', 'ca/tangerine'],
      ['csv/fr-bpce.csv', 'fr/banque-populaire-caisse-epargne'],
    ]
    for (const [file, id] of cases) expect(matchCsvProfile(fixture(file), shipped)?.id, file).toBe(id)
    expect(matchCsvProfile(fixture('csv/ca-td.csv'), shipped)).toBeUndefined()
    expect(matchCsvProfile(fixture('csv/ambiguous-dates.csv'), shipped)).toBeUndefined()
  })

  it('prefers the user\'s own profile, then the most recently updated', () => {
    const base = shipped.find((p) => p.id === 'fr/credit-agricole') as BankProfile
    const older = userProfile('user-older', base.headerSignature, base.profile, T0)
    const newer = userProfile('user-newer', base.headerSignature, base.profile, T1)
    expect(matchCsvProfile(fixture('csv/fr-credit-agricole-1252.csv'), [base, older, newer])?.id).toBe('user-newer')
    expect(matchCsvProfile(fixture('csv/fr-credit-agricole-1252.csv'), [base, older])?.id).toBe('user-older')
  })

  it('uses the signature the store saved, as the store would match it', () => {
    const s = moneyStores()
    const base = shipped.find((p) => p.id === 'ca/rbc') as BankProfile
    s.bankProfiles.save({ name: 'RBC mine', origin: 'user', headerSignature: base.headerSignature, profile: base.profile }, T2)
    expect(matchCsvProfile(fixture('csv/ca-rbc.csv'), s.bankProfiles.list())?.name).toBe('RBC mine')
  })
})

describe('readCsvStatement', () => {
  const shipped = shippedRecords()

  it('parses with the matched profile', () => {
    const result = readCsvStatement(fixture('csv/ca-rbc.csv'), { profiles: shipped })
    expect(result.status).toBe('parsed')
    if (result.status !== 'parsed') return
    expect(result.profile.id).toBe('ca/rbc')
    expect(result.result.ok && result.result.statements.map((s) => s.transactions.length)).toEqual([4, 1])
  })

  it('tries the profile the account is bound to first, even without a header', () => {
    const result = readCsvStatement(fixture('csv/ca-td.csv'), { profiles: shipped, profileId: 'ca/td' })
    expect(result.status === 'parsed' && result.profile.id).toBe('ca/td')
  })

  it('returns a proposal, a preview and suggestions when no profile has its header, and imports nothing', () => {
    const result = readCsvStatement(fixture('csv/ca-td.csv'), { profiles: shipped, currency: 'CAD', previewRows: 2 })
    expect(result.status).toBe('needs-profile')
    if (result.status !== 'needs-profile') return
    expect(result.suggestions).toEqual(['ca/td'])
    expect(result.inference.profile.amount).toEqual({ kind: 'debit-credit', debit: 3, credit: 4 })
    expect(result.inference.preview.rows).toEqual([
      { line: 1, cells: ['11/02/2026', 'PAYROLL EXAMPLE CORP', '', '2500.00', '3500.00'], date: '2026-11-02', amountMinor: 250000, description: 'PAYROLL EXAMPLE CORP', balanceMinor: 350000 },
      { line: 2, cells: ['11/05/2026', 'TIM EXAMPLE #123', '5.25', '', '3494.75'], date: '2026-11-05', amountMinor: -525, description: 'TIM EXAMPLE #123', balanceMinor: 349475 },
    ])
    const unknown = readCsvStatement(fixture('csv/ca-caisse-fictive-fr.csv'), { profiles: shipped })
    expect(unknown.status === 'needs-profile' && unknown.suggestions).toEqual([])
  })

  it('suggests, without applying, a profile whose columns all appear in a variant of its layout', () => {
    const variant = fixture('csv/fr-credit-agricole-variant.csv')
    expect(matchCsvProfile(variant, shipped)).toBeUndefined()
    const result = readCsvStatement(variant, { profiles: shipped })
    expect(result.status).toBe('needs-profile')
    if (result.status !== 'needs-profile') return
    expect(result.suggestions).toEqual(['fr/credit-agricole'])
    // The user's own fitting profile comes first.
    const mine = userProfile('mine', null, (shipped.find((p) => p.id === 'fr/credit-agricole') as BankProfile).profile)
    const again = readCsvStatement(variant, { profiles: [...shipped, mine] })
    expect(again.status === 'needs-profile' && again.suggestions).toEqual(['mine', 'fr/credit-agricole'])
  })

  it('returns needs-profile even for a confident proposal: the user confirms a new profile once', () => {
    const result = readCsvStatement(fixture('csv/ca-caisse-fictive-fr.csv'), { profiles: shipped, currency: 'CAD' })
    expect(result.status === 'needs-profile' && result.inference.status).toBe('confident')
  })

  it('falls back to matching when the bound profile no longer fits the bank\'s layout', () => {
    const result = readCsvStatement(fixture('csv/ca-rbc.csv'), { profiles: shipped, profileId: 'fr/credit-agricole' })
    expect(result.status === 'parsed' && result.profile.id).toBe('ca/rbc')
    const none = readCsvStatement(fixture('csv/ambiguous-dates.csv'), { profiles: shipped, profileId: 'fr/credit-agricole' })
    expect(none.status).toBe('needs-profile')
  })

  it('reports a profile that fits but cannot finish, such as a missing currency', () => {
    const { currency: _, ...noCurrency } = (shipped.find((p) => p.id === 'ca/tangerine') as BankProfile).profile
    const result = readCsvStatement(fixture('csv/ca-tangerine.csv'), { profiles: [userProfile('mine', 'transaction date|transaction|name|memo|amount', noCurrency)] })
    expect(result).toMatchObject({ status: 'parsed', profile: { id: 'mine' }, result: { ok: false, error: { code: 'currency-required' } } })
  })

  it('fails on what is not a statement, or too large, without trying anything', () => {
    expect(readCsvStatement(bytes('hello\nworld\n'), { profiles: shipped })).toEqual({ status: 'failed', error: { code: 'csv-delimiter-unknown' } })
    expect(readCsvStatement(fixture('csv/ca-rbc.csv'), { profiles: shipped, maxBytes: 10 })).toMatchObject({ status: 'failed', error: { code: 'file-too-large' } })
    expect(readCsvStatement(new Uint8Array(), { profiles: shipped })).toEqual({ status: 'failed', error: { code: 'file-empty' } })
  })
})
