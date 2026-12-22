// Stages 0 and 1 as tables: which headers, rules and switches lead where, and why.
import { readdirSync, readFileSync } from 'node:fs'
import { DEFAULT_IMPORTANCE, HEADER_REASONS, RULE_REASONS, TriageSchema, UNSORTED, type Triage } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { parseMessage } from '../../../src/mail/parse/index.js'
import { isNoReply, readHeaders, rulesFor, senderValues, triage, type Headers, type SenderRule, type TriageQuestion } from '../../../src/mail/triage/index.js'
import { fixture, messageOf } from '../parse/helpers.js'

const PERSON = 'claire@cabinet.example'
const NO_REPLY = 'no-reply@colis-pronto.example'
const ONE_CLICK = 'List-Unsubscribe=One-Click'

const seen = new Set<string>()
/** Triage with nothing said by the user unless given, checked against the contract. */
function decide(question: Partial<TriageQuestion>): Triage {
  const result = triage({ from: PERSON, headers: {}, rules: [], show: DEFAULT_IMPORTANCE.show, correction: null, ...question })
  if (result.reason !== null) seen.add(result.reason)
  return TriageSchema.parse(result)
}

describe('stage 0, from the headers', () => {
  const table: [what: string, from: string, headers: Headers, expected: string | null][] = [
    ['an out-of-office answer', PERSON, { 'auto-submitted': 'auto-replied (vacation)' }, 'automated auto-replied'],
    ['an answer marked the old way', PERSON, { precedence: 'auto_reply' }, 'automated auto-replied'],
    ['an automatic answer from a no-reply address', NO_REPLY, { 'auto-submitted': 'Auto-Replied; owner-email="a@b.example"' }, 'automated auto-replied'],
    ['a program', PERSON, { 'auto-submitted': 'auto-generated' }, 'automated auto-generated'],
    ['a program that says so in another way', PERSON, { 'auto-submitted': 'auto-notified; x=1' }, 'automated auto-generated'],
    ['a notice with an unsubscribe header', PERSON, { 'auto-submitted': 'auto-generated', 'list-unsubscribe': '<https://x.example>' }, 'automated auto-generated'],
    ['a no-reply address', NO_REPLY, {}, 'automated no-reply-address'],
    ['a no-reply address, marked as bulk', NO_REPLY, { precedence: 'bulk' }, 'automated no-reply-address'],
    ['a no-reply address on a named list', NO_REPLY, { 'list-id': '<l.example>' }, 'automated no-reply-address'],
    ['an unsubscribe header', PERSON, { 'list-unsubscribe': '<mailto:u@x.example>' }, 'newsletter list-unsubscribe'],
    ['an unsubscribe header from a no-reply address', NO_REPLY, { 'list-unsubscribe': '<https://x.example>', precedence: 'bulk' }, 'newsletter list-unsubscribe'],
    ['a mass mailing that calls itself a list', PERSON, { precedence: 'list', 'list-unsubscribe': '<https://x.example>', 'list-unsubscribe-post': ONE_CLICK }, 'newsletter list-unsubscribe'],
    ['the same, with a campaign number', PERSON, { precedence: 'list', 'list-unsubscribe': '<https://x.example>', 'feedback-id': '42:x' }, 'newsletter list-unsubscribe'],
    ['a list that takes no messages', PERSON, { precedence: 'list', 'list-post': 'NO (announcements)', 'list-unsubscribe': '<https://x.example>' }, 'newsletter list-unsubscribe'],
    ['a list with nothing but its name', PERSON, { 'list-id': 'News <n.example>' }, 'newsletter list-id'],
    ['a named list, marked as bulk', PERSON, { 'list-id': 'News <n.example>', precedence: 'bulk' }, 'newsletter list-id'],
    ['bulk', PERSON, { precedence: 'Bulk' }, 'promotion bulk-precedence'],
    ['junk', PERSON, { precedence: 'junk' }, 'promotion bulk-precedence'],

    ['a person', PERSON, {}, null],
    ['a person whose program says it is none', PERSON, { 'auto-submitted': 'no' }, null],
    ['empty headers', PERSON, { 'auto-submitted': ' ', 'list-unsubscribe': '', 'list-id': ' ', precedence: '' }, null],
    ['a server that asks for no automatic answer', PERSON, { 'x-auto-response-suppress': 'All' }, null],
    ['an important message', PERSON, { precedence: 'first-class' }, null],
    ['a campaign number alone', PERSON, { 'feedback-id': '42:x' }, null],
    ['a reply on a discussion list', PERSON, { precedence: 'list', 'list-id': '<l.example>', 'list-post': '<mailto:l@x.example>', 'list-unsubscribe': '<mailto:u@x.example>' }, null],
    ['the same on a list marked as bulk', PERSON, { precedence: 'bulk', 'list-post': '<mailto:l@x.example>', 'list-unsubscribe': '<mailto:u@x.example>' }, null],
    ['a discussion list that does not say where to write', PERSON, { precedence: 'list', 'list-id': '<l.example>', 'list-unsubscribe': '<mailto:u@x.example>' }, null],
    ['"Precedence: list" alone', PERSON, { precedence: 'list' }, null],
    ['no sender', '', {}, null],
  ]
  it.each(table)('%s', (_, from, headers, expected) => {
    const proof = readHeaders(from, headers)
    expect(proof === null ? null : `${proof.category} ${proof.reason}`).toBe(expected)
    const result = decide({ from, headers })
    if (proof === null) expect(result).toEqual(UNSORTED)
    else expect(result).toEqual({ stage: 0, group: proof.category === 'automated' ? 'unsorted' : 'filtered', ...proof })
  })

  it.each([
    ['newsletter', 'newsletter list-unsubscribe'],
    ['auto-reply', 'automated auto-replied'],
    ['promotion', 'promotion bulk-precedence'],
    ['parcel', 'automated no-reply-address'],
    ['discussion-list', null],
    ['alternative', null],
    ['headers-fr', null],
    ['no-headers', null],
  ])('the message %s.eml', async (name, expected) => {
    const { from, triageHeaders } = messageOf(await parseMessage(fixture(name)))
    const { category, reason } = decide({ from: from.address, headers: triageHeaders })
    expect(reason === null ? null : `${category} ${reason}`).toBe(expected)
  })

  it.each([
    'noreply', 'no-reply', 'no_reply', 'no.reply', 'NoReply', 'noreply2', 'no-reply+4f2a', 'colis-noreply', 'noreply-fr', 'donotreply', 'do-not-reply', 'do_not_reply', 'dont-reply', 'not-reply', 'never-reply',
    'nepasrepondre', 'ne-pas-repondre', 'ne_pas_repondre', 'ne.pas.répondre', 'nepasrepondre-info', 'service.nepasrepondre', 'noreponse', 'pas-de-reponse', 'sans-reponse', 'no-responder',
  ])('%s@ takes no reply', (local) => expect(isNoReply(`${local}@x.example`)).toBe(true))

  it.each(['reply', 'reno.reply', 'jeannoreply', 'noreplyton', 'casino-reply', 'aline.list', 'liste', 'n.o.reply-to', 'repondre', 'noemie', 'info', 'ne-pas'])(
    '%s@ is not a no-reply address', (local) => expect(isNoReply(`${local}@x.example`)).toBe(false))

  it('looks at what is before the last @ only', () => {
    expect(isNoReply('claire@users.noreply.example')).toBe(false)
    expect(isNoReply('claire@noreply')).toBe(false)
    expect(isNoReply('noreply')).toBe(false)
    expect(isNoReply(null)).toBe(false)
  })
})

describe('stage 1, from the user', () => {
  const rule = (value: string, fields: Partial<SenderRule>): SenderRule => ({ value, override: null, role: null, ...fields })
  const always = { override: 'always-show' } as const
  const never = { override: 'never-show' } as const
  const bank = { role: 'bank' } as const
  const newsletter = { 'list-unsubscribe': '<https://x.example>' }
  const from = 'a@mail.example.org'

  const table: [what: string, rules: SenderRule[], headers: Headers, expected: string][] = [
    ['always show', [rule(from, always)], {}, 'important sender-always-show null'],
    ['always show beats the headers', [rule(from, always)], newsletter, 'important sender-always-show newsletter'],
    ['never show', [rule(from, never)], {}, 'filtered sender-never-show null'],
    ['a bank', [rule(from, bank)], {}, 'important sender-bank null'],
    ['a bank beats the headers', [rule(from, bank)], newsletter, 'important sender-bank newsletter'],
    ['never show beats the bank on one rule', [rule(from, { ...never, ...bank })], {}, 'filtered sender-never-show null'],
    ['always show gives the reason of a bank always shown', [rule(from, { ...always, ...bank })], {}, 'important sender-always-show null'],
    ['a domain', [rule('mail.example.org', never)], {}, 'filtered sender-never-show null'],
    ['a domain covers those under it', [rule('example.org', never)], {}, 'filtered sender-never-show null'],
    ['an address beats its domain', [rule('mail.example.org', never), rule(from, always)], {}, 'important sender-always-show null'],
    ['a bank by address beats a domain never shown', [rule('mail.example.org', never), rule(from, bank)], {}, 'important sender-bank null'],
    ['a longer domain beats a shorter one', [rule('example.org', always), rule('mail.example.org', never)], {}, 'filtered sender-never-show null'],
    ['a contact without a rule leaves it to the next', [rule(from, {}), rule('example.org', always)], {}, 'important sender-always-show null'],
    ['a look-alike', [rule('ample.org', never), rule('mail.example.org.evil.example', never), rule('b@mail.example.org', never)], {}, 'unsorted null null'],
  ]
  it.each(table)('%s', (_, rules, headers, expected) => {
    const { group, reason, category } = decide({ from, headers, rules: rulesFor(from, new Map(rules.map((r) => [r.value, r]))) })
    expect(`${group} ${reason} ${category}`).toBe(expected)
  })

  it('names the senders a rule can be about, the most specific first', () => {
    expect(senderValues('A@Mail.Example.org')).toEqual(['a@mail.example.org', 'mail.example.org', 'example.org', 'org'])
    expect(senderValues('"x@example.org"@evil.example')).toEqual(['"x@example.org"@evil.example', 'evil.example', 'example'])
    expect(senderValues('nobody')).toEqual([])
    expect(senderValues(null)).toEqual([])
  })

  it.each([
    ['newsletter', newsletter],
    ['promotion', { precedence: 'bulk' }],
    ['automated', { 'auto-submitted': 'auto-generated' }],
  ] as const)('the switch of %s decides for its mail alone', (category, headers) => {
    for (const on of [true, false]) {
      const show = { newsletter: !on, promotion: !on, automated: !on, [category]: on }
      expect(decide({ headers, show })).toMatchObject({ stage: 0, group: on ? 'unsorted' : 'filtered', category })
      // An override always wins.
      expect(decide({ headers, show, rules: [rule(from, always)] }).group).toBe('important')
      expect(decide({ headers, show, rules: [rule(from, never)] }).group).toBe('filtered')
    }
  })

  it('puts what was said of one message before everything', () => {
    expect(decide({ correction: 'shown', headers: newsletter })).toEqual({ stage: 1, group: 'unsorted', reason: 'shown-by-user', category: 'newsletter' })
    expect(decide({ correction: 'shown', rules: [rule(from, never)] })).toMatchObject({ group: 'unsorted', reason: 'shown-by-user' })
    expect(decide({ correction: 'shown', rules: [rule(from, always)] })).toMatchObject({ group: 'important', reason: 'shown-by-user' })
    expect(decide({ correction: 'hidden', rules: [rule(from, always)] })).toEqual({ stage: 1, group: 'filtered', reason: 'hidden-by-user', category: null })
  })
})

it('gives every reason of the contract', () => {
  expect([...seen].sort()).toEqual([...HEADER_REASONS, ...RULE_REASONS].sort())
})

it('is pure: imports types and itself only, and reads no clock', () => {
  const folder = new URL('../../../src/mail/triage/', import.meta.url)
  const files = readdirSync(folder)
  expect(files.sort()).toEqual(['headers.ts', 'index.ts', 'rules.ts', 'triage.ts'])
  for (const file of files) {
    const source = readFileSync(new URL(file, folder), 'utf8')
    const imports = [...source.matchAll(/^(?:import|export) (type )?.*? from '(.+)'$/gm)].map((m) => `${m[1] ?? ''}${m[2]}`)
    for (const from of imports) expect(from, file).toMatch(/^(?:type @aide\/shared|(?:type )?\.\/(?:headers|rules|triage)\.js)$/)
    expect(source.match(/\bimport\b/g)?.length ?? 0, file).toBe([...source.matchAll(/^import /gm)].length)
    expect(source.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, ''), file).not.toMatch(/\bDate\b|Math\.random|\bprocess\b|\bfetch\b|\brequire\b|globalThis|performance/)
  }
})
