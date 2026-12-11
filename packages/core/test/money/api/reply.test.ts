import { ErrorSchema } from '@aide/shared'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createReply } from '../../../src/server/http.js'

describe('createReply', () => {
  it('sends an answer that matches its schema, stripped to the contract', async () => {
    const app = new Hono()
    const reply = createReply(() => {})
    app.get('/ok', (c) => reply(c, z.object({ a: z.number() }), { a: 1, extra: 'x' } as { a: number }, 201))
    const res = await app.request('/ok')
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ a: 1 })
  })

  it('answers 500 INTERNAL and logs the route and field, never the value, when it does not', async () => {
    const app = new Hono()
    const logs: string[] = []
    const reply = createReply((line) => logs.push(line))
    app.get('/broken/:id', (c) => reply(c, z.object({ amount: z.number().int() }), { amount: 'SECRET' as unknown as number }))
    const res = await app.request('/broken/1')
    expect(res.status).toBe(500)
    expect(ErrorSchema.parse(await res.json()).error.code).toBe('INTERNAL')
    expect(logs).toEqual(['response does not match its schema: GET /broken/:id at amount'])
  })
})
