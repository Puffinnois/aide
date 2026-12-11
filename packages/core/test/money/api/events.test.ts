// The money events on the WebSocket: each action announces what it changed, once, and only
// when something did change.
import {
  AlertListSchema,
  ImportResultSchema,
  ImportSettingsSchema,
  MerchantPageSchema,
  RecurringListSchema,
  ROUTES,
  routePath,
  type CoreEvent,
} from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { apiCore, openEvents, sixMonthsOfx, tempDir } from './helpers.js'

const count = (types: string[], type: CoreEvent['type']) => types.filter((t) => t === type).length

describe('money events', { timeout: 60_000 }, () => {
  it('an import announces each change once; the same file again announces only the import', async () => {
    const core = await apiCore()
    const events = await openEvents(core.port, core.token)
    await events.until((e) => e.type === 'hello')
    events.clear()

    const result = ImportResultSchema.parse(await (await core.upload(sixMonthsOfx({ subscription: '-12.99' }), { filename: 'a.ofx' })).json())
    expect(result.status).toBe('imported')
    await events.until((e) => e.type === 'alerts.changed')
    await events.flush(core)
    const types = events.types()
    for (const type of ['import.finished', 'accounts.changed', 'transactions.changed', 'recurring.changed', 'alerts.changed', 'status.changed'] as const) {
      expect(count(types, type), type).toBe(1)
    }
    const finished = events.events.find((e) => e.type === 'import.finished')
    expect(finished).toMatchObject({ type: 'import.finished', import: { source: 'upload', filename: 'a.ofx', status: 'imported', newCount: 30 } })
    expect(events.events.find((e) => e.type === 'status.changed')).toMatchObject({ status: { dataMode: 'live' } })

    events.clear()
    await core.upload(sixMonthsOfx({ subscription: '-12.99' }))
    await events.until((e) => e.type === 'import.finished')
    await events.flush(core)
    expect(events.types()).toEqual(['import.finished'])
    events.ws.close()
  })

  it('a dismissal announces alerts.changed; dismissing again announces nothing', async () => {
    const core = await apiCore()
    await core.upload(sixMonthsOfx({ subscription: '-12.99' }))
    const [alert] = (await core.get(ROUTES.alerts, AlertListSchema)).items
    const events = await openEvents(core.port, core.token)
    await events.until((e) => e.type === 'hello')
    events.clear()
    await core.call('PATCH', routePath(ROUTES.alert, { id: alert!.id }), { status: 'dismissed' })
    await events.until((e) => e.type === 'alerts.changed')
    await core.call('PATCH', routePath(ROUTES.alert, { id: alert!.id }), { status: 'dismissed' })
    await events.flush(core)
    expect(events.types()).toEqual(['alerts.changed'])
    events.ws.close()
  })

  it('a merchant category and an ignored series announce their changes and re-run the analysis', async () => {
    const core = await apiCore()
    await core.upload(sixMonthsOfx())
    const grocer = (await core.get(`${ROUTES.merchants}?q=supermarche`, MerchantPageSchema)).items[0]!
    const rent = (await core.get(ROUTES.recurring, RecurringListSchema)).items.find((s) => s.usualAmountMinor === -75000)!
    const events = await openEvents(core.port, core.token)
    await events.until((e) => e.type === 'hello')
    events.clear()

    await core.call('PATCH', routePath(ROUTES.merchant, { id: grocer.id }), { category: 'dining' })
    await events.until((e) => e.type === 'transactions.changed')
    expect(events.types()).toContain('merchants.changed')
    events.clear()

    await core.call('PATCH', routePath(ROUTES.recurringSeries, { id: rent.id }), { ignored: true })
    await events.until((e) => e.type === 'recurring.changed')
    await events.flush(core)
    expect(count(events.types(), 'recurring.changed')).toBe(1)
    events.ws.close()
  })

  it('announces a new local date and runs the analysis for it', async () => {
    const core = await apiCore({ dayCheckMs: 20 })
    await core.upload(sixMonthsOfx({ months: 5 }))
    const events = await openEvents(core.port, core.token)
    await events.until((e) => e.type === 'hello')
    core.clock.setToday('2027-02-15')
    expect(await events.until((e) => e.type === 'day.changed')).toEqual({ type: 'day.changed', today: '2027-02-15' })
    // Two months without data: the payments are missed and the account is stale.
    await events.until((e) => e.type === 'alerts.changed')
    const kinds = (await core.get(`${ROUTES.alerts}?status=open`, AlertListSchema)).items.map((a) => a.kind)
    expect(kinds).toContain('missed')
    events.ws.close()
  })

  it('a change of import settings is announced', async () => {
    const core = await apiCore()
    const events = await openEvents(core.port, core.token)
    await events.until((e) => e.type === 'hello')
    const folder = tempDir()
    const settings = await core.send('PATCH', ROUTES.importSettings, { folder }, ImportSettingsSchema)
    expect(settings).toMatchObject({ folder, folderIsDefault: false })
    expect(await events.until((e) => e.type === 'import-settings.changed')).toMatchObject({ importSettings: { folder } })
    events.ws.close()
  })
})
