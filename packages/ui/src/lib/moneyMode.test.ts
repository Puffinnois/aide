import { describe, expect, it } from 'vitest'
import type { Status } from '@aide/shared'
import type { Connection } from './coreContext'
import { chooseMoneyMode, forgetsSampleChoice, loadSampleChoice, saveSampleChoice } from './moneyMode'

const status = (dataMode: Status['dataMode']): Status => ({
  name: 'aide-core',
  version: '0.1.0',
  apiVersion: 'v1',
  schemaVersion: 4,
  dataMode,
  agent: false,
  startedAt: '2026-12-11T09:00:00.000Z',
})
const connected = (dataMode: Status['dataMode']): Connection => ({ kind: 'connected', status: status(dataMode) })

describe('money mode', () => {
  it('shows the empty state to a user with no account, unless they chose the sample', () => {
    expect(chooseMoneyMode(connected('sample'), false)).toBe('empty')
    expect(chooseMoneyMode(connected('sample'), true)).toBe('sample')
  })

  it('shows real data once an account exists, whatever was chosen, and drops the choice', () => {
    expect(chooseMoneyMode(connected('live'), false)).toBe('live')
    expect(chooseMoneyMode(connected('live'), true)).toBe('live')
    expect(forgetsSampleChoice(connected('live'))).toBe(true)
    expect(forgetsSampleChoice(connected('sample'))).toBe(false)
    expect(forgetsSampleChoice({ kind: 'connecting' })).toBe(false)
  })

  it('waits with shapes while the core is not known, and keeps the sample without a core', () => {
    expect(chooseMoneyMode({ kind: 'connecting' }, false)).toBe('loading')
    expect(chooseMoneyMode({ kind: 'unreachable' }, false)).toBe('loading')
    expect(chooseMoneyMode({ kind: 'unreachable' }, true)).toBe('sample')
    expect(chooseMoneyMode({ kind: 'none' }, false)).toBe('sample')
  })

  it('remembers the choice in storage, and survives storage that refuses', () => {
    const map = new Map<string, string>()
    const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) }
    expect(loadSampleChoice(storage)).toBe(false)
    saveSampleChoice(true, storage)
    expect(loadSampleChoice(storage)).toBe(true)
    saveSampleChoice(false, storage)
    expect(loadSampleChoice(storage)).toBe(false)
    const refusing = {
      getItem: (): string | null => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
      removeItem: () => {
        throw new Error('denied')
      },
    }
    expect(loadSampleChoice(refusing)).toBe(false)
    expect(() => saveSampleChoice(true, refusing)).not.toThrow()
  })
})
