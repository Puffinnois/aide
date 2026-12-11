import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useCore } from '../lib/coreContext'
import { chooseMoneyMode, forgetsSampleChoice, loadSampleChoice, MoneyModeContext, saveSampleChoice, type MoneyModeValue } from '../lib/moneyMode'

/** Decides once for the whole interface whether the money parts show live, sample or empty. */
export function MoneyModeProvider({ children }: { children: ReactNode }) {
  const { connection } = useCore()
  const [chosen, setChosen] = useState(loadSampleChoice)
  const forget = forgetsSampleChoice(connection)

  // A real account exists: the choice is spent. Dropped while rendering (React's way to adjust
  // state to a change), and in storage by the effect, so removing every account later brings
  // the empty state back rather than the sample.
  if (forget && chosen) setChosen(false)
  useEffect(() => {
    if (forget) saveSampleChoice(false)
  }, [forget])

  const exploreSample = useCallback(() => {
    saveSampleChoice(true)
    setChosen(true)
  }, [])
  const leaveSample = useCallback(() => {
    saveSampleChoice(false)
    setChosen(false)
  }, [])

  const mode = chooseMoneyMode(connection, chosen)
  const value = useMemo<MoneyModeValue>(() => ({ mode, exploreSample, leaveSample }), [mode, exploreSample, leaveSample])
  return <MoneyModeContext.Provider value={value}>{children}</MoneyModeContext.Provider>
}
