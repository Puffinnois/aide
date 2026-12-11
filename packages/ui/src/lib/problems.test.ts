import { describe, expect, it, vi } from 'vitest'
import { CoreError, createCoreClient } from './core'
import { classify, ProblemStore } from './problems'
import { createQueryClient } from './queryClient'
import { moneyKeys } from './queryKeys'

const endpoint = { apiBase: 'http://127.0.0.1:4100', token: 't' }
const json = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))

describe('classify', () => {
  it('tells auth, schema and reachability problems apart', () => {
    expect(classify(new CoreError('UNAUTHORIZED', 'x')).kind).toBe('auth')
    expect(classify(new CoreError('BAD_HOST', 'x')).kind).toBe('auth')
    expect(classify(new CoreError('http_401', 'x')).kind).toBe('auth')
    expect(classify(new CoreError('invalid_response', 'x')).kind).toBe('schema')
    expect(classify(new CoreError('unreachable', 'x')).kind).toBe('unreachable')
    expect(classify(new CoreError('CONFLICT', 'x'))).toEqual({ kind: 'failed', code: 'CONFLICT' })
    expect(classify(new Error('boom'))).toEqual({ kind: 'failed', code: 'unknown' })
  })
})

describe('the problem store behind the query cache', () => {
  async function run(fetch: ReturnType<typeof json> | (() => Promise<Response>)) {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const problems = new ProblemStore()
    const qc = createQueryClient(problems)
    const client = createCoreClient(endpoint, { fetch })
    await qc.fetchQuery({ queryKey: moneyKeys.accounts(), queryFn: () => client.listAccounts(), retry: false }).catch(() => {})
    return { problems, qc, client }
  }

  it('records a refused token', async () => {
    const { problems } = await run(json(401, { error: { code: 'UNAUTHORIZED', message: 'Missing or invalid token' } }))
    expect(problems.get()).toEqual({ kind: 'auth', code: 'UNAUTHORIZED' })
  })

  it('records an answer that breaks the contract', async () => {
    const { problems } = await run(json(200, { items: [{ id: 'not-a-uuid' }] }))
    expect(problems.get()).toEqual({ kind: 'schema', code: 'invalid_response' })
  })

  it('records an unreachable core, and clears once a request succeeds', async () => {
    const { problems, qc } = await run(async () => {
      throw new TypeError('fetch failed')
    })
    expect(problems.get()?.kind).toBe('unreachable')
    const listener = vi.fn()
    problems.subscribe(listener)
    await qc.fetchQuery({ queryKey: ['money', 'other'], queryFn: async () => 1 })
    expect(problems.get()).toBeNull()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('records a failed mutation', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const problems = new ProblemStore()
    const qc = createQueryClient(problems)
    const client = createCoreClient(endpoint, { fetch: json(409, { error: { code: 'CONFLICT', message: 'Resolved' } }) })
    await qc
      .getMutationCache()
      .build(qc, { mutationFn: () => client.patchAlert('00000000-0000-4000-8000-000000000001', { status: 'open' }) })
      .execute(undefined)
      .catch(() => {})
    expect(problems.get()).toEqual({ kind: 'failed', code: 'CONFLICT' })
  })
})
