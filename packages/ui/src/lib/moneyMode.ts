// What the money parts of the interface show: the user's accounts, the sample household, the
// first-launch empty state, or loading shapes. The core says whether accounts exist (dataMode);
// the user's choice to explore sample data first is kept in this browser's storage, because the
// core's settings have no place for it (stage 2 task 6). The choice is forgotten as soon as a
// real account exists, so removing every account later brings back the empty state.
import { createContext, useContext } from 'react'
import type { Connection } from './coreContext'

/**
 * live: the core holds accounts. sample: the invented household, labelled. empty: a core with no
 * account, before the user chose sample data (design: Empty.dc.html). loading: not known yet.
 */
export type MoneyMode = 'live' | 'sample' | 'empty' | 'loading'

export function chooseMoneyMode(connection: Connection, sampleChosen: boolean): MoneyMode {
  switch (connection.kind) {
    // Browser preview without a core: nothing can be imported, so the sample is all there is.
    case 'none':
      return 'sample'
    case 'connecting':
      return 'loading'
    // The problem banner says what is wrong; the views keep their shapes until the core is back.
    case 'unreachable':
      return sampleChosen ? 'sample' : 'loading'
    case 'connected':
      if (connection.status.dataMode === 'live') return 'live'
      return sampleChosen ? 'sample' : 'empty'
  }
}

/** Whether the stored choice should be dropped: a real account exists. */
export function forgetsSampleChoice(connection: Connection): boolean {
  return connection.kind === 'connected' && connection.status.dataMode === 'live'
}

const KEY = 'aide.money.sample'

export function loadSampleChoice(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): boolean {
  try {
    return storage?.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function saveSampleChoice(chosen: boolean, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.localStorage): void {
  try {
    if (chosen) storage?.setItem(KEY, '1')
    else storage?.removeItem(KEY)
  } catch {
    // Storage refused: the choice lasts until the window reloads.
  }
}

export interface MoneyModeValue {
  mode: MoneyMode
  /** "Explore with sample data". */
  exploreSample: () => void
  /** Back to the empty state, from sample data. */
  leaveSample: () => void
}

/** Filled by MoneyModeProvider (components/MoneyModeProvider.tsx). */
export const MoneyModeContext = createContext<MoneyModeValue | null>(null)

export function useMoneyMode(): MoneyModeValue {
  const v = useContext(MoneyModeContext)
  if (!v) throw new Error('useMoneyMode outside MoneyModeProvider')
  return v
}
