// The mail parser must return a result for any input. A rejection, or `parser-crashed`, fails.
import { MAIL_LIMITS, MailLinkSchema } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { extractPart, htmlToText, parseMessage, type ParseMessageResult } from '../../../src/mail/parse/index.js'
import { bytes, fixture, FIXTURE_NAMES, html, rng, TAG } from './helpers.js'

function check(label: string, result: ParseMessageResult): void {
  if (!result.ok) return expect(result.error.code, label).not.toBe('parser-crashed')
  const m = result.message
  const fine =
    Buffer.byteLength(m.text) <= MAIL_LIMITS.textBytes &&
    m.snippet.length <= MAIL_LIMITS.snippet &&
    m.subject.length <= MAIL_LIMITS.subject &&
    !/(?![\t\n])\p{Cc}/u.test(m.text + m.subject + m.snippet) &&
    (m.sentAt === null || new Date(m.sentAt).toISOString() === m.sentAt) &&
    m.attachments.every((a) => /^[1-9][0-9.]{0,63}$/.test(a.part) && a.type.length <= 127) &&
    m.links.length <= MAIL_LIMITS.links &&
    m.links.every((link) => MailLinkSchema.safeParse(link).success)
  expect(fine, `${label}: ${JSON.stringify(m).slice(0, 2000)}`).toBe(true)
}

async function run(label: string, input: Uint8Array): Promise<void> {
  check(label, await parseMessage(input))
}

const soup = (random: () => number, pieces: readonly string[], max: number) =>
  Array.from({ length: 1 + Math.floor(random() * max) }, () => pieces[Math.floor(random() * pieces.length)]).join('')

const TAGS = [
  '<p>', '</p>', '<div>', '</div>', '<br/>', '<td>', '<tr>', '<li>', '<ul>', '</ul>', '<ol>', '</ol>', '<pre>', '</pre>', '<head>', '</head>',
  '<body>', '<title>', '</title>', '<svg>', '</svg>', '<svg/>', '<template>', '</template>', '<noscript>', '</noscript>', '<script>', '</script>',
  '<style>', '</style>', '<!--', '-->', '<![CDATA[', ']]>', '<!x>', '<div hidden>', '<div style="display:none">',
  '<script>SCRIPTLEAK()</script>', '<style>.STYLELEAK{}</style>', '<img src="https://pix.traceur.example/o.gif" alt="ALTLEAK">',
  '<td background=https://pix.traceur.example/b.png>', '<a href="https://ok.example/1">', "<a href='http://ok.example/2'>", '<a href=javascript:x>', '</a>',
  '&lt;', '&gt;', '&amp;', '&#60;', '&#x3c;', '&', '&#', ';', '<', '< ', '>', '"', "'", '=', '/', 'script', 'img src=x', 'b', ' ', '\n', 'é', '😀', 'bank.example',
]
// Pieces that leave a tag, a quote or a comment open across the next ones.
const BROKEN = ['</', '<!', '<?', '<a href="', "<a href='", '<a href=', '<p title="', '<p ', '<scr', '<script', '</script', '<style', '\0', '\ud800', 'https://ok.example/3']

describe('the mail parser never throws', () => {
  it('on every fixture cut at many points, and with random bytes changed', async () => {
    const random = rng(42)
    for (const name of FIXTURE_NAMES) {
      const full = fixture(name)
      const step = Math.max(1, Math.floor(full.length / 40))
      for (let at = 0; at <= full.length; at += step) {
        await run(`${name}[0:${at}]`, full.subarray(0, at))
        await run(`${name}[${at}:]`, full.subarray(at))
      }
      for (let i = 0; i < 60; i++) {
        const copy = full.slice()
        const changes = 1 + Math.floor(random() * 20)
        for (let c = 0; c < changes; c++) copy[Math.floor(random() * copy.length)] = Math.floor(random() * 256)
        await run(`${name} mutated #${i}`, copy)
        const part = await extractPart(copy, '2')
        if (!part.ok) expect(part.error.code).not.toBe('parser-crashed')
      }
    }
  })

  it('on random bytes', async () => {
    const random = rng(7)
    for (let i = 0; i < 1000; i++) await run(`random #${i}`, Uint8Array.from({ length: Math.floor(random() * 600) }, () => Math.floor(random() * 256)))
  })

  it('on random soups of headers and boundaries', async () => {
    const pieces = [
      'From: ', 'To: ', 'Cc: ', 'Subject: ', 'Date: ', 'Message-ID: ', 'Content-Type: ', 'Content-Disposition: ', 'Content-Transfer-Encoding: ', 'Content-ID: <x>\n',
      'multipart/mixed; boundary=b\n', 'multipart/alternative; boundary="c"\n', 'multipart/digest; boundary=b\n', 'text/plain', 'text/html\n', 'message/rfc822\n',
      '; charset=', 'utf-16le', 'utf-7', 'x-none', '; format=flowed; delsp=yes\n', '; name="a.csv"\n', "; filename*0*=utf-8''%E9; filename*1=b\n", 'attachment\n', 'inline\n',
      'base64\n', 'quoted-printable\n', '=?utf-8?Q?=E9?=', '=?iso-8859-1?B?6Q==?=', '=?', '<a@b.example>', 'x:', ';', ',', '<', '>', '"', '(', ')', '\\', '@',
      '31 Feb 2026 10:00:00 +9999\n', '10 Dec 2026 10:00:00 -0500\n', '\n', '\r\n', '\r', '\n\n', ' ', '\t', '--b\n', '--b--\n', '--c\n', '--c--\n', 'AAAA', '=', '=3D', '\0', 'é',
    ]
    const random = rng(2026)
    for (let i = 0; i < 2000; i++) await run(`header soup #${i}`, bytes(soup(random, pieces, 60)))
  })
})

describe('random tag soup', () => {
  it('leaves no tag and no link but http and https', async () => {
    const random = rng(1866)
    for (let i = 0; i < 3000; i++) {
      const source = soup(random, [...TAGS, ...BROKEN], 40)
      const { text, links } = htmlToText(source)
      expect(TAG.test(text + JSON.stringify(links)), source).toBe(false)
      expect(links.every((l) => /^https?:\/\/ok\.example\//.test(l.url)), source).toBe(true)
      if (i % 10 === 0) await run(source, html(source))
    }
  })

  // Without the broken pieces: after "<p <script>" a browser too shows what follows as text.
  it('leaves nothing of scripts, styles and images', () => {
    const random = rng(99)
    let shown = 0
    for (let i = 0; i < 3000; i++) {
      const source = soup(random, TAGS, 30)
      const result = JSON.stringify(htmlToText(source))
      expect(/LEAK|traceur/.test(result), source).toBe(false)
      if (result.includes('é')) shown++
    }
    // The check means something only if text does come through.
    expect(shown).toBeGreaterThan(200)
  })
})

describe('time in proportion to the input', () => {
  const MB = 1_000_000
  const SHAPES = [
    '<', '<a', '<a ', '<p>', '<a href="x">', '<a href="', '</', '</p', '<!--', '<!', '<![CDATA[', '&', '&a', '&#', '&#x1', '&lt;', '"', '=', ' ', '\n', ' \n', '\u200b ',
    '<svg>', '<template>', '<ol><li>', '<div hidden>', '<table><tr><td>', '<script>', '<script><!--', '<style></style', '<title><', '<head>', '&nbsp;', '<b>a</b>',
    '<a href="https://a.example/">a.b.example', '<p style="display', 'http://', 'https://a.example/x) ', 'a@', '&lt;a.b', '<br>',
  ]

  it('converts a megabyte of any of these', () => {
    for (const shape of SHAPES) {
      const source = shape.repeat(MB / shape.length)
      // No cap on the text, so that all of it is gone through.
      const started = performance.now()
      htmlToText(source, Number.POSITIVE_INFINITY)
      expect(performance.now() - started, JSON.stringify(shape)).toBeLessThan(3000)
    }
  })

  it('parses a megabyte of any of these as a message', async () => {
    for (const shape of SHAPES) {
      const body = shape.repeat(MB / shape.length)
      for (const raw of [html(body), bytes(`\n${body}`), bytes(`To: ${body.slice(0, 200_000).replaceAll('\n', ' ')}\nSubject: ${shape}\n\nx`)]) {
        const started = performance.now()
        await run(JSON.stringify(shape), raw)
        expect(performance.now() - started, JSON.stringify(shape)).toBeLessThan(3000)
      }
    }
  }, 120_000)
})
