// Bank profiles: shipped and user ones. A user profile is created by confirming a proposal
// during an import (the `profile` answer); the `needs-profile` result already carries the
// proposal and its preview, so there is no separate inference route.
import { BankProfileIdSchema, BankProfileListSchema, BankProfileQuerySchema, BankProfileSchema, ROUTES } from '@aide/shared'
import type { Context, Hono } from 'hono'
import type { MoneyService } from '../../money/service.js'
import { badRequest, notFound, outcomeError, readQuery, type Reply } from '../http.js'

// A shipped id holds a slash ("fr/example-bank"), so it is two parameters. One with a pattern that
// takes a slash only works in one of Hono's two routers, and which is used depends on every other route.
const PATHS = [ROUTES.bankProfile, ROUTES.bankProfile.replace(':id', ':country/:bank')]

function profileId(c: Context): string | undefined {
  const { id, country, bank } = c.req.param() as Record<string, string | undefined>
  const parsed = BankProfileIdSchema.safeParse(id ?? `${country}/${bank}`)
  return parsed.success ? parsed.data : undefined
}

export function bankProfileRoutes(app: Hono, money: MoneyService, reply: Reply): void {
  app.get(ROUTES.bankProfiles, (c) => {
    const query = readQuery(c, BankProfileQuerySchema)
    if (!query.ok) return query.response
    return reply(c, BankProfileListSchema, { items: money.stores.bankProfiles.list(query.data.origin) })
  })

  app.on('GET', PATHS, (c) => {
    const id = profileId(c)
    if (id === undefined) return badRequest(c, 'id: not a profile id')
    const profile = money.stores.bankProfiles.get(id)
    return profile === undefined ? notFound(c) : reply(c, BankProfileSchema, profile)
  })

  app.on('DELETE', PATHS, (c) => {
    const id = profileId(c)
    if (id === undefined) return badRequest(c, 'id: not a profile id')
    const outcome = money.deleteProfile(id)
    return outcome.ok ? c.body(null, 204) : outcomeError(c, outcome)
  })
}
