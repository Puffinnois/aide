import type { CoreEvent, ImportResult } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { MoneyService } from '../../../src/money/service.js'
import { loadShippedProfiles, repositoryProfilesDir, syncShippedProfiles } from '../../../src/money/profiles/index.js'
import { migratedDb, T0, uuid } from '../helpers.js'
import { caCsv, ofx } from './helpers.js'

function setup() {
  let tick = 0
  const events: CoreEvent[] = []
  const undone: string[] = []
  const money = new MoneyService(migratedDb(), {
    clock: { today: () => '2026-12-10', now: () => new Date(Date.UTC(2026, 11, 10, 9, 0, tick++)).toISOString() },
    settings: () => ({ safetyBufferMinor: 0, displayCurrency: 'EUR' }),
    emit: (event) => void events.push(event),
    log: (line) => expect.fail(line),
  })
  syncShippedProfiles(money.stores.bankProfiles, loadShippedProfiles(repositoryProfilesDir()).profiles, T0)
  money.onImportUndone((id) => void undone.push(id))
  const add = (bytes: Uint8Array) => money.importFile(bytes, { source: 'upload' }) as Extract<ImportResult, { status: 'imported' }>
  const dates = () => money.transactions({}).items.map((t) => t.date).sort()
  return { money, events, undone, add, dates }
}

const month = (m: string) => ({ date: `2026-${m}-05`, label: 'LOYER FICTIF', amount: '-800,00' })

describe('undoImport', () => {
  it('takes back what one import added, and leaves the rest', () => {
    const { money, events, undone, add, dates } = setup()
    add(caCsv([month('08'), month('09')]))
    const { run } = add(caCsv([month('09'), month('10'), month('11')]))
    const accountId = run.accountIds[0] as string
    expect(money.stores.recurring.list({ accountId })).toMatchObject([{ occurrences: 4 }])
    events.length = 0

    const result = money.undoImport(run.id)
    expect(result).toMatchObject({ ok: true, value: { id: run.id, status: 'succeeded', newCount: 2, accountIds: [] } })
    expect(dates()).toEqual(['2026-08-05', '2026-09-05'])
    expect(money.alreadyImported(run.fileHash as string)).toBe(false)
    expect(money.wasUndone(run.fileHash as string)).toBe(true)
    // The analysis ran again on what is left.
    expect(money.stores.recurring.list({ accountId }).every((r) => r.occurrences < 4 || r.state === 'ended')).toBe(true)
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(['accounts.changed', 'transactions.changed', 'merchants.changed']))
    expect(undone).toEqual([run.id])

    // Again: nothing more happens.
    events.length = 0
    expect(money.undoImport(run.id)).toEqual(result)
    expect([events, undone]).toEqual([[], [run.id]])
    expect(add(caCsv([month('09'), month('10'), month('11')])).run.newCount).toBe(2)
  })

  it('removes the account the import made, unless it holds something else or the user touched it', () => {
    const file = (acctId: string) => ofx({ statements: [{ acctId, currency: 'EUR', rows: [{ date: '2026-11-28', amount: '-1.00', name: 'X', fitid: acctId }], balance: { amount: '10.00', date: '2026-11-30' } }] })
    const { money, add } = setup()
    const [plain, renamed, typed] = ['001', '002', '003'].map((n) => add(file(n)).run) as [ImportRun, ImportRun, ImportRun]
    money.updateAccount(renamed.accountIds[0] as string, { name: 'Mine' })
    money.setManualBalance(typed.accountIds[0] as string, '2026-12-01', 5)
    for (const run of [plain, renamed, typed]) expect(money.undoImport(run.id).ok).toBe(true)
    expect(money.accountSummaries().map((a) => a.id).sort()).toEqual([...renamed.accountIds, ...typed.accountIds].sort())
    expect(money.transactions({}).total).toBe(0)
  })

  it('refuses a run that added nothing to undo', () => {
    const { money } = setup()
    const failed = money.importFile(new TextEncoder().encode('nothing'), { source: 'upload' }) as Extract<ImportResult, { status: 'failed' }>
    expect(money.undoImport(failed.run.id)).toMatchObject({ ok: false, reason: 'not-allowed' })
    expect(money.undoImport(uuid())).toMatchObject({ ok: false, reason: 'not-found' })
  })
})

type ImportRun = Extract<ImportResult, { status: 'imported' }>['run']
