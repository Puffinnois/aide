import { EmailSchema, MAIL_LIMITS } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { chooseText, extractPart, PARSE_LIMITS, parseMessage } from '../../../src/mail/parse/index.js'
import { parseMailDate } from '../../../src/mail/parse/date.js'
import { mailStores, newMailbox, T0 } from '../helpers.js'
import { bytes, fixture, FIXTURE_NAMES, html, messageOf } from './helpers.js'

const read = async (name: string) => messageOf(await parseMessage(fixture(name)))
const warnings = async (raw: Uint8Array, limits = {}) => {
  const result = await parseMessage(raw, limits)
  return result.ok ? result.warnings.map((w) => w.code) : [`failed: ${result.error.code}`]
}

describe('headers', () => {
  it('reads addresses, the subject, the date and the Message-ID', async () => {
    expect(await read('alternative')).toMatchObject({
      messageId: '<alt@cabinet.example>',
      from: { name: 'Claire Exemple', address: 'Claire@Cabinet.Example', domain: 'cabinet.example' },
      to: [{ name: 'Camille Exemple', address: 'camille@atelier.example', domain: 'atelier.example' }],
      cc: [
        { name: 'Exemple, Paul', address: 'paul@atelier.example', domain: 'atelier.example' },
        { name: null, address: 'support@cabinet.example', domain: 'cabinet.example' },
      ],
      subject: 'Two documents missing',
      sentAt: '2026-12-10T07:59:00.000Z',
      triageHeaders: {},
    })
  })

  it('decodes French headers: encoded words, raw 8-bit names, folds, groups and garbage', async () => {
    expect(await read('headers-fr')).toMatchObject({
      messageId: '<fr-1@mairie.example>',
      from: { name: 'Hélène Françoise', address: 'helene@Mairie.Example', domain: 'mairie.example' },
      to: [
        { name: 'Zoé', address: 'zoe@mairie.example', domain: 'mairie.example' },
        { name: null, address: 'camille@atelier.example', domain: 'atelier.example' },
      ],
      cc: [
        { name: 'Noël', address: 'noel@mairie.example', domain: 'mairie.example' },
        { name: 'garbage', address: null, domain: null },
        { name: 'a@b', address: 'c@d.example', domain: 'd.example' },
      ],
      subject: 'Résumé de la réunion d’été et la suite',
      sentAt: '2026-12-10T08:59:00.000Z',
      text: "L'été arrive à la mairie.",
    })
  })

  it('keeps the headers triage reads', async () => {
    expect((await read('newsletter')).triageHeaders).toEqual({
      'list-unsubscribe': '<https://news.jardin.example/u/1>, <mailto:unsub@news.jardin.example>',
      'list-unsubscribe-post': 'List-Unsubscribe=One-Click',
      'list-id': 'Lettre du Jardin <lettre.jardin.example>',
      precedence: 'bulk',
      'feedback-id': '42:jardin',
    })
    expect((await read('auto-reply')).triageHeaders).toEqual({ 'auto-submitted': 'auto-replied', 'x-auto-response-suppress': 'All' })
  })

  it('takes the first of a repeated header', async () => {
    const m = messageOf(await parseMessage(bytes('From: a@one.example\nFrom: b@two.example\nPrecedence: list\nPrecedence: bulk\n\nx')))
    expect(m.from.address).toBe('a@one.example')
    expect(m.triageHeaders).toEqual({ precedence: 'list' })
  })

  it('takes out the characters that reverse what is read', async () => {
    const m = messageOf(await parseMessage(bytes('From: "Bank\u202e" <a@b.example>\nSubject: pay\u202egnp.exe\n\nx\u202ey')))
    expect([m.from.name, m.subject, m.text]).toEqual(['Bank', 'paygnp.exe', 'xy'])
  })

  it('survives headers that say nothing', async () => {
    const result = await parseMessage(fixture('bad-headers'))
    expect(messageOf(result)).toMatchObject({ messageId: null, from: { name: null, address: null, domain: null }, sentAt: null, text: 'Still readable.' })
    expect(result.ok && result.warnings).toEqual([{ code: 'date-invalid' }])
  })
})

describe('parseMailDate', () => {
  it.each([
    ['Thu, 10 Dec 2026 08:59:00 +0100', '2026-12-10T07:59:00.000Z'],
    ['10 Dec 2026 08:59 -0330 (Newfoundland)', '2026-12-10T12:29:00.000Z'],
    ['Thu,10 Dec 26 08:59:60 EST', '2026-12-10T13:59:59.000Z'],
    // No zone: UTC, whatever this computer's is.
    ['10 December 2026 08:59:00', '2026-12-10T08:59:00.000Z'],
    ['Thu, 10 Dec 2026 08:59:00 GMT+0200', '2026-12-10T06:59:00.000Z'],
    ['2026-12-10T08:59:00.123Z', '2026-12-10T08:59:00.000Z'],
    ['2026-12-10 08:59:00 +01:00', '2026-12-10T07:59:00.000Z'],
    ['29 Feb 2028 00:00:00 +0000', '2028-02-29T00:00:00.000Z'],
  ])('%s', (header, expected) => expect(parseMailDate(header)).toBe(expected))

  it.each(['', 'yesterday', '31 Feb 2026 10:00:00 +0000', '10 Foo 2026 10:00:00', '10 Dec 2026', '10 Dec 0001 10:00:00', '10 Dec 2026 25:00:00', '10 Dec 9999 23:00:00 -0500', '1766000000', '('.repeat(5000)])(
    'refuses %s',
    (header) => expect(parseMailDate(header)).toBeNull(),
  )
})

describe('bodies', () => {
  it('decodes quoted-printable, base64 and other charsets', async () => {
    expect((await read('quoted-printable')).text).toBe(
      'Café crème : une ligne très longue qui continue sur la suivante = fin.\nVoir https://cafe.example/menu?jour=lundi).',
    )
    expect((await read('base64')).text).toBe('Réunion déplacée à 14 h.\nMerci de confirmer.')
    expect((await read('charset-1252')).text).toBe('Prix : 12 € – œuvre d’art')
  })

  it('prefers the text part, and gives its links the labels of the HTML', async () => {
    const m = await read('alternative')
    expect(m.text).toContain('> Quoted earlier line')
    expect(m.links).toEqual([
      { label: 'your client area', url: 'https://espace.cabinet.example/docs?a=1', host: 'espace.cabinet.example', mismatch: false },
    ])
    expect(m.snippet).toBe('Hello Camille, I still need two documents, see https://espace.cabinet.example/docs?a=1.')
  })

  it('reads the HTML when the text part is a stub', async () => {
    const m = await read('newsletter')
    expect(m.text).toMatch(/^Les semis de janvier\n\nEn janvier, on sème les poireaux/)
    expect(m.text).toContain('\n\n- Poireaux\n- Oignons\n\n1. Semer\n2. Arroser\n\nLégume | Date\nPoireau | 15 janvier\n')
    expect(m.links.map((l) => [l.label, l.host])).toEqual([
      ['Lire la suite', 'click.traceur.example'],
      [null, 'click.traceur.example'],
      [null, 'news.jardin.example'],
    ])
  })

  it('chooses between the two', () => {
    const long = '<p>' + 'Beaucoup de texte. '.repeat(40)
    expect(chooseText('Oui, à demain.', '<p>Oui, <b>à demain</b>.').text).toBe('Oui, à demain.')
    expect(chooseText(' \u200b\n', long).text).toMatch(/^Beaucoup/)
    expect(chooseText('See online', long).text).toMatch(/^Beaucoup/)
    expect(chooseText('👍', '<img src="https://x.example/a.png">').text).toBe('👍')
    expect(chooseText('<html><body><p>Hi</p>', '').text).toBe('Hi')
    expect(chooseText('Long enough. '.repeat(40), long.repeat(9)).text).toMatch(/^Long/)
    expect(chooseText('', '').text).toBe('')
  })

  it('finds links in plain text, without what the sentence adds', async () => {
    const m = messageOf(
      await parseMessage(bytes('\nSee <https://a.example/x>, (http://b.example/y), https://c.example/w_(z) and HTTPS://D.example. ftp://e.example javascript:x https:// http://[bad')),
    )
    expect(m.links.map((l) => l.url)).toEqual(['https://a.example/x', 'http://b.example/y', 'https://c.example/w_(z)', 'https://d.example/'])
    expect(m.links.every((l) => l.label === null && !l.mismatch)).toBe(true)
  })

  it('shows the first meaningful lines in the snippet', async () => {
    const snippet = async (text: string) => messageOf(await parseMessage(bytes(`\n${text}`))).snippet
    expect(await snippet('------\n> quoted\nhttps://a.example/\n\nReal words\u00ad\u200b \u200b here.\n-- \nClaire')).toBe('Real words here.')
    expect(await snippet('> only quotes')).toBe('> only quotes')
    expect(await snippet('👍')).toBe('👍')
    expect((await snippet('mot '.repeat(500))).length).toBeLessThanOrEqual(MAIL_LIMITS.snippet)
  })
})

describe('attachments', () => {
  it('lists name, type, size and part, never the content', async () => {
    const m = await read('attachments')
    expect(m.subject).toBe('Votre relevé')
    // The first text stays the body though it has a name; the later named one is a file.
    expect(m.text).toBe('Votre relevé est joint.')
    expect(m.attachments).toEqual([
      { part: '2', name: 'relevé décembre.csv', type: 'text/csv', size: 51, inline: false },
      { part: '3', name: 'notes.txt', type: 'text/plain', size: 29, inline: false },
      { part: '4', name: 'invoicefdp.exe', type: 'application/octet-stream', size: 1, inline: false },
      { part: '5', name: null, type: 'text/calendar', size: 15, inline: false },
    ])
  })

  it('numbers nested parts as IMAP does, and leaves an attached message closed', async () => {
    const m = await read('nested')
    expect(m.text).toBe('The plans are attached, with the earlier message.\n\nSent from my invented phone.')
    expect(m.attachments).toEqual([
      { part: '1.2', name: 'logo.png', type: 'image/png', size: 8, inline: true },
      { part: '2', name: null, type: 'message/rfc822', size: expect.any(Number) as number, inline: false },
      { part: '3', name: 'plans étage.pdf', type: 'application/pdf', size: 17, inline: false },
    ])
  })

  it('hands over one part by its id', async () => {
    const got = await extractPart(fixture('attachments'), '2')
    expect(got).toMatchObject({ ok: true, part: { part: '2', name: 'relevé décembre.csv', type: 'text/csv' } })
    expect(got.ok && new TextDecoder().decode(got.part.bytes)).toBe('Date;Libellé;Montant\n10/12/2026;Boulangerie;-3,20\n')
    for (const part of ['9', '', '1.1', '../2']) {
      expect(await extractPart(fixture('attachments'), part)).toEqual({ ok: false, error: { code: 'part-not-found' } })
    }
    expect(await extractPart(fixture('attachments'), '2', { extractBytes: 50 })).toMatchObject({ ok: false, error: { code: 'part-too-large' } })
    expect(await extractPart(fixture('nesting-bomb'), '1')).toEqual({ ok: false, error: { code: 'too-deep' } })
    expect(await extractPart(new Uint8Array(), '1')).toEqual({ ok: false, error: { code: 'message-empty' } })
  })
})

describe('malformed and oversized messages', () => {
  it('reads what is there', async () => {
    expect(await read('bad-base64')).toMatchObject({ text: 'See the file.', attachments: [{ part: '2', name: 'a.pdf', size: 18 }] })
    expect((await read('no-boundary')).text).toBe('The body is still here.')
    expect((await read('boundary-never-appears')).text).toBe('The body is still here.')
    expect(await warnings(fixture('boundary-never-appears'))).toEqual(['parts-missing'])
    expect(await read('no-headers')).toMatchObject({ from: { address: null }, subject: '', text: 'Just a line of text\nand another one.' })
    expect(await warnings(fixture('no-headers'))).toEqual(['no-headers'])
    expect(await warnings(fixture('binary-junk'))).toEqual(['no-headers'])
    expect(await parseMessage(new Uint8Array())).toEqual({ ok: false, error: { code: 'message-empty' } })
  })

  it('keeps the headers alone past a limit on the body', async () => {
    const result = await parseMessage(fixture('nesting-bomb'))
    expect(result.ok && result.warnings).toEqual([{ code: 'too-deep' }])
    expect(messageOf(result)).toMatchObject({ subject: 'Nesting bomb', from: { name: 'Claire Exemple' }, text: '', textTruncated: true, attachments: [] })

    const plain = fixture('alternative')
    const large = await parseMessage(plain, { messageBytes: plain.length - 1 })
    expect(messageOf(large)).toMatchObject({ subject: 'Two documents missing', text: '', textTruncated: true })
    expect(await warnings(plain, { messageBytes: plain.length - 1 })).toEqual(['message-too-large'])
    expect(await warnings(plain, { messageBytes: plain.length })).toEqual([])
    expect(await warnings(plain, { lines: 5 })).toEqual(['too-many-lines'])
    expect(await warnings(plain, { parts: 2 })).toEqual(['too-many-parts'])
  })

  it('refuses a header bomb, whatever its shape', async () => {
    const size = PARSE_LIMITS.headerBytes
    for (const bomb of ['X: y\n'.repeat(size / 64 + 1), `Subject: ${'a'.repeat(size)}\n`, `Subject: a\n${' b\n'.repeat(size / 64)}`]) {
      expect(await warnings(bytes(`${bomb}From: a@b.example\n\nx`))).toEqual(['failed: headers-too-large'])
    }
    const inParts = `Subject: s\nContent-Type: multipart/mixed; boundary=b\n\n--b\n${'X: y\n'.repeat(size / 64)}\nx\n--b--`
    expect(await warnings(bytes(inParts))).toEqual(['too-many-parts'])
  })

  it('cuts an oversized part and an oversized text', async () => {
    const part = `Content-Type: multipart/mixed; boundary=b\n\n--b\n\n${'é'.repeat(5000)}\n--b\nContent-Type: application/pdf\n\nx\n--b--`
    const cut = await parseMessage(bytes(part), { textPartBytes: 1001 })
    expect(cut.ok && cut.warnings.map((w) => w.code)).toEqual(['text-part-cut'])
    expect(messageOf(cut)).toMatchObject({ textTruncated: true, attachments: [{ part: '2' }] })
    // Still read as UTF-8, though the limit falls inside a character.
    expect(messageOf(cut).text).toBe('é'.repeat(500))

    for (const raw of [bytes(`\n${'é '.repeat(200_000)}`), html('<p>é '.repeat(200_000))]) {
      const m = messageOf(await parseMessage(raw))
      expect(m.textTruncated).toBe(true)
      expect(Buffer.byteLength(m.text)).toBeLessThanOrEqual(MAIL_LIMITS.textBytes)
    }
  })
})

it('gives the store what it takes, for every fixture', async () => {
  const s = mailStores()
  const mailboxId = s.mailboxes.create(newMailbox(), T0).id
  for (const [i, name] of FIXTURE_NAMES.entries()) {
    const m = await read(name)
    const id = s.emails.insert({ ...m, mailboxId, uidValidity: 1, uid: i + 1, receivedAt: T0 }, T0)
    const stored = EmailSchema.parse(s.emails.get(id))
    expect(stored, name).toMatchObject({ subject: m.subject, sentAt: m.sentAt, text: m.text, snippet: m.snippet, textTruncated: m.textTruncated })
    expect(stored.links, name).toEqual(m.links.map(({ mismatch, ...link }) => (mismatch ? { ...link, mismatch } : link)))
    expect(stored.attachments.map((a) => a.name), name).toEqual(m.attachments.map((a) => a.name))
  }
})
