import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { useCore } from '../lib/coreContext'
import { chooseMailMode, MailModeContext, type MailModeValue } from '../lib/mailMode'
import { useMailOverview } from '../lib/mailQueries'
import { useMoneyMode } from '../lib/moneyMode'
import { startSampleMail } from '../lib/sampleMail'

/** Decides once for the whole interface whether the mail parts show live, sample or empty. Needs MoneyModeProvider. */
export function MailModeProvider({ children }: { children: ReactNode }) {
  const { connection } = useCore()
  const { mode: money } = useMoneyMode()
  const dataMode = useMailOverview().data?.dataMode
  /** What the user chose for mail itself; null until then. */
  const [chosen, setChosen] = useState<boolean | null>(null)
  const [sample, setSample] = useState(() => startSampleMail(Date.now()))

  // Dropped while rendering, as MoneyModeProvider does: removing every mailbox later brings the
  // empty state back rather than the sample.
  if (dataMode === 'live' && chosen !== null) setChosen(null)

  const mode = chooseMailMode(connection, dataMode, chosen ?? money === 'sample')
  const exploreSample = useCallback(() => setChosen(true), [])
  const leaveSample = useCallback(() => setChosen(false), [])
  const value = useMemo<MailModeValue>(() => ({ mode, exploreSample, leaveSample, sample, setSample }), [mode, exploreSample, leaveSample, sample])
  return <MailModeContext.Provider value={value}>{children}</MailModeContext.Provider>
}
