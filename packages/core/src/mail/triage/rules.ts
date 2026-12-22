// Which of the user's rules apply to a sender (spec §8.3, stage 1). Pure: no clock, no I/O.
import type { Contact } from '@aide/shared'

export type SenderRule = Pick<Contact, 'value' | 'override' | 'role'>

/**
 * What a rule for this address can be written for, the most specific first: the address, its
 * domain, then each domain that one is under. "a@mail.example.org" gives itself,
 * "mail.example.org", "example.org" and "org".
 */
export function senderValues(address: string | null): string[] {
  const value = address?.toLowerCase() ?? ''
  const at = value.lastIndexOf('@')
  if (at < 0) return []
  const values = [value]
  let domain = value.slice(at + 1)
  while (domain !== '') {
    values.push(domain)
    const dot = domain.indexOf('.')
    domain = dot < 0 ? '' : domain.slice(dot + 1)
  }
  return values
}

/** The rules for an address, the most specific first. `rules`: by address or domain. */
export function rulesFor<R extends SenderRule>(address: string | null, rules: ReadonlyMap<string, R>): R[] {
  if (rules.size === 0) return []
  return senderValues(address).flatMap((value) => rules.get(value) ?? [])
}

/** Statements from this sender are imported without asking. No other rule takes that away. */
export const isBank = (rules: readonly SenderRule[]): boolean => rules.some((r) => r.role === 'bank')
