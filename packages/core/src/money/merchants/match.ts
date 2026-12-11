// Matching the rule table. Precedence, highest first:
//   1. rules with a condition (direction or kinds) that holds, over rules without one: "salaire"
//      on money in beats the employer's shop name, TotalEnergies by card beats TotalEnergies;
//   2. among those, the longest pattern: "uber eats" over "uber", "energie cardio" over "energie";
//   3. then exact over prefix over token, the key over the whole text, and table order;
//   4. kind rules (a withdrawal is cash) only when no rule names the payee.
import type { Category } from '@aide/shared'
import { BUILTIN_RULES } from './rules.js'
import type { Direction, MerchantRule, MovementKind, RuleContext } from './types.js'

const MATCH_ORDER = { exact: 0, prefix: 1, token: 2, kind: 3 } as const

function tier(rule: MerchantRule): number {
  if (rule.match === 'kind') return 2
  return rule.direction !== undefined || rule.kinds !== undefined ? 0 : 1
}

/** Whether one rule applies to a context, conditions included. */
export function ruleMatches(rule: MerchantRule, context: RuleContext): boolean {
  if (rule.direction !== undefined && rule.direction !== context.direction) return false
  if (rule.kinds !== undefined && !rule.kinds.includes(context.kind)) return false
  if (rule.match === 'kind') return rule.pattern === context.kind
  const subject = rule.on === 'text' ? context.text : context.key
  switch (rule.match) {
    case 'exact':
      return subject === rule.pattern
    case 'prefix':
      return subject === rule.pattern || subject.startsWith(`${rule.pattern} `)
    case 'token':
      return ` ${subject} `.includes(` ${rule.pattern} `)
  }
}

/** The winning rule for a context, or undefined when none applies. */
export function matchRule(context: RuleContext, rules: readonly MerchantRule[] = BUILTIN_RULES): MerchantRule | undefined {
  let best: MerchantRule | undefined
  for (const rule of rules) {
    if (!ruleMatches(rule, context)) continue
    if (best === undefined || outranks(rule, best)) best = rule
  }
  return best
}

/** The built-in category for a context, or null when no rule knows the payee. */
export function ruleCategory(context: RuleContext, rules: readonly MerchantRule[] = BUILTIN_RULES): Category | null {
  return matchRule(context, rules)?.category ?? null
}

/** Strictly better; equal rules keep table order. */
function outranks(a: MerchantRule, b: MerchantRule): boolean {
  if (tier(a) !== tier(b)) return tier(a) < tier(b)
  if (a.pattern.length !== b.pattern.length) return a.pattern.length > b.pattern.length
  if (a.match !== b.match) return MATCH_ORDER[a.match] < MATCH_ORDER[b.match]
  const onA = a.on === 'text' ? 1 : 0
  const onB = b.on === 'text' ? 1 : 0
  return onA < onB
}

/** Money in or out: the amount's sign, or without one what the kind implies. */
export function directionOf(kind: MovementKind, amountMinor?: number): Direction | undefined {
  if (amountMinor !== undefined && Number.isFinite(amountMinor) && amountMinor !== 0) return amountMinor > 0 ? 'in' : 'out'
  switch (kind) {
    case 'transfer-in':
    case 'deposit':
    case 'cheque-deposit':
    case 'interest':
      return 'in'
    case 'transfer-out':
    case 'card':
    case 'direct-debit':
    case 'bill-payment':
    case 'withdrawal':
    case 'cheque':
    case 'fee':
      return 'out'
    default:
      return undefined
  }
}

/** A transfer whose text gave no direction takes it from the amount. */
export function refineKind(kind: MovementKind, amountMinor?: number): MovementKind {
  if (kind !== 'transfer' || amountMinor === undefined || amountMinor === 0) return kind
  return amountMinor > 0 ? 'transfer-in' : 'transfer-out'
}
