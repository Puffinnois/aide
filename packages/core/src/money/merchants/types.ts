import type { Category } from '@aide/shared'

/**
 * What kind of movement a description reads as, from its payment-rail prefix. `transfer` is a
 * transfer whose direction the text does not say; the amount's sign tells it.
 */
export const MOVEMENT_KINDS = [
  'card',
  'direct-debit',
  'bill-payment',
  'transfer',
  'transfer-in',
  'transfer-out',
  'withdrawal',
  'deposit',
  'cheque',
  'cheque-deposit',
  'fee',
  'interest',
  'unknown',
] as const
export type MovementKind = (typeof MOVEMENT_KINDS)[number]

export interface NormalisedDescription {
  /** Stable merchant identity: lower case, no accents, words separated by one space. Never empty. */
  key: string
  /** Display name. Normalising it gives the same key. */
  name: string
  kind: MovementKind
  /** The whole description folded like a key, references included: what `text` rules read. */
  text: string
}

/** Money in or money out, from the amount's sign or, without an amount, from the kind. */
export type Direction = 'in' | 'out'

/** What a rule is matched against. */
export interface RuleContext {
  key: string
  text: string
  kind: MovementKind
  direction?: Direction
}

export type RuleMatch = 'exact' | 'prefix' | 'token' | 'kind'

/**
 * One built-in rule. `exact`: the key is the pattern. `prefix`: the key starts with the
 * pattern's words. `token`: the pattern's words appear together anywhere in the key (or the
 * folded description, with `on: 'text'`). `kind`: the movement kind is the pattern.
 */
export interface MerchantRule {
  match: RuleMatch
  pattern: string
  category: Category
  on?: 'key' | 'text'
  /** Only for money in, or only for money out. */
  direction?: Direction
  /** Only for these kinds of movement. */
  kinds?: readonly MovementKind[]
}
