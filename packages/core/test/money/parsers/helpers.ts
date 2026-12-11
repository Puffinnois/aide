import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect } from 'vitest'
import type { ParsedStatement, ParseResult } from '../../../src/money/types.js'

const FIXTURES = fileURLToPath(new URL('../../fixtures/', import.meta.url))

/** A fixture's bytes. The parsers themselves never touch the file system. */
export function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(FIXTURES + name))
}

export function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

export function statementsOf(result: ParseResult): ParsedStatement[] {
  if (!result.ok) expect.fail(`expected statements, got error ${result.error.code} ${result.error.detail ?? ''}`)
  return result.statements
}

export function errorOf(result: ParseResult): { code: string; detail?: string } {
  if (result.ok) expect.fail('expected an error, got statements')
  return result.error
}

/** The warning codes of a statement, in order. */
export function codes(statement: ParsedStatement): string[] {
  return statement.warnings.map((w) => w.code)
}
