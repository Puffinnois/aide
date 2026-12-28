// A message fetched in pieces reads the same as the whole one.
import { describe, expect, it } from 'vitest'
import { parseFetched, parseMessage, textParts, type FetchedPart, type PartStructure } from '../../../src/mail/parse/index.js'
import { FIXTURE_NAMES, messageOf } from '../parse/helpers.js'
import { connectToInbox, startServer } from './helpers.js'

describe('through the connector and the parser', () => {
  it('gives what parseMessage gives, for every well-formed fixture', async () => {
    const server = await startServer()
    // In these, what a real server would describe is anyone's guess: see below.
    const broken = ['bad-base64', 'bad-headers', 'binary-junk', 'no-headers']
    const names = FIXTURE_NAMES.filter((n) => !broken.includes(n))
    const uids = names.map((n) => server.addFixture(n))
    const c = await connectToInbox(server)
    const heads = await c.fetchHeads(uids)
    const texts = await c.fetchTexts(heads)
    for (const [i, head] of heads.entries()) {
      const whole = messageOf(await parseMessage(server.raw(head.uid)))
      const pieces = messageOf(await parseFetched({ ...head, parts: texts.get(head.uid)! }))
      // "Content-Type: garbage" on a file: the server had to call it something.
      if (names[i] === 'attachments') whole.attachments[2]!.type = 'text/plain'
      for (const [j, a] of pieces.attachments.entries()) {
        const real = whole.attachments[j]!
        // Worked out from the encoded size: the padding is not known.
        expect(a.size - real.size, `${names[i]} ${a.part}`).toBeOneOf([0, 1, 2])
        a.size = real.size
      }
      expect(pieces, names[i]).toEqual(whole)
    }
  })

  it('gives a message, and the same headers, for the broken ones', async () => {
    const server = await startServer()
    const names = ['bad-base64', 'bad-headers', 'no-boundary']
    const uids = names.map((n) => server.addFixture(n))
    const c = await connectToInbox(server)
    const heads = await c.fetchHeads(uids)
    const texts = await c.fetchTexts(heads)
    for (const [i, head] of heads.entries()) {
      const whole = messageOf(await parseMessage(server.raw(head.uid)))
      const pieces = messageOf(await parseFetched({ ...head, parts: texts.get(head.uid)! }))
      expect({ ...pieces, attachments: [] }, names[i]).toEqual({ ...whole, attachments: [] })
      expect(pieces.attachments.map((a) => a.name)).toEqual(whole.attachments.map((a) => a.name))
    }
  })
})

const part = (over: Partial<PartStructure>): PartStructure => ({
  type: 'text/plain', params: {}, disposition: '', dispositionParams: {}, contentId: null, encoding: '7bit', size: 10, children: [], ...over,
})
const bytes = (s: string) => new TextEncoder().encode(s)
const header = bytes('Subject: Pieces\r\nFrom: a@b.example\r\n\r\n')
const whole = (s: string | Uint8Array): FetchedPart => ({ bytes: typeof s === 'string' ? bytes(s) : s, cut: false })
const parse = async (structure: PartStructure | null, parts: Record<string, FetchedPart> = {}) => {
  const result = await parseFetched({ header, structure, parts: new Map(Object.entries(parts)) })
  return { message: messageOf(result), warnings: result.ok ? result.warnings.map((w) => w.code) : [] }
}

describe('parseFetched on what a server can give', () => {
  it('reads the headers when there is no structure, or one past the limits', async () => {
    const nest = (depth: number): PartStructure => (depth === 0 ? part({}) : part({ type: 'multipart/mixed', children: [nest(depth - 1)] }))
    const wide = part({ type: 'multipart/mixed', children: Array.from({ length: 300 }, () => part({})) })
    for (const [structure, code] of [[null, 'structure-missing'], [nest(11), 'too-deep'], [wide, 'too-many-parts']] as const) {
      const { message, warnings } = await parse(structure)
      expect(message).toMatchObject({ subject: 'Pieces', text: '', textTruncated: true, attachments: [] })
      expect(warnings).toEqual([code])
      if (structure !== null) expect(textParts(structure)).toEqual([])
    }
    expect(textParts(nest(10))).toHaveLength(1)
    expect(await parseFetched({ header: new Uint8Array(), structure: part({}), parts: new Map() })).toEqual({ ok: false, error: { code: 'message-empty' } })
  })

  it('says when a text part is missing or cut', async () => {
    const both = part({ type: 'multipart/mixed', children: [part({}), part({})] })
    expect(await parse(both, { 1: whole('One.') })).toMatchObject({ message: { text: 'One.', textTruncated: true }, warnings: ['text-part-missing'] })
    // Cut inside the é: the rest must not turn into Windows-1252.
    const cut = { bytes: bytes('L’été').subarray(0, -1), cut: true }
    expect((await parse(part({ params: { charset: 'utf-8' } }), { 1: cut })).message).toMatchObject({ text: 'L’ét', textTruncated: true })
  })

  it('decodes each part by its own encoding, charset and format', async () => {
    const text = async (over: Partial<PartStructure>, content: string | Uint8Array) => (await parse(part(over), { 1: whole(content) })).message.text
    expect(await text({ encoding: 'quoted-printable', params: { charset: 'iso-8859-1' } }, 'caf=E9 =\r\ncr=E8me')).toBe('café crème')
    expect(await text({ encoding: 'base64', params: { charset: 'utf-8' } }, 'w4l0w6k=')).toBe('Été')
    expect(await text({ params: { format: 'flowed' } }, 'one \r\ntwo')).toBe('one two')
    expect(await text({ type: 'text/html' }, '<p>a<script>x</script></p>')).toBe('a')
    // A parameter cannot add a header to the part it describes.
    expect(await text({ params: { charset: 'utf-8"\r\nContent-Transfer-Encoding: base64\r\n' }, encoding: '7bit\r\nX: y' }, 'plain')).toBe('plain')
  })
})
