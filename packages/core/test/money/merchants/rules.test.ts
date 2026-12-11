import { CategorySchema } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import {
  BUILTIN_RULES,
  directionOf,
  foldDescription,
  matchRule,
  MOVEMENT_KINDS,
  normaliseDescription,
  refineKind,
  ruleCategory,
  type MerchantRule,
  type RuleContext,
} from '../../../src/money/merchants/index.js'

/** The context in which a rule should fire on its own pattern. */
function ownContext(rule: MerchantRule): RuleContext {
  const context: RuleContext = {
    key: rule.on === 'text' || rule.match === 'kind' ? 'zzzz' : rule.pattern,
    text: rule.match === 'kind' ? 'zzzz' : rule.pattern,
    kind: rule.match === 'kind' ? (rule.pattern as RuleContext['kind']) : (rule.kinds?.[0] ?? 'unknown'),
  }
  if (rule.direction !== undefined) context.direction = rule.direction
  return context
}

const describeRule = (r: MerchantRule) => `${r.match}:${r.pattern}${r.on === 'text' ? ' (text)' : ''}${r.direction ? ` [${r.direction}]` : ''}${r.kinds ? ` {${r.kinds.join(',')}}` : ''}`

describe('the built-in rule table', () => {
  it('is a reasonable size', () => {
    expect(BUILTIN_RULES.length).toBeGreaterThanOrEqual(150)
    expect(BUILTIN_RULES.length).toBeLessThanOrEqual(400)
  })

  it('uses only valid categories, match types and movement kinds', () => {
    for (const rule of BUILTIN_RULES) {
      expect(CategorySchema.safeParse(rule.category).success, describeRule(rule)).toBe(true)
      expect(['exact', 'prefix', 'token', 'kind']).toContain(rule.match)
      if (rule.match === 'kind') expect(MOVEMENT_KINDS).toContain(rule.pattern)
      for (const kind of rule.kinds ?? []) expect(MOVEMENT_KINDS).toContain(kind)
      if (rule.on === 'text') expect(rule.match).toBe('token')
    }
  })

  it('has no duplicate entry', () => {
    const seen = new Set<string>()
    for (const rule of BUILTIN_RULES) {
      const id = describeRule(rule)
      expect(seen.has(id), id).toBe(false)
      seen.add(id)
    }
  })

  it('writes every key pattern in normalised form, and every text pattern folded', () => {
    for (const rule of BUILTIN_RULES) {
      if (rule.match === 'kind') continue
      expect(rule.pattern, describeRule(rule)).toBe(foldDescription(rule.pattern))
      if (rule.on !== 'text') expect(normaliseDescription(rule.pattern).key, describeRule(rule)).toBe(rule.pattern)
    }
  })

  it('has no shadowed entry: each rule wins on its own pattern', () => {
    for (const rule of BUILTIN_RULES) {
      expect(describeRule(matchRule(ownContext(rule)) as MerchantRule), describeRule(rule)).toBe(describeRule(rule))
    }
  })

  it('has no redundant entry: without it, its own pattern would get another category', () => {
    for (const rule of BUILTIN_RULES) {
      if (rule.match === 'kind') continue
      const others = BUILTIN_RULES.filter((r) => r !== rule)
      expect(ruleCategory(ownContext(rule), others), describeRule(rule)).not.toBe(rule.category)
    }
  })
})

describe('matching and precedence', () => {
  const category = (description: string, amountMinor?: number) => {
    const n = normaliseDescription(description)
    const kind = refineKind(n.kind, amountMinor)
    return ruleCategory({ key: n.key, text: n.text, kind, direction: directionOf(kind, amountMinor) })
  }

  it('prefers the longest pattern', () => {
    expect(category('CB UBER EATS FACT 010326', -2500)).toBe('dining')
    expect(category('CB UBER BV FACT 010326', -1800)).toBe('transport')
    expect(category('PRLV SEPA ENERGIE CARDIO', -4500)).toBe('subscriptions')
    expect(category('PRLV SEPA ENERGIE EXEMPLE SUD', -9000)).toBe('utilities')
  })

  it('matches prefixes and tokens on whole words only', () => {
    expect(category('CB BOULANGER FACT 010326', -29900)).toBe('shopping')
    expect(category('CB BOULANGERIE EXEMPLE FACT 010326', -320)).toBe('groceries')
    expect(category('CB COFFEESHOP EXEMPLE FACT 010326', -320)).toBeNull()
  })

  it('treats a refund from a shop as that shop, and pay as income even from a shop', () => {
    expect(category('CARREFOUR MARKET REMBOURSEMENT', 1999)).toBe('groceries')
    expect(category('VIR SEPA RECU LIDL SALAIRE MARS', 180000)).toBe('income')
    expect(category('VIR SEPA SALAIRE NOUNOU EXEMPLE', -60000)).toBeNull()
  })

  it('uses the movement where the payee alone is ambiguous', () => {
    expect(category('CB TOTALENERGIES 0451 FACT 020326', -6000)).toBe('transport')
    expect(category('PRLV SEPA TOTALENERGIES ELECTRICITE ET GAZ', -7500)).toBe('utilities')
    expect(category('CB PAUL 0123 FACT 010326', -650)).toBe('dining')
    expect(category('VIR SEPA PAUL EXEMPLE', -2000)).toBeNull()
    expect(category('VIR SEPA VERS COMPTE EPARGNE', -20000)).toBe('transfers')
    expect(category('CB CAISSE D EPARGNE FACT 010326', -100)).toBeNull()
    expect(category('VIR SEPA LOYER APPARTEMENT EXEMPLE', -95000)).toBe('rent')
    expect(category('VIR SEPA CAF DU RHONE', 18000)).toBe('income')
  })

  it('falls back to the kind when nothing names the payee', () => {
    expect(category('RETRAIT DAB 10/03/26 LYON 3', -4000)).toBe('cash')
    expect(category('FRAIS TENUE DE COMPTE', -200)).toBe('fees')
    expect(category('INTERETS CREDITEURS', 312)).toBe('income')
    expect(category('CHQ 0001234', -12000)).toBeNull()
    expect(category('VIR SEPA RECU CLAIRE EXEMPLE', 5000)).toBeNull()
  })

  it('reads the direction from the amount, or else from the kind', () => {
    expect(directionOf('card', 1200)).toBe('in')
    expect(directionOf('card')).toBe('out')
    expect(directionOf('transfer')).toBeUndefined()
    expect(directionOf('transfer-in')).toBe('in')
    expect(refineKind('transfer', -10)).toBe('transfer-out')
    expect(refineKind('transfer')).toBe('transfer')
  })
})
