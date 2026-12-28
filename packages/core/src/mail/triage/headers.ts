// Triage stage 0 (spec §8.3): what the headers of a message prove about it, and nothing more.
// Pure: no clock, no I/O.
//
// The first line that holds decides:
//   1. Auto-Submitted: auto-replied, or Precedence: auto_reply   automated   auto-replied
//   2. Auto-Submitted with anything else but "no"                automated   auto-generated
//   3. a no-reply address, without List-Unsubscribe              automated   no-reply-address
//   4. a discussion list                                         (nothing)
//   5. List-Unsubscribe                                          newsletter  list-unsubscribe
//   6. List-Id                                                   newsletter  list-id
//   7. Precedence: bulk or junk                                  promotion   bulk-precedence
// Anything else, "Precedence: list" alone included, proves nothing.
//
// Newsletter or promotion: headers do not tell what a message is about. One that offers to
// unsubscribe, or names its list, was sent to subscribers and is called a newsletter, whatever it
// sells. One marked as bulk with neither is called a promotion.
//
// A person writing to a discussion list must not be filtered, and such lists add List-Id,
// List-Unsubscribe and "Precedence: list" to what their members write. Two things tell them from
// a newsletter: List-Post with an address (RFC 2369: the list takes messages from its members;
// an announcement list says "NO"), or "Precedence: list" without the marks of a mass mailing
// (List-Unsubscribe-Post, Feedback-ID).
//
// Mail written by a program is tested before bulk mail: a bank's notice with an unsubscribe
// header is then shown by default, and a wrongly shown message costs less than a hidden one.
//
// Not read as proof: X-Auto-Response-Suppress, which only asks for no automatic answer and which
// some servers add to what people write.
import type { MailCategory, Triage } from '@aide/shared'

/** By lower-case name. Those of TRIAGE_HEADERS are kept with an email. */
export type Headers = Readonly<Record<string, string | undefined>>

export interface HeaderProof {
  category: MailCategory
  reason: Extract<Triage, { stage: 0 }>['reason']
}

// The whole local part, or words of it between separators: "colis-noreply", "no-reply+4f2",
// "ne-pas-repondre", "noreply2". Never letters inside a word: "reno.reply" and "jeannoreply" are names.
const NO_REPLY =
  /^(?:.*[._+-])?(?:(?:no|not|do[._-]?not|dont|never)[._-]?reply|ne[._-]?pas[._-]?repondre|(?:no|pas[._-]?de|sans)[._-]?reponse|no[._-]?responder)\d*(?:[._+-].*)?$/

export function isNoReply(address: string | null): boolean {
  if (address === null || !address.includes('@')) return false
  const local = address.slice(0, address.lastIndexOf('@')).toLowerCase()
  return NO_REPLY.test(local.normalize('NFD').replace(/\p{M}/gu, ''))
}

/** The first word of a header, without its parameters or comments: "auto-replied (vacation)". */
const wordOf = (value: string | undefined): string => /^[^\s;(,]+/.exec(value?.trim().toLowerCase() ?? '')?.[0] ?? ''

const has = (value: string | undefined): boolean => value !== undefined && value.trim() !== ''

function isDiscussion(headers: Headers, precedence: string): boolean {
  const post = headers['list-post']
  if (has(post)) return wordOf(post) !== 'no'
  return precedence === 'list' && !has(headers['list-unsubscribe-post']) && !has(headers['feedback-id'])
}

export function readHeaders(from: string | null, headers: Headers): HeaderProof | null {
  const submitted = wordOf(headers['auto-submitted'])
  const precedence = wordOf(headers['precedence']).replace('-', '_')
  if (submitted === 'auto-replied' || precedence === 'auto_reply') return { category: 'automated', reason: 'auto-replied' }
  if (submitted !== '' && submitted !== 'no') return { category: 'automated', reason: 'auto-generated' }
  const unsubscribe = has(headers['list-unsubscribe'])
  if (!unsubscribe && isNoReply(from)) return { category: 'automated', reason: 'no-reply-address' }
  if (isDiscussion(headers, precedence)) return null
  if (unsubscribe) return { category: 'newsletter', reason: 'list-unsubscribe' }
  if (has(headers['list-id'])) return { category: 'newsletter', reason: 'list-id' }
  if (precedence === 'bulk' || precedence === 'junk') return { category: 'promotion', reason: 'bulk-precedence' }
  return null
}
