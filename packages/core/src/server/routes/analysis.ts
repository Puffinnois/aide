// Recurring series and alerts: lists, and the user's actions on them (spec §7.7).
import {
  AlertListSchema,
  AlertPatchSchema,
  AlertQuerySchema,
  AlertSchema,
  RecurringListSchema,
  RecurringPatchSchema,
  RecurringQuerySchema,
  RecurringSchema,
  ROUTES,
} from '@aide/shared'
import type { Hono } from 'hono'
import type { MoneyService } from '../../money/service.js'
import { outcomeError, readId, readJson, readQuery, type Reply } from '../http.js'

export function analysisRoutes(app: Hono, money: MoneyService, reply: Reply): void {
  app.get(ROUTES.recurring, (c) => {
    const query = readQuery(c, RecurringQuerySchema)
    if (!query.ok) return query.response
    const filter: { accountId?: string; states?: typeof query.data.state } = {}
    if (query.data.accountId !== undefined) filter.accountId = query.data.accountId
    if (query.data.state !== undefined) filter.states = query.data.state
    return reply(c, RecurringListSchema, { items: money.stores.recurring.list(filter) })
  })

  app.patch(ROUTES.recurringSeries, async (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const body = await readJson(c, RecurringPatchSchema)
    if (!body.ok) return body.response
    const outcome = money.setSeriesIgnored(id.data, body.data.ignored)
    return outcome.ok ? reply(c, RecurringSchema, outcome.value) : outcomeError(c, outcome)
  })

  app.get(ROUTES.alerts, (c) => {
    const query = readQuery(c, AlertQuerySchema)
    if (!query.ok) return query.response
    const filter: { accountId?: string; statuses?: typeof query.data.status; kinds?: typeof query.data.kind } = {}
    if (query.data.accountId !== undefined) filter.accountId = query.data.accountId
    if (query.data.status !== undefined) filter.statuses = query.data.status
    if (query.data.kind !== undefined) filter.kinds = query.data.kind
    return reply(c, AlertListSchema, { items: money.stores.alerts.list(filter) })
  })

  app.patch(ROUTES.alert, async (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const body = await readJson(c, AlertPatchSchema)
    if (!body.ok) return body.response
    const outcome = money.setAlertStatus(id.data, body.data.status)
    return outcome.ok ? reply(c, AlertSchema, outcome.value) : outcomeError(c, outcome)
  })
}
