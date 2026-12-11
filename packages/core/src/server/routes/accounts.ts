// Accounts, their balances and their analysis (forecast and monthly estimate), and the figures of
// every account together in the display currency: the combined total and the monthly estimate.
import {
  AccountAnchorsSchema,
  AccountCreateSchema,
  AccountDeletedSchema,
  AccountDeleteQuerySchema,
  AccountListSchema,
  AccountPatchSchema,
  AccountSummarySchema,
  CombinedEstimateQuerySchema,
  CombinedEstimateResponseSchema,
  EstimateResponseSchema,
  ForecastResponseSchema,
  ManualBalanceResultSchema,
  ManualBalanceSchema,
  ROUTES,
} from '@aide/shared'
import type { Hono } from 'hono'
import type { MoneyService } from '../../money/service.js'
import { apiError, notFound, outcomeError, readId, readJson, readQuery, type Reply } from '../http.js'

export function accountRoutes(app: Hono, money: MoneyService, reply: Reply): void {
  app.get(ROUTES.accounts, (c) => reply(c, AccountListSchema, money.accountList()))

  app.get(ROUTES.estimate, (c) => {
    const query = readQuery(c, CombinedEstimateQuerySchema)
    if (!query.ok) return query.response
    return reply(c, CombinedEstimateResponseSchema, money.combinedEstimate())
  })

  app.post(ROUTES.accounts, async (c) => {
    const body = await readJson(c, AccountCreateSchema)
    if (!body.ok) return body.response
    return reply(c, AccountSummarySchema, money.createAccount(body.data), 201)
  })

  app.get(ROUTES.account, (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const summary = money.accountSummary(id.data)
    return summary === undefined ? notFound(c) : reply(c, AccountSummarySchema, summary)
  })

  app.patch(ROUTES.account, async (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const body = await readJson(c, AccountPatchSchema)
    if (!body.ok) return body.response
    const outcome = money.updateAccount(id.data, body.data)
    return outcome.ok ? reply(c, AccountSummarySchema, outcome.value) : outcomeError(c, outcome)
  })

  app.delete(ROUTES.account, (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    // Asked for explicitly: stage 1 has no undo, and this removes the account's whole history.
    if (!readQuery(c, AccountDeleteQuerySchema).ok) {
      return apiError(c, 400, 'CONFIRMATION_REQUIRED', 'Deleting an account deletes its transactions: add confirm=true')
    }
    const outcome = money.deleteAccount(id.data)
    return outcome.ok ? reply(c, AccountDeletedSchema, outcome.value) : outcomeError(c, outcome)
  })

  app.get(ROUTES.accountAnchors, (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    if (money.stores.accounts.get(id.data) === undefined) return notFound(c)
    return reply(c, AccountAnchorsSchema, {
      accountId: id.data,
      anchors: money.stores.anchors.forAccount(id.data),
      gaps: money.balances.gaps(id.data),
    })
  })

  app.post(ROUTES.accountBalance, async (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const body = await readJson(c, ManualBalanceSchema)
    if (!body.ok) return body.response
    const outcome = money.setManualBalance(id.data, body.data.date, body.data.amountMinor)
    return outcome.ok ? reply(c, ManualBalanceResultSchema, outcome.value) : outcomeError(c, outcome)
  })

  app.get(ROUTES.accountForecast, (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const analysis = money.analysisFor(id.data)
    if (analysis === undefined) return notFound(c)
    return reply(c, ForecastResponseSchema, { accountId: id.data, today: analysis.today, forecast: analysis.forecast, notes: analysis.notes })
  })

  app.get(ROUTES.accountEstimate, (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const analysis = money.analysisFor(id.data)
    if (analysis === undefined) return notFound(c)
    return reply(c, EstimateResponseSchema, { accountId: id.data, today: analysis.today, estimate: analysis.estimate, notes: analysis.notes })
  })
}
