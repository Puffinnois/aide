import { useMemo, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useCombinedEstimate } from '../../lib/queries'
import { buildSampleBank } from '../../lib/sampleMoney'
import { MoneyContext, overlayStore, type MoneySource } from '../../lib/moneyData'
import { useStore } from '../../lib/store'
import { useSettings } from '../../lib/settings'
import { useToday } from '../../lib/clock'
import { useMoneyMode } from '../../lib/moneyMode'

/**
 * Builds the sample bank once for the view (only in sample mode) and gives the mode to the hooks.
 * In the empty and loading modes there is no bank and the core's queries wait: the parts show
 * their loading shapes.
 */
export function MoneyProvider({ children }: { children: ReactNode }) {
  const { mode } = useMoneyMode()
  const sample = mode === 'sample'
  const s = useStore()
  const { settings } = useSettings()
  const { t } = useTranslation()
  const current = useSyncExternalStore(overlayStore.subscribe, overlayStore.get)
  const estimate = useCombinedEstimate()
  const today = useToday()
  const names = useMemo(() => ({ account: t('sampleBank.account'), institution: t('sampleBank.institution') }), [t])

  const bank = useMemo(
    () =>
      !sample
        ? null
        : buildSampleBank({
            today,
            currency: settings.displayCurrency,
            txns: s.txns,
            balance: s.balance,
            recurring: s.recurring,
            forecast: s.forecast,
            alerts: s.allAlerts,
            dismissed: s.dismissed,
            overlay: current,
            names,
          }),
    [sample, today, settings.displayCurrency, s.txns, s.balance, s.recurring, s.forecast, s.allAlerts, s.dismissed, current, names],
  )
  const value = useMemo<MoneySource>(
    () => ({ sample, today: mode === 'live' ? (estimate.data?.today ?? today) : today, bank }),
    [sample, mode, estimate.data?.today, today, bank],
  )
  return <MoneyContext.Provider value={value}>{children}</MoneyContext.Provider>
}

