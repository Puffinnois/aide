import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AccountSummary } from '@aide/shared'
import '../styles/money.css'
import { useSettings } from '../lib/settings'
import {
  useMoneyAccounts,
  useMoneyAlerts,
  useMoneyEstimate,
  useMoneyForecast,
  useMoneyRecurring,
  useMoneySource,
} from '../lib/moneyData'
import { primaryAccount } from '../lib/moneyModel'
import { MoneyProvider } from '../components/money/MoneyProvider'
import { MoneySummary } from '../components/money/MoneySummary'
import { AlertsCard } from '../components/money/AlertsCard'
import { ForecastCard } from '../components/money/ForecastCard'
import { AccountsCard } from '../components/money/AccountsCard'
import { BalanceDialog } from '../components/money/BalanceDialog'
import { EstimateCard } from '../components/money/EstimateCard'
import { RecurringCard } from '../components/money/RecurringCard'
import { ImportsCard } from '../components/money/ImportsCard'
import { TransactionsCard } from '../components/money/TransactionsCard'
import { WaitingFilesCard } from '../components/money/WaitingFilesCard'
import { EmptyMoney } from '../components/money/EmptyMoney'
import { Skeleton, SkeletonGroup } from '../components/ui/Skeleton'
import { useMoneyMode } from '../lib/moneyMode'
import type { Go, Intent } from '../lib/navigation'

/**
 * Money (design: stage-2/Main.dc.html): the summary, what needs a look, the forecast and the
 * accounts, the monthly estimate and the recurring payments, the transactions, then the imports. One
 * rendering path for live and sample data (lib/moneyData); before the first import, the empty
 * state (Empty.dc.html). While the mode is not known, the view's own shapes show.
 */
export function Money({ go, intent }: { go: Go; intent: Intent | null }) {
  const { mode } = useMoneyMode()
  if (mode === 'empty') return <EmptyMoney />
  return (
    <MoneyProvider>
      <MoneyView go={go} txAccount={intent?.accountId} />
    </MoneyProvider>
  )
}

const LOADING = { data: undefined, loading: true, failed: false, stale: false } as const

function MoneyView({ go, txAccount }: { go: Go; txAccount: string | undefined }) {
  const { sample, today } = useMoneySource()
  const { leaveSample } = useMoneyMode()
  const { settings } = useSettings()
  const accounts = useMoneyAccounts()
  const estimate = useMoneyEstimate()
  const alerts = useMoneyAlerts()
  const recurring = useMoneyRecurring()
  const items = accounts.data?.items
  const primary = items ? primaryAccount(items, settings.displayCurrency) : undefined
  const [chosen, setChosen] = useState<string | undefined>(undefined)
  const forecastId = chosen !== undefined && items?.some((a) => a.id === chosen) ? chosen : primary?.id
  const primaryForecast = useMoneyForecast(primary?.id)
  const [balanceFor, setBalanceFor] = useState<AccountSummary | null>(null)

  const names = useMemo(() => new Map((items ?? []).map((a) => [a.id, a.name])), [items])
  const currencies = useMemo(() => new Map((items ?? []).map((a) => [a.id, a.currency])), [items])

  return (
    <div className="view money">
      <MoneySummary
        sample={sample}
        accounts={accounts}
        estimate={estimate}
        alerts={alerts}
        primary={primary}
        primaryForecast={primaryForecast}
        onManageAccounts={() => go('accounts')}
        onLeaveSample={leaveSample}
      />

      <WaitingFilesCard />

      <AlertsCard alerts={items ? alerts : LOADING} accountNames={names} />

      <div className="money-grid forecast-row">
        <ForecastCard accounts={items} accountId={forecastId} onAccountChange={setChosen} onAddBalance={setBalanceFor} />
        <AccountsCard accounts={accounts} onAddBalance={setBalanceFor} />
      </div>

      <div className="money-grid halves">
        <EstimateCard estimate={estimate} />
        <RecurringCard recurring={items ? recurring : LOADING} currencies={currencies} />
      </div>

      {items ? <TransactionsCard accounts={items} today={today} initialAccountId={txAccount} /> : <TransactionsSkeleton />}

      {!sample && items && <ImportsCard accountNames={names} go={go} />}

      <BalanceDialog
        account={balanceFor}
        displayCurrency={accounts.data?.total.currency ?? settings.displayCurrency}
        rates={accounts.data?.total.rates ?? null}
        today={today}
        onClose={() => setBalanceFor(null)}
      />
    </div>
  )
}

function TransactionsSkeleton() {
  const { t } = useTranslation()
  return (
    <section className="card">
      <SkeletonGroup label={t('ui.loading')}>
        <Skeleton width="20%" />
        <Skeleton shape="block" />
      </SkeletonGroup>
    </section>
  )
}
