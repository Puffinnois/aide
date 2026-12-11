import { describe, expect, it } from 'vitest'
import { AccountListSchema } from '@aide/shared'
import { i18n } from '../i18n'
import { accountLabel, defaultAccountLabel, withAccountLabels } from './accountLabel'
import * as rec from './testdata/recorded'

const recorded = AccountListSchema.parse(rec.accounts).items

describe('account labels', () => {
  it('replace a name an import made up with the type and number ending, in each language', () => {
    const t = i18n.getFixedT('en')
    const fr = i18n.getFixedT('fr')
    const bpce = recorded[0]
    expect(bpce.name).toBe("BPCE (Banque Populaire, Caisse d'Épargne)")
    expect(bpce.nameIsDefault).toBe(true)
    expect(accountLabel(bpce, t)).toBe('Current account ••• 5678')
    expect(accountLabel(bpce, fr)).toBe('Compte courant ••• 5678')
    expect(defaultAccountLabel({ type: 'credit-card', numberEnding: '0042' }, fr)).toBe('Carte de crédit ••• 0042')
    expect(defaultAccountLabel({ type: 'savings', numberEnding: null }, t)).toBe('Savings account')
    expect(defaultAccountLabel({ type: 'other', numberEnding: null }, fr)).toBe('Compte')
  })

  it('keep a name the user or the file gave', () => {
    const t = i18n.getFixedT('en')
    const savings = recorded.find((a) => !a.nameIsDefault)
    expect(savings?.name).toBe('Savings')
    if (savings) expect(accountLabel(savings, t)).toBe('Savings')
  })

  it('label a list without losing which names were made up', () => {
    const t = i18n.getFixedT('fr')
    const labelled = withAccountLabels(recorded, t)
    expect(labelled.map((a) => a.name)).toEqual(['Compte courant ••• 5678', 'Carte de crédit ••• 7777', 'Compte courant ••• 4567', 'Savings'])
    expect(labelled.map((a) => a.nameIsDefault)).toEqual(recorded.map((a) => a.nameIsDefault))
    expect(withAccountLabels(recorded, t)[3]).toBe(recorded[3])
  })
})
