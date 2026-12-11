import { useTranslation } from 'react-i18next'
import { Upload } from 'lucide-react'
import type { AccountList, AccountSummary, AlertList, CombinedEstimateResponse, ForecastResponse } from '@aide/shared'
import { useFormat } from '../../lib/format'
import { useSettings } from '../../lib/settings'
import type { Loadable } from '../../lib/moneyData'
import { averagePeriod, bufferCrossing, convertedCurrencies, lowestCause } from '../../lib/moneyModel'
import { useImporter } from '../../lib/importer'
import { Button } from '../ui/Button'
import { Skeleton, SkeletonGroup } from '../ui/Skeleton'
import { oneStop } from '../../i18n/moneyAlerts'

interface Props {
  sample: boolean
  accounts: Loadable<AccountList>
  estimate: Loadable<CombinedEstimateResponse>
  alerts: Loadable<AlertList>
  primary: AccountSummary | undefined
  primaryForecast: Loadable<ForecastResponse>
  onManageAccounts: () => void
  /** Back to the empty state, from sample data. Absent without a core (nothing to import into). */
  onLeaveSample?: () => void
}

/** The view's opening: the sentence (total and low point), then the four tiles. */
export function MoneySummary({ sample, accounts, estimate, alerts, primary, primaryForecast, onManageAccounts, onLeaveSample }: Props) {
  const { t } = useTranslation()
  const f = useFormat()
  const { settings } = useSettings()
  const importer = useImporter()
  const list = accounts.data
  const fc = primaryForecast.data?.forecast ?? null

  let sentence: string | null = null
  if (list) {
    const total = list.total
    const amount = f.minor(total.amountMinor, total.currency)
    const counted = total.accounts.length
    const parts: string[] = [
      counted === list.items.length
        ? t('money.summary.total', { amount, count: counted })
        : t('money.summary.partial', { amount, counted, count: list.items.length }),
    ]
    if (fc?.lowest && primary) {
      const cause = lowestCause(fc)
      const values = { amount: f.minor(fc.lowest.balanceMinor, fc.currency), date: f.date(fc.lowest.date), account: primary.name }
      parts.push(cause ? t('money.summary.lowestAfter', { ...values, label: cause.label }) : t('money.summary.lowest', values))
    }
    sentence = oneStop(parts.join(' '))
  }

  const crossing = alerts.data ? bufferCrossing(alerts.data.items, settings.displayCurrency) : null
  const est = estimate.data
  const period = est ? averagePeriod(est.averageDays) : null

  return (
    <>
      <header className="page-head money-head">
        <div>
          <h1>
            {t('money.title')}
            {sample && <span className="pill sample-pill">{t('money.sample')}</span>}
          </h1>
          {sentence ? (
            <p className="lede">{sentence}</p>
          ) : (
            <div className="lede">
              <SkeletonGroup label={t('money.loading')}>
                <Skeleton width="80%" />
                <Skeleton width="55%" />
              </SkeletonGroup>
            </div>
          )}
          {sample && (
            <p className="sample-note">
              {t('money.sampleNote')}{' '}
              {onLeaveSample && (
                <Button variant="ghost" size="small" className="inline-action" onPress={onLeaveSample}>
                  {t('money.leaveSample')}
                </Button>
              )}
            </p>
          )}
        </div>
        <div className="money-head-actions">
          <Button onPress={onManageAccounts}>{t('money.manageAccounts')}</Button>
          <Button variant="primary" onPress={importer.start}>
            <Upload size={15} aria-hidden /> {t('import.start')}
          </Button>
        </div>
      </header>

      <section className="tiles money-tiles" aria-label={t('money.tiles.label')}>
        <Tile
          className="wide-only"
          label={t('money.tiles.total', { currency: list?.total.currency ?? settings.displayCurrency })}
          value={list ? f.minor(list.total.amountMinor, list.total.currency) : null}
          sub={
            list
              ? list.total.leftOut.length > 0
                ? t('money.tiles.leftOut', { count: list.total.leftOut.length })
                : list.total.rates && convertedCurrencies(list.total).length > 0
                  ? t('money.tiles.rateOf', { currencies: convertedCurrencies(list.total).join(', '), date: f.date(list.total.rates.date) })
                  : t('money.tiles.sameCurrency', { currency: list.total.currency })
              : null
          }
        />
        <Tile
          label={t('money.tiles.committed')}
          value={est ? f.minor(est.committedMinor, est.currency, { round: true }) : null}
          sub={est ? t('money.tiles.committedCount', { count: est.committedCount }) : null}
        />
        <Tile
          label={t('money.tiles.dayToDay')}
          value={est ? f.minor(est.dayToDayMinor, est.currency, { round: true }) : null}
          sub={
            est
              ? period
                ? t(period.unit === 'months' ? 'money.tiles.averageMonths' : 'money.tiles.averageDays', { count: period.count })
                : t('money.tiles.noAverage')
              : null
          }
        />
        <Tile
          className="wide-only"
          label={t('money.tiles.buffer')}
          value={f.minor(settings.safetyBufferMinor, settings.displayCurrency, { round: true })}
          sub={alerts.data ? (crossing ? t('money.tiles.bufferCrossed', { date: f.date(crossing) }) : t('money.tiles.bufferClear')) : null}
          warn={crossing !== null}
        />
      </section>
    </>
  )
}

function Tile({ label, value, sub, warn = false, className = '' }: { label: string; value: string | null; sub: string | null; warn?: boolean; className?: string }) {
  return (
    <div className={`tile ${className}`}>
      <div className="stat-label">{label}</div>
      {value === null ? <Skeleton shape="figure" width="70%" /> : <div className="tile-value">{value}</div>}
      {sub === null ? <Skeleton width="60%" /> : <div className={`stat-sub ${warn ? 'warn-text' : ''}`}>{sub}</div>}
    </div>
  )
}
