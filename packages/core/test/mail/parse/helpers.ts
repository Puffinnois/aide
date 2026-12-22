import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect } from 'vitest'
import type { ParsedMessage, ParseMessageResult } from '../../../src/mail/parse/index.js'

const FIXTURES = fileURLToPath(new URL('../../fixtures/mail/', import.meta.url))

export const FIXTURE_NAMES = readdirSync(FIXTURES).filter((f) => f.endsWith('.eml')).map((f) => f.slice(0, -4)).sort()

export const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(`${FIXTURES}${name}.eml`))

export const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

export const html = (body: string): Uint8Array => bytes(`From: a@b.example\nContent-Type: text/html; charset=utf-8\n\n${body}`)

export function messageOf(result: ParseMessageResult): ParsedMessage {
  if (!result.ok) expect.fail(`expected a message, got ${result.error.code} ${result.error.detail ?? ''}`)
  return result.message
}

/** A "<" that would open a tag, other than an address between angle brackets. */
export const TAG = /<(?![\w.+-]{1,64}@[\w.-]{1,255}>)[a-z/!?]/i

// Deterministic, so a failure can be reproduced: mulberry32.
export function rng(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
