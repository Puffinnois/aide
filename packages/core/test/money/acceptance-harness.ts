// The acceptance scenario's harness: a core on a temporary data folder and watched folder, with
// an injected clock, short watcher intervals and the repository's shipped profiles, driven only
// through its HTTP API and the folder, the way a user's files and the interface would.
//
// Every wait is on the condition the next assertion needs (a file moved, a run written, an event
// received); the bounds only stop a broken test. The only fixed pauses are before a "nothing
// happened" check, where there is no condition to wait for.
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  AccountListSchema,
  AlertListSchema,
  EstimateResponseSchema,
  ForecastResponseSchema,
  ImportRunPageSchema,
  MerchantPageSchema,
  RecurringListSchema,
  ROUTES,
  routePath,
  SettingsSchema,
  TransactionPageSchema,
  WatchStatusSchema,
  type Alert,
  type ImportRun,
  type MerchantSummary,
  type Recurring,
  type SettingsPatch,
  type Transaction,
} from '@aide/shared'
import { expect } from 'vitest'
import type { Clock } from '../../src/clock.js'
import { randomKey, tempDir } from '../helpers.js'
import type { ScenarioFile } from '../fixtures/acceptance/common.js'
import { apiCore } from './api/helpers.js'

/** The watcher intervals the watcher tests use. */
export const TIMING = { settleMs: 120, rescanMs: 400, debounceMs: 10, busyRetryMs: 10 }
export const WAIT_MS = 15_000
/** How often the core checks whether the local date changed. */
export const DAY_CHECK_MS = 25

export async function waitFor<T>(what: string, fn: () => Promise<T | undefined | false> | T | undefined | false, timeoutMs = WAIT_MS): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await fn()
    if (value !== undefined && value !== false) return value
    if (Date.now() > deadline) expect.fail(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A fixed local date the test moves by hand; now() is that day, one second later on each call. */
export function scenarioClock(today: string): Clock & { setToday(date: string): void } {
  let day = today
  let tick = 0
  return {
    today: () => day,
    now: () => new Date(Date.parse(`${day}T09:00:00.000Z`) + 1000 * tick++).toISOString(),
    setToday: (date) => {
      day = date
    },
  }
}

export interface Place {
  dataDir: string
  dbKey: string
  folder: string
}

export function newPlace(): Place {
  return { dataDir: tempDir(), dbKey: randomKey(), folder: join(tempDir(), 'Import') }
}

export type ScenarioCore = Awaited<ReturnType<typeof scenarioCore>>

/** A watched core over `place`. Reusing a place is a restart on the same data and folder. */
export async function scenarioCore(place: Place, clock: Clock) {
  const core = await apiCore({ dataDir: place.dataDir, dbKey: place.dbKey, importFolder: place.folder, watch: TIMING, clock, dayCheckMs: DAY_CHECK_MS })
  const listing = (sub = '') => (existsSync(join(place.folder, sub)) ? readdirSync(join(place.folder, sub)).sort() : [])
  await waitFor('the import folder', () => existsSync(place.folder))

  async function all<T>(page: (offset: number) => Promise<{ items: T[]; total: number }>): Promise<T[]> {
    const out: T[] = []
    for (;;) {
      const p = await page(out.length)
      out.push(...p.items)
      if (out.length >= p.total || p.items.length === 0) return out
    }
  }
  const query = (params: Record<string, string | undefined>) => {
    const q = Object.entries(params).filter(([, v]) => v !== undefined) as [string, string][]
    return q.length === 0 ? '' : `?${new URLSearchParams(q).toString()}`
  }

  const api = {
    ...core,
    place,
    listing,
    runs: (): Promise<ImportRun[]> => all(async (offset) => core.get(`${ROUTES.imports}${query({ limit: '1000', offset: String(offset) })}`, ImportRunPageSchema)),
    accounts: async () => (await core.get(ROUTES.accounts, AccountListSchema)).items,
    transactions: (accountId?: string): Promise<Transaction[]> =>
      all(async (offset) => core.get(`${ROUTES.transactions}${query({ accountId, limit: '1000', offset: String(offset) })}`, TransactionPageSchema)),
    merchants: (accountId?: string): Promise<MerchantSummary[]> =>
      all(async (offset) => core.get(`${ROUTES.merchants}${query({ accountId, limit: '1000', offset: String(offset) })}`, MerchantPageSchema)),
    recurring: async (accountId?: string): Promise<Recurring[]> => (await core.get(`${ROUTES.recurring}${query({ accountId })}`, RecurringListSchema)).items,
    alerts: async (accountId?: string): Promise<Alert[]> => (await core.get(`${ROUTES.alerts}${query({ accountId })}`, AlertListSchema)).items,
    forecast: (id: string) => core.get(routePath(ROUTES.accountForecast, { id }), ForecastResponseSchema),
    estimate: (id: string) => core.get(routePath(ROUTES.accountEstimate, { id }), EstimateResponseSchema),
    watch: () => core.get(ROUTES.watch, WatchStatusSchema),
    settings: (patch: SettingsPatch) => core.send('PATCH', ROUTES.settings, patch, SettingsSchema),

    /**
     * Drops a file in the watched folder and waits until the watcher is done with it: moved to
     * Imported/ (the run is returned), to Failed/, or listed as waiting.
     */
    async drop(file: ScenarioFile, name = file.name): Promise<{ outcome: 'imported' | 'failed' | 'waiting'; run?: ImportRun }> {
      const before = new Set((await api.runs()).map((r) => r.id))
      writeFileSync(join(place.folder, name), file.bytes)
      const outcome = await waitFor(`${name} handled`, async () => {
        if (listing('Imported').includes(name)) return 'imported' as const
        if (listing('Failed').includes(name)) return 'failed' as const
        if ((await api.watch()).waiting.some((w) => w.name === name)) return 'waiting' as const
        return undefined
      })
      const run = (await api.runs()).find((r) => !before.has(r.id) && r.filename === name)
      return run === undefined ? { outcome } : { outcome, run }
    },
  }
  return api
}

/** Everything the API says about the money, for "nothing changed" comparisons. */
export async function snapshot(core: ScenarioCore) {
  const accounts = await core.accounts()
  const byAccount = await Promise.all(
    accounts.map(async (a) => ({
      account: a,
      transactions: sortById(await core.transactions(a.id)),
      recurring: sortById(await core.recurring(a.id)),
      alerts: sortById(await core.alerts(a.id)),
    })),
  )
  return { accounts: sortById(accounts), byAccount: byAccount.sort((x, y) => (x.account.id < y.account.id ? -1 : 1)), merchants: sortById(await core.merchants()) }
}

const sortById = <T extends { id: string }>(items: T[]): T[] => [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

/** (date, amount) pairs, sorted: what the "correct transactions" proof compares. */
export const pairs = (rows: readonly { date: string; amountMinor: number }[]): string[] =>
  rows.map((r) => `${r.date} ${r.amountMinor}`).sort()
