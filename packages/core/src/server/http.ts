// Small helpers every route module uses: the error shape, and reading a body, a query string or
// an id against its schema from `shared`. A request that does not match is answered 400 with
// the fields at fault; the message names fields, never echoes values.
import { IdSchema, type ApiError, type ApiErrorCode } from '@aide/shared'
import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { z } from 'zod'

export function apiError(c: Context, status: ContentfulStatusCode, code: ApiErrorCode, message: string) {
  return c.json({ error: { code, message } } satisfies ApiError, status)
}

export const notFound = (c: Context, what = 'Not found') => apiError(c, 404, 'NOT_FOUND', what)
export const badRequest = (c: Context, message: string) => apiError(c, 400, 'BAD_REQUEST', message)

function issues(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
    .join('; ')
}

type Parsed<T> = { ok: true; data: T } | { ok: false; response: Response }

export async function readJson<S extends z.ZodType>(c: Context, schema: S): Promise<Parsed<z.infer<S>>> {
  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    return { ok: false, response: badRequest(c, 'Body must be JSON') }
  }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return { ok: false, response: badRequest(c, issues(parsed.error)) }
  return { ok: true, data: parsed.data }
}

/** The query string against its schema. A parameter given twice is refused rather than guessed. */
export function readQuery<S extends z.ZodType>(c: Context, schema: S): Parsed<z.infer<S>> {
  const all = c.req.queries()
  const query: Record<string, string> = {}
  for (const [key, values] of Object.entries(all)) {
    if (values.length !== 1) return { ok: false, response: badRequest(c, `${key}: given more than once`) }
    query[key] = values[0] as string
  }
  const parsed = schema.safeParse(query)
  if (!parsed.success) return { ok: false, response: badRequest(c, issues(parsed.error)) }
  return { ok: true, data: parsed.data }
}

/** A UUID path parameter, checked before it reaches SQL. */
export function readId(c: Context, name = 'id'): Parsed<string> {
  const parsed = IdSchema.safeParse(c.req.param(name))
  if (!parsed.success) return { ok: false, response: badRequest(c, `${name}: must be a UUID`) }
  return { ok: true, data: parsed.data }
}

/** A service outcome as an answer: not-found 404, not-allowed 409, invalid 400. */
export function outcomeError(c: Context, outcome: { reason: 'not-found' | 'not-allowed' | 'invalid'; message?: string }) {
  if (outcome.reason === 'not-found') return notFound(c, outcome.message)
  if (outcome.reason === 'not-allowed') return apiError(c, 409, 'CONFLICT', outcome.message ?? 'Not allowed in this state')
  return badRequest(c, outcome.message ?? 'Invalid request')
}

/**
 * Sends a JSON answer after checking it against its schema from `shared`, so the interface never
 * receives a shape the contract does not promise. A mismatch is a bug in the core: it is logged
 * as one line (route and field, never the value) and answered 500, never as a malformed 200.
 */
export type Reply = <S extends z.ZodType>(c: Context, schema: S, value: z.input<S>, status?: ContentfulStatusCode) => Response

export function createReply(log: (line: string) => void): Reply {
  return (c, schema, value, status = 200) => {
    const parsed = schema.safeParse(value)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      log(`response does not match its schema: ${c.req.method} ${c.req.routePath} at ${issue?.path.join('.') || '(root)'}`)
      return apiError(c, 500, 'INTERNAL', 'Internal error')
    }
    return c.json(parsed.data as object, status)
  }
}
