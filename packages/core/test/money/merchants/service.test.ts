import { describe, expect, it } from 'vitest'
import { BUILTIN_RULES, MerchantService, type MerchantRule } from '../../../src/money/merchants/index.js'
import { moneyStores, T0, T1, T2, uuid } from '../helpers.js'

function setup(rules?: readonly MerchantRule[]) {
  const s = moneyStores()
  const account = s.accounts.create({ name: 'Compte courant', currency: 'EUR', institution: 'Banque Exemple', externalId: 'FR00-TEST-0001' }, T0)
  const service = new MerchantService(s.db, rules)
  let n = 0
  /** Resolves and records one transaction, as the importer will. */
  const add = (description: string, amountMinor: number, resolver = service.resolver()) => {
    const r = resolver.resolve(description, amountMinor, T0)
    const tx = s.transactions.insert(
      { accountId: account.id, date: '2026-03-01', amountMinor, description, fingerprint: `f${n++}`, source: 'file', merchantId: r.merchantId, category: r.category },
      T0,
    )
    return { ...r, tx }
  }
  return { ...s, account, service, add }
}

describe('MerchantResolver', () => {
  it('creates the merchant on first sight with the rules category, then finds it again', () => {
    const s = setup()
    const first = s.add('CB MONOP 0815 FACT 110326', -1250)
    expect(first).toMatchObject({ key: 'monoprix', category: 'groceries', kind: 'card' })
    expect(s.merchants.get(first.merchantId)).toMatchObject({ key: 'monoprix', name: 'Monoprix', category: 'groceries', categorySource: 'rule' })
    expect(s.add('CB MONOPRIX FACT 120326', -830).merchantId).toBe(first.merchantId)
    expect(s.merchants.list()).toHaveLength(1)
  })

  it('resolves the same merchant written three ways to one merchant', () => {
    const s = setup()
    const resolver = s.service.resolver()
    const ids = ['CB CARREFOUR MARKET FACT 040326', 'CARTE 03/03/26 CARREFOUR MARKET CB*0042', 'PAIEMENT PAR CARTE X0042 CARREFOUR MARKET 03/03'].map(
      (d) => resolver.resolve(d, -2000, T0).merchantId,
    )
    expect(new Set(ids).size).toBe(1)
    expect(s.merchants.list()).toHaveLength(1)
  })

  it('leaves a payee no rule knows uncategorised, for the model step to find', () => {
    const s = setup()
    const r = s.add('CB ATELIER NORDIQUE FACT 010326', -4500)
    expect(r.category).toBe('other')
    expect(s.merchants.get(r.merchantId)).toMatchObject({ category: null, categorySource: null })
    expect(s.service.uncategorised().map((m) => m.key)).toEqual(['atelier nordique'])
  })

  it('takes the direction into account on first sight', () => {
    const s = setup()
    expect(s.add('VIR SEPA RECU EXEMPLE INDUSTRIES SALAIRE MARS', 250000)).toMatchObject({ key: 'exemple industries', category: 'income', kind: 'transfer-in' })
    expect(s.add('VIR SEPA CLAIRE EXEMPLE', -3000)).toMatchObject({ category: 'other', kind: 'transfer-out' })
  })

  it('resolves thousands of rows inside one transaction quickly, one merchant per key', () => {
    const s = setup()
    const shops = ['CB MONOP 0815 FACT', 'CARTE X0042 BOULANGERIE DU MOULIN', 'PRELEVEMENT SEPA FREE MOBILE', 'CB DECATHLON FACT']
    const started = performance.now()
    s.db.transaction(() => {
      const resolver = s.service.resolver()
      for (let i = 0; i < 5000; i++) {
        const base = shops[i % shops.length] as string
        resolver.resolve(`${base} ${String(100000 + (i % 300))}`, -100 - i, T0)
        resolver.resolve(`CB COMMERCE Q${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26) % 26)} FACT 010326`, -100, T0)
      }
    })()
    expect(performance.now() - started).toBeLessThan(15_000)
    expect(s.merchants.list()).toHaveLength(shops.length + 26 * 26)
  })
})

describe('MerchantService user actions', () => {
  it('recategorises past transactions, except those the user categorised one by one', () => {
    const s = setup()
    const a = s.add('CB ATELIER NORDIQUE FACT 010326', -4500)
    const b = s.add('CB ATELIER NORDIQUE FACT 020326', -1200)
    const c = s.add('CB ATELIER NORDIQUE FACT 030326', -900)
    s.transactions.setCategory(c.tx.id, 'health')
    const change = s.service.setCategory(a.merchantId, 'shopping', T1)
    expect(change?.transactionsChanged).toBe(2)
    expect(change?.merchant).toMatchObject({ category: 'shopping', categorySource: 'user', updatedAt: T1 })
    expect(s.transactions.get(a.tx.id)?.category).toBe('shopping')
    expect(s.transactions.get(b.tx.id)?.category).toBe('shopping')
    expect(s.transactions.get(c.tx.id)).toMatchObject({ category: 'health', categoryByUser: true })
    // Repeating the same choice changes nothing.
    expect(s.service.setCategory(a.merchantId, 'shopping', T2)?.transactionsChanged).toBe(0)
    expect(s.service.setCategory(uuid(), 'shopping', T2)).toBeUndefined()
  })

  it('keeps the user category over the built-in rule, on new imports and across rule re-runs', () => {
    const s = setup()
    const first = s.add('CB MONOP 0815 FACT 110326', -1250)
    s.service.setCategory(first.merchantId, 'dining', T1)
    // A later import, with a fresh resolver, does not bring the rule back.
    expect(s.add('CB MONOPRIX FACT 120326', -830)).toMatchObject({ merchantId: first.merchantId, category: 'dining' })
    expect(s.service.reapplyRules(T2)).toEqual({ merchantsChanged: 0, transactionsChanged: 0 })
    // Nor does an updated table that says something else about the payee.
    const updated = new MerchantService(s.db, [{ match: 'prefix', pattern: 'monoprix', category: 'shopping' }, ...BUILTIN_RULES])
    expect(updated.reapplyRules(T2)).toEqual({ merchantsChanged: 0, transactionsChanged: 0 })
    expect(s.merchants.get(first.merchantId)).toMatchObject({ category: 'dining', categorySource: 'user' })
    expect(s.transactions.list({ merchantId: first.merchantId }).map((t) => t.category)).toEqual(['dining', 'dining'])
  })

  it('clears the user category back to what the rules say', () => {
    const s = setup()
    const r = s.add('CB MONOP 0815 FACT 110326', -1250)
    s.service.setCategory(r.merchantId, 'dining', T1)
    const cleared = s.service.clearCategory(r.merchantId, T2)
    expect(cleared).toMatchObject({ transactionsChanged: 1, merchant: { category: 'groceries', categorySource: 'rule' } })
    const unknown = s.add('CB ATELIER NORDIQUE FACT 010326', -4500)
    s.service.setCategory(unknown.merchantId, 'shopping', T1)
    expect(s.service.clearCategory(unknown.merchantId, T2)).toMatchObject({ transactionsChanged: 1, merchant: { category: null, categorySource: null } })
    expect(s.transactions.get(unknown.tx.id)?.category).toBe('other')
  })

  it('re-runs updated rules over rule and uncategorised merchants only, idempotently', () => {
    const s = setup()
    const shop = s.add('CB ATELIER NORDIQUE FACT 010326', -4500)
    const market = s.add('CB MONOP 0815 FACT 110326', -1250)
    const guessed = s.add('CB LIBRAIRIE EXEMPLE FACT 010326', -2000)
    s.merchants.setCategory(guessed.merchantId, 'subscriptions', 'model', T1)
    s.transactions.applyMerchantCategory(guessed.merchantId, 'subscriptions')
    const updated = new MerchantService(s.db, [
      { match: 'prefix', pattern: 'atelier nordique', category: 'shopping' },
      { match: 'token', pattern: 'librairie', category: 'shopping' },
    ])
    expect(updated.reapplyRules(T2)).toEqual({ merchantsChanged: 2, transactionsChanged: 2 })
    expect(s.merchants.get(shop.merchantId)).toMatchObject({ category: 'shopping', categorySource: 'rule' })
    // Monoprix is not in the new table: back to uncategorised.
    expect(s.merchants.get(market.merchantId)).toMatchObject({ category: null, categorySource: null })
    expect(s.transactions.get(market.tx.id)?.category).toBe('other')
    // The model's answer is left alone.
    expect(s.merchants.get(guessed.merchantId)).toMatchObject({ category: 'subscriptions', categorySource: 'model' })
    expect(updated.reapplyRules(T2)).toEqual({ merchantsChanged: 0, transactionsChanged: 0 })
  })

  it('merges two merchants: either key resolves to the kept one from then on', () => {
    const s = setup()
    const keep = s.add('PRLV SEPA EXEMPLESTREAM', -1599)
    const other = s.add('CB EXMPL STREAM FACT 010326', -1599)
    s.service.setCategory(other.merchantId, 'subscriptions', T1)
    const merged = s.service.merge(keep.merchantId, other.merchantId, T2)
    expect(merged?.merchant).toMatchObject({ key: 'exemplestream', aliases: ['exmpl stream'], category: 'subscriptions', categorySource: 'user' })
    expect(merged?.transactionsChanged).toBe(1)
    expect(s.merchants.get(other.merchantId)).toBeUndefined()
    expect(s.transactions.get(other.tx.id)).toMatchObject({ merchantId: keep.merchantId, category: 'subscriptions' })
    expect(s.add('CARTE 02/04/26 EXMPL STREAM CB*0042', -1599)).toMatchObject({ merchantId: keep.merchantId, key: 'exmpl stream', category: 'subscriptions' })
    expect(s.add('PRLV SEPA EXEMPLESTREAM ECH/010526', -1599).merchantId).toBe(keep.merchantId)
    expect(s.service.merge(keep.merchantId, keep.merchantId, T2)?.transactionsChanged).toBe(0)
    expect(s.service.merge(keep.merchantId, uuid(), T2)).toBeUndefined()
  })

  it('undoes a merge for one alias', () => {
    const s = setup()
    const keep = s.add('CB MONOP 0815 FACT 110326', -1250)
    const other = s.add('CB ATELIER NORDIQUE FACT 010326', -4500)
    s.service.merge(keep.merchantId, other.merchantId, T1)
    expect(s.transactions.get(other.tx.id)?.category).toBe('groceries')
    const detached = s.service.detachAlias(keep.merchantId, 'atelier nordique', T2)
    expect(detached?.merchant).toMatchObject({ key: 'atelier nordique', name: 'Atelier Nordique', category: null, aliases: [] })
    expect(detached?.transactionsChanged).toBe(1)
    expect(s.transactions.get(other.tx.id)).toMatchObject({ merchantId: detached?.merchant.id, category: 'other' })
    expect(s.transactions.get(keep.tx.id)?.merchantId).toBe(keep.merchantId)
    expect(s.merchants.get(keep.merchantId)?.aliases).toEqual([])
    expect(s.add('CB ATELIER NORDIQUE FACT 020326', -100).merchantId).toBe(detached?.merchant.id)
    expect(s.service.detachAlias(keep.merchantId, 'atelier nordique', T2)).toBeUndefined()
  })

  it('renames and annotates without changing what resolves to the merchant', () => {
    const s = setup()
    const r = s.add('PRLV SEPA SALLE EXEMPLE 8842', -3490)
    expect(s.service.rename(r.merchantId, '  My gym ', T1)).toMatchObject({ name: 'My gym', key: r.key, updatedAt: T1 })
    expect(s.service.setNotes(r.merchantId, 'Cancel before June', T1)?.notes).toBe('Cancel before June')
    expect(s.service.setNotes(r.merchantId, '  ', T2)?.notes).toBeNull()
    expect(() => s.service.rename(r.merchantId, '   ', T2)).toThrow(RangeError)
    expect(s.service.rename(uuid(), 'X', T2)).toBeUndefined()
    expect(s.add('PRLV SEPA SALLE EXEMPLE 9001', -3490).merchantId).toBe(r.merchantId)
  })
})
