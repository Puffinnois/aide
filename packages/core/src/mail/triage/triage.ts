// Where a message goes and why (spec §8.3, stages 0 and 1). Pure: no clock, no I/O, so a change
// of a rule or a switch runs it again over everything stored.
//
// The first that has something to say decides:
//   1. what the user said of this one message
//   2. the user's rules for its sender, the most specific first: address, domain, parent domain
//   3. what its headers prove, with the switch of that category
//   4. nothing: not sorted
// Within one rule, "always show" and "never show" come before "bank": the first two are about
// the mail, the last about its statements, which are imported all the same.
import type { ImportanceSettings, Triage } from '@aide/shared'
import { readHeaders, type Headers } from './headers.js'
import type { SenderRule } from './rules.js'

export type Correction = 'shown' | 'hidden'

export interface TriageQuestion {
  /** The sender's address. */
  from: string | null
  headers: Headers
  /** As rulesFor gives them. */
  rules: readonly SenderRule[]
  show: ImportanceSettings['show']
  /** What the user said of this message. */
  correction: Correction | null
}

/** The correction a stored result stands for, to keep when it is worked out again. */
export const correctionOf = ({ reason }: Triage): Correction | null =>
  reason === 'shown-by-user' ? 'shown' : reason === 'hidden-by-user' ? 'hidden' : null

export function triage(question: TriageQuestion): Triage {
  const proof = readHeaders(question.from, question.headers)
  const category = proof?.category ?? null
  const ruled = bySender(question.rules)
  if (question.correction === 'hidden') return { stage: 1, group: 'filtered', reason: 'hidden-by-user', category }
  if (question.correction === 'shown') {
    // Back to where unsorted mail is, unless its sender's place is higher.
    return { stage: 1, group: ruled?.group === 'important' ? 'important' : 'unsorted', reason: 'shown-by-user', category }
  }
  if (ruled !== undefined) return { stage: 1, ...ruled, category }
  if (proof === null) return { stage: null, group: 'unsorted', reason: null, category: null }
  return { stage: 0, group: question.show[proof.category] ? 'unsorted' : 'filtered', ...proof }
}

function bySender(rules: readonly SenderRule[]): Pick<Extract<Triage, { stage: 1 }>, 'group' | 'reason'> | undefined {
  for (const { override, role } of rules) {
    if (override === 'always-show') return { group: 'important', reason: 'sender-always-show' }
    if (override === 'never-show') return { group: 'filtered', reason: 'sender-never-show' }
    if (role === 'bank') return { group: 'important', reason: 'sender-bank' }
  }
  return undefined
}
