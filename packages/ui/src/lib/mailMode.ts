// What the mail parts of the interface show, apart from money's mode (./moneyMode): the user's
// mail, the sample mailbox, the empty state, or loading shapes. The core says whether a mailbox
// exists (MailOverview.dataMode). Looking at sample mail follows the choice made for money ("Explore
// with sample data" shows every part of Aide), unless the user chose for mail itself; that choice
// lasts as long as the window and is dropped once a mailbox exists. Nothing is kept in storage.
import { createContext, useContext, type Dispatch, type SetStateAction } from 'react'
import type { MailOverview } from '@aide/shared'
import type { Connection } from './coreContext'
import type { SampleMail } from './sampleMail'

/** live: at least one mailbox. sample: invented mail, labelled. empty: no mailbox, and no sample asked for. */
export type MailMode = 'live' | 'sample' | 'empty' | 'loading'

export function chooseMailMode(connection: Connection, dataMode: MailOverview['dataMode'] | undefined, sampleChosen: boolean): MailMode {
  // The mail already read stays on screen while the core is away.
  if (dataMode === 'live') return 'live'
  switch (connection.kind) {
    // Browser preview without a core: no mailbox can be added.
    case 'none':
      return 'sample'
    case 'connecting':
      return 'loading'
    case 'unreachable':
      return sampleChosen ? 'sample' : 'loading'
    case 'connected':
      return dataMode === undefined ? 'loading' : sampleChosen ? 'sample' : 'empty'
  }
}

export interface MailModeValue {
  mode: MailMode
  /** "Look at sample mail". */
  exploreSample: () => void
  leaveSample: () => void
  sample: SampleMail
  setSample: Dispatch<SetStateAction<SampleMail>>
}

/** Filled by MailModeProvider (components/MailModeProvider.tsx). */
export const MailModeContext = createContext<MailModeValue | null>(null)

export function useMailMode(): MailModeValue {
  const v = useContext(MailModeContext)
  if (!v) throw new Error('useMailMode outside MailModeProvider')
  return v
}
