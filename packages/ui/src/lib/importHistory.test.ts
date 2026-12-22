import { beforeAll, describe, expect, it } from 'vitest'
import { i18n } from '../i18n'
import { canUndo, runOutcome } from './importHistory'

const run = { status: 'succeeded' as const, newCount: 38, knownCount: 0, conflictCount: 0, undoneAt: null }
const text = (r: Partial<Parameters<typeof runOutcome>[1]>) => runOutcome(i18n.t, { ...run, ...r }, (d) => d.slice(0, 10))

beforeAll(() => i18n.changeLanguage('en'))

describe('the import history', () => {
  it('says what each import did', () => {
    expect(text({ knownCount: 1, conflictCount: 1 })).toBe('38 added, 2 skipped')
    expect(text({})).toBe('38 added')
    expect(text({ newCount: 0, knownCount: 5 })).toBe('nothing new, 5 skipped')
    expect(text({ status: 'needs-profile' })).toContain('columns')
    expect(text({ status: 'failed' })).toContain('not imported')
    expect(text({ undoneAt: '2026-12-21T10:00:00.000Z' })).toBe('undone on 2026-12-21')
  })

  it('offers the undo of one that went through, once', () => {
    expect(canUndo(run)).toBe(true)
    expect(canUndo({ ...run, undoneAt: '2026-12-21T10:00:00.000Z' })).toBe(false)
    expect(canUndo({ ...run, status: 'failed' })).toBe(false)
  })
})
