// Merchants: the list with counts and totals, and the user's corrections (spec §7.6 step 3).
import {
  MerchantDetachedSchema,
  MerchantDetachSchema,
  MerchantMergeSchema,
  MerchantPageSchema,
  MerchantPatchSchema,
  MerchantQuerySchema,
  MerchantSummarySchema,
  ROUTES,
} from '@aide/shared'
import type { Hono } from 'hono'
import type { MoneyService } from '../../money/service.js'
import { notFound, outcomeError, readId, readJson, readQuery, type Reply } from '../http.js'

export function merchantRoutes(app: Hono, money: MoneyService, reply: Reply): void {
  app.get(ROUTES.merchants, (c) => {
    const query = readQuery(c, MerchantQuerySchema)
    if (!query.ok) return query.response
    return reply(c, MerchantPageSchema, money.queries.merchants(query.data))
  })

  app.get(ROUTES.merchant, (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const merchant = money.queries.merchant(id.data)
    return merchant === undefined ? notFound(c) : reply(c, MerchantSummarySchema, merchant)
  })

  app.patch(ROUTES.merchant, async (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const body = await readJson(c, MerchantPatchSchema)
    if (!body.ok) return body.response
    const outcome = money.patchMerchant(id.data, body.data)
    return outcome.ok ? reply(c, MerchantSummarySchema, outcome.value) : outcomeError(c, outcome)
  })

  app.post(ROUTES.merchantMerge, async (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const body = await readJson(c, MerchantMergeSchema)
    if (!body.ok) return body.response
    const outcome = money.mergeMerchants(id.data, body.data.mergedId)
    return outcome.ok ? reply(c, MerchantSummarySchema, outcome.value) : outcomeError(c, outcome)
  })

  app.post(ROUTES.merchantDetach, async (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const body = await readJson(c, MerchantDetachSchema)
    if (!body.ok) return body.response
    const outcome = money.detachAlias(id.data, body.data.key)
    return outcome.ok ? reply(c, MerchantDetachedSchema, outcome.value) : outcomeError(c, outcome)
  })
}
