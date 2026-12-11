import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { vi } from 'vitest'
import type { FetchLike } from '../../../src/money/rates/ecb.js'

/** A real eurofxref-daily.xml of 11 Dec 2026, as the ECB served it: public reference data. */
export const ECB_FIXTURE = readFileSync(join(import.meta.dirname, '..', '..', 'fixtures', 'rates', 'ecb-2026-12-11.xml'), 'utf8')

/** A fake fetch answering every call with this body. */
export const answering = (body: string | Uint8Array, init: ResponseInit = {}) => vi.fn<FetchLike>(async () => new Response(body, init))

/** A fake fetch that fails like an offline machine. */
export const offline = () => vi.fn<FetchLike>(async () => Promise.reject(new TypeError('fetch failed')))

/** A fake fetch that fails the test if it is ever called. */
export const mustNotFetch = () =>
  vi.fn<FetchLike>(async () => {
    throw new Error('the exchange rates were fetched although no account needs them')
  })
