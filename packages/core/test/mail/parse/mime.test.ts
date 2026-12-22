// Guards what mime.ts takes from inside postal-mime: if an update moves it, this fails first.
import { expect, it } from 'vitest'
import { headerBlockEnd, readMime } from '../../../src/mail/parse/mime.js'
import { PARSE_LIMITS } from '../../../src/mail/parse/index.js'
import { bytes, fixture } from './helpers.js'

it('gives the tree with each part as it was sent, and converts nothing', async () => {
  const { email, root } = await readMime(fixture('alternative'), PARSE_LIMITS)
  expect(root.contentType).toMatchObject({ multipart: 'alternative', parsed: { value: 'multipart/alternative', params: { boundary: 'b1' } } })
  expect(root.childNodes.map((n) => n.contentType.parsed.value)).toEqual(['text/plain', 'text/html'])
  expect(root.childNodes[1]?.getTextContent()).toMatch(/^<html><body><p>Hello/)
  expect(root.childNodes[0]?.content).toBeInstanceOf(ArrayBuffer)
  expect([email.text, email.html, email.attachments]).toEqual([undefined, undefined, []])
})

it('finds the end of the header block', () => {
  const end = (s: string, max = 1000) => headerBlockEnd(bytes(s), max)
  expect(end('A: b\r\n c\r\n\r\nbody')).toBe(12)
  expect(end('A: b\n\nbody')).toBe(6)
  expect(end('A: b')).toBe(4)
  expect(end('A: b\nnot a header\nB: c\n\n')).toBe(5)
  expect(end('From x\nA: b\n\n')).toBe(13)
  expect(end('\nA: b')).toBe(1)
  expect(end('text')).toBe(0)
  expect(end('A: b\n'.repeat(15))).toBe(75)
  expect(end('A: b\n'.repeat(16))).toBeUndefined()
})
