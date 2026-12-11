// Transactions: the filtered, paged list with per-currency totals and their sum in the display
// currency, and the user's own category (set, or withdrawn with null).
import { ROUTES, TransactionPageSchema, TransactionPatchSchema, TransactionQuerySchema, TransactionSchema } from '@aide/shared'
import type { Hono } from 'hono'
import type { MoneyService } from '../../money/service.js'
import { outcomeError, readId, readJson, readQuery, type Reply } from '../http.js'

export function transactionRoutes(app: Hono, money: MoneyService, reply: Reply): void {
  app.get(ROUTES.transactions, (c) => {
    const query = readQuery(c, TransactionQuerySchema)
    if (!query.ok) return query.response
    return reply(c, TransactionPageSchema, money.transactions(query.data))
  })

  app.patch(ROUTES.transaction, async (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const body = await readJson(c, TransactionPatchSchema)
    if (!body.ok) return body.response
    const outcome = money.setTransactionCategory(id.data, body.data.category)
    return outcome.ok ? reply(c, TransactionSchema, outcome.value) : outcomeError(c, outcome)
  })
}
