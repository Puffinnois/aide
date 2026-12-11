import type { Account } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { isStrongEvidence, normaliseAccountNumber, resolveAccount, visibleTail } from '../../../src/money/import/index.js'
import type { ParsedStatement } from '../../../src/money/types.js'
import { T0, uuid } from '../helpers.js'

function account(p: Partial<Account>): Account {
  return { id: uuid(), name: 'A', nameIsDefault: false, institution: null, type: 'checking', currency: 'EUR', externalId: null, bankProfileId: null, createdAt: T0, updatedAt: T0, ...p }
}

function statement(a: ParsedStatement['account'], format: ParsedStatement['format'] = 'ofx'): ParsedStatement {
  return { format, account: { currency: 'EUR', ...a }, transactions: [], balances: [], warnings: [] }
}

describe('account numbers', () => {
  it('ignores spaces and dashes, and reads the visible digits of a masked number', () => {
    expect(normaliseAccountNumber('fr76 3000-1')).toBe('FR7630001')
    expect(visibleTail('************5678')).toBe('5678')
    expect(visibleTail('XXXXXXXXXXXX5678')).toBe('5678')
    expect(visibleTail(normaliseAccountNumber('•••• 5678'))).toBe('5678')
    expect(visibleTail('00012345678')).toBeUndefined()
  })
})

describe('resolveAccount', () => {
  it('prefers the account at the same bank when two banks hold the same number', () => {
    const a = account({ externalId: '123', institution: 'Banque A' })
    const b = account({ externalId: '123', institution: 'Banque B' })
    const ctx = { accounts: [a, b], single: true }
    expect(resolveAccount(statement({ externalId: '123', institution: 'banque b' }), ctx)).toMatchObject({ kind: 'existing', account: { id: b.id } })
    // Neither bank named: only the user can say.
    expect(resolveAccount(statement({ externalId: '123', institution: '99999' }), ctx)).toEqual({ kind: 'ask', candidates: [a.id, b.id] })
  })

  it('names a new account after the bank and the last digits, never the whole number', () => {
    const d = resolveAccount(statement({ externalId: '00000123456', institution: 'Banque Fictive', type: 'savings' }), { accounts: [], single: true })
    expect(d).toMatchObject({ kind: 'create', account: { name: 'Banque Fictive …3456', nameIsDefault: true, type: 'savings', externalId: '00000123456' } })
    // A bank code is not a name.
    expect(resolveAccount(statement({ externalId: '00000123456', institution: '99999' }), { accounts: [], single: true })).toMatchObject({ account: { name: '…3456', nameIsDefault: true, type: 'checking' } })
  })

  it('creates an account for a statement without a number only when no account of its currency exists', () => {
    const qif = statement({ name: 'Chèques' }, 'qif')
    expect(resolveAccount(qif, { accounts: [account({ currency: 'CAD' })], single: true })).toMatchObject({ kind: 'create', account: { name: 'Chèques', nameIsDefault: false, currency: 'EUR' } })
    const eur = account({})
    expect(resolveAccount(qif, { accounts: [eur], single: true })).toEqual({ kind: 'ask', candidates: [eur.id] })
    expect(resolveAccount(qif, { accounts: [eur], single: true, newAccount: { name: 'Nouveau' } })).toMatchObject({ kind: 'create', account: { name: 'Nouveau', nameIsDefault: false } })
    expect(resolveAccount(qif, { accounts: [eur], single: true, target: eur })).toMatchObject({ kind: 'existing', how: 'caller' })
    expect(resolveAccount(statement({}, 'qif'), { accounts: [], single: true, target: account({ currency: 'USD' }) })).toMatchObject({ kind: 'refuse', code: 'currency-mismatch' })
  })
})

describe('resolveAccount: a numbered statement and accounts without a number', () => {
  const numbered = statement({ externalId: '777', institution: 'Banque Fictive' })

  it('needs at least five matching rows and four in five of the overlapping ones', () => {
    expect(isStrongEvidence({ overlap: 5, matched: 5 })).toBe(true)
    expect(isStrongEvidence({ overlap: 4, matched: 4 })).toBe(false)
    expect(isStrongEvidence({ overlap: 10, matched: 8 })).toBe(true)
    expect(isStrongEvidence({ overlap: 15, matched: 5 })).toBe(false)
    expect(isStrongEvidence(undefined)).toBe(false)
  })

  it('attaches to the only strongly matching account, asks otherwise', () => {
    const a = account({ name: 'A' })
    const b = account({ name: 'B' })
    const scores: Record<string, { overlap: number; matched: number }> = { [a.id]: { overlap: 20, matched: 19 }, [b.id]: { overlap: 20, matched: 3 } }
    const evidence = (_s: ParsedStatement, x: Account) => scores[x.id] as { overlap: number; matched: number }
    expect(resolveAccount(numbered, { accounts: [a, b], single: true, evidence })).toMatchObject({ kind: 'learn', account: { id: a.id }, externalId: '777', evidence: { matched: 19 } })
    scores[b.id] = { overlap: 20, matched: 18 }
    expect(resolveAccount(numbered, { accounts: [a, b], single: true, evidence })).toEqual({ kind: 'ask', candidates: [a.id, b.id] })
    expect(resolveAccount(numbered, { accounts: [a, b], single: true })).toEqual({ kind: 'ask', candidates: [a.id, b.id] })
  })

  it('creates the numbered account when the user asks for a new one, or when no account of the currency lacks a number', () => {
    const a = account({})
    expect(resolveAccount(numbered, { accounts: [a], single: true, newAccount: { name: 'Livret', type: 'savings' } })).toMatchObject({
      kind: 'create',
      account: { name: 'Livret', type: 'savings', externalId: '777' },
    })
    expect(resolveAccount(numbered, { accounts: [account({ externalId: '1' }), account({ currency: 'CAD' })], single: true })).toMatchObject({ kind: 'create' })
  })

  it('in a file of several statements, gives the caller\'s account to the numbered statement asking for it', () => {
    const a = account({})
    expect(resolveAccount(numbered, { accounts: [a], single: false, target: a })).toMatchObject({ kind: 'learn', account: { id: a.id } })
  })

  it('warns about another bank only when both bank names came from statement files', () => {
    const fromFile = account({ externalId: '777', institution: 'BANQUE FICTIVE SA' })
    const fromProfile = account({ externalId: '777', institution: 'Royal Bank of Canada', bankProfileId: 'ca/rbc' })
    expect(resolveAccount(numbered, { accounts: [fromFile], single: true })).toMatchObject({ how: 'external-id-other-bank' })
    expect(resolveAccount(numbered, { accounts: [fromProfile], single: true })).toMatchObject({ how: 'external-id' })
    expect(resolveAccount(statement({ externalId: '777' }, 'csv'), { accounts: [fromFile], single: true })).toMatchObject({ how: 'external-id' })
  })
})
