// The hook task 8 wires up: an import, then the analysis for exactly the accounts it touched.
import { addDays, formatMinor } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { accountsToAnalyse, runAnalysisForAccounts, runAnalysisForAll, type RunOptions } from '../../../src/money/analysis/index.js'
import { imported, ofx, setup, type OfxRow } from '../import/helpers.js'
import { dump, totalChanges } from './helpers.js'

const SHOPS = ['EPICERIE EXEMPLE', 'BISTRO EXEMPLE', 'PAPETERIE EXEMPLE', 'PHARMACIE EXEMPLE'] as const

/** A payment a day from `from` to `to`, with the closing balance after them. */
function daily(from: string, to: string, opening: number, start = 0): { rows: OfxRow[]; closing: number } {
  const rows: OfxRow[] = []
  let balance = opening
  let i = start
  for (let d = from; d <= to; d = addDays(d, 1), i++) {
    const amount = -(1200 + ((i * 3701) % 6700))
    balance += amount
    rows.push({ date: d, amount: formatMinor(amount, 'EUR'), name: `CB ${SHOPS[i % SHOPS.length]}`, fitid: `T${i}` })
  }
  return { rows, closing: balance }
}

const options = (today: string): RunOptions => ({ today, now: `${today}T12:00:00.000Z`, settings: { safetyBufferMinor: 0, displayCurrency: 'EUR' } })

describe('import, then analysis', () => {
  it('raises a stale alert, resolves it with the next import, and changes nothing on a repeat', () => {
    const s = setup()
    const first = daily('2026-08-01', '2026-11-10', 5_000_000)
    const file1 = ofx({ statements: [{ acctId: '00012345678', bankId: '99999', currency: 'EUR', rows: first.rows, balance: { amount: formatMinor(first.closing, 'EUR'), date: '2026-11-10' } }] })
    const result1 = imported(s.run(file1))
    const ids = accountsToAnalyse(result1)
    expect(ids).toHaveLength(1)

    let [r] = runAnalysisForAccounts(s.db, ids, options('2026-12-05'))
    const stale = r?.alerts.find((a) => a.kind === 'stale')
    expect(stale).toMatchObject({ status: 'open', lastDate: '2026-11-10' })
    expect(r?.changes.alerts.opened).toContain(stale?.id)

    const second = daily('2026-11-11', '2026-12-04', first.closing, first.rows.length)
    const file2 = ofx({ statements: [{ acctId: '00012345678', bankId: '99999', currency: 'EUR', rows: second.rows, balance: { amount: formatMinor(second.closing, 'EUR'), date: '2026-12-04' } }] })
    ;[r] = runAnalysisForAccounts(s.db, accountsToAnalyse(imported(s.run(file2))), options('2026-12-05'))
    expect(r?.changes.alerts.resolved).toContain(stale?.id)
    expect(s.alerts.get(stale?.id as string)).toMatchObject({ status: 'resolved', resolvedAt: '2026-12-05T12:00:00.000Z' })

    // The same file again: the import adds nothing, and neither does the analysis.
    const before = dump(s.db, ids[0])
    const again = imported(s.run(file2))
    expect(again.run.newCount).toBe(0)
    // The import wrote only its run row, outside the account's rows.
    expect(dump(s.db, ids[0])).toBe(before)
    const changes = totalChanges(s.db)
    const [repeat] = runAnalysisForAccounts(s.db, accountsToAnalyse(again), options('2026-12-05'))
    expect(repeat?.changed).toBe(false)
    expect(totalChanges(s.db)).toBe(changes)
    expect(dump(s.db, ids[0])).toBe(before)
  })

  it('analyses nothing for a file that was not imported', () => {
    const s = setup()
    const bad = s.run(new TextEncoder().encode('not a statement'))
    expect(bad.status).not.toBe('imported')
    expect(accountsToAnalyse(bad)).toEqual([])
    expect(runAnalysisForAccounts(s.db, ['00000000-0000-4000-8000-000000000000'], options('2026-12-05'))).toEqual([])
  })

  it('runs every account, each on its own', () => {
    const s = setup()
    for (const acct of ['00011111111', '00022222222']) {
      const d = daily('2026-10-01', '2026-11-10', 1_000_000)
      imported(s.run(ofx({ statements: [{ acctId: acct, bankId: '99999', currency: 'EUR', rows: d.rows, balance: { amount: formatMinor(d.closing, 'EUR'), date: '2026-11-10' } }] })))
    }
    const runs = runAnalysisForAll(s.db, options('2026-12-05'))
    expect(runs).toHaveLength(2)
    expect(new Set(runs.map((r) => r.accountId)).size).toBe(2)
    expect(runs.every((r) => r.alerts.some((a) => a.kind === 'stale' && a.accountId === r.accountId))).toBe(true)
    expect(runAnalysisForAll(s.db, options('2026-12-05')).every((r) => !r.changed)).toBe(true)
  })
})
