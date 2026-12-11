import { useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import type { AccountSummary, Forecast } from '@aide/shared'
import { useFormat } from '../../lib/format'
import { useSettings } from '../../lib/settings'
import { useMoneyForecast } from '../../lib/moneyData'
import { forecastBlock, hasShortHistory, lowestCause, todayPoint, upcomingPoints } from '../../lib/moneyModel'
import { NARROW, useMediaQuery } from '../../lib/useMediaQuery'
import { Button } from '../ui/Button'
import { Segmented } from '../ui/Segmented'
import { Select } from '../ui/Select'
import { Skeleton, SkeletonGroup } from '../ui/Skeleton'
import { Cell, Column, Row, Table, TableBody, TableHeader } from '../ui/Table'
import { ForecastChart } from './ForecastChart'

interface Props {
  accounts: AccountSummary[] | undefined
  accountId: string | undefined
  onAccountChange: (id: string) => void
  onAddBalance: (account: AccountSummary) => void
}

/** The next 30 days of one account: today's balance, the low point and why, a chart or a table. */
export function ForecastCard({ accounts, accountId, onAccountChange, onAddBalance }: Props) {
  const { t } = useTranslation()
  const { settings } = useSettings()
  const narrow = useMediaQuery(NARROW)
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const forecast = useMoneyForecast(accountId)
  const account = accounts?.find((a) => a.id === accountId)

  const head = (
    <div className="card-head forecast-head">
      <h2 id="money-forecast">{t('money.forecast.title')}</h2>
      <div className="forecast-controls">
        {accounts && accounts.length > 1 && accountId && (
          <Select
            aria-label={t('money.forecast.account')}
            value={accountId}
            options={accounts.map((a) => ({ id: a.id, label: a.name }))}
            onChange={onAccountChange}
          />
        )}
        {!narrow && (
          <Segmented
            label={t('money.forecast.view')}
            value={view}
            onChange={(v) => setView(v === 'table' ? 'table' : 'chart')}
            options={[
              { id: 'chart', label: t('money.forecast.chart') },
              { id: 'table', label: t('money.forecast.table') },
            ]}
          />
        )}
      </div>
    </div>
  )

  let body
  if (forecast.loading || !account) {
    body = (
      <SkeletonGroup label={t('ui.loading')}>
        <Skeleton shape="figure" width="40%" />
        <Skeleton width="60%" />
        <Skeleton shape="block" />
      </SkeletonGroup>
    )
  } else if (!forecast.data) {
    body = <p className="muted-line">{t('money.unavailable')}</p>
  } else if (!forecast.data.forecast) {
    const block = forecastBlock(forecast.data.notes)
    body = (
      <div className="notice">
        <p>
          {block === 'credit-card'
            ? t('money.forecast.creditCard', { account: account.name })
            : block === 'no-transactions'
              ? t('money.forecast.noTransactions', { account: account.name })
              : t('money.forecast.noBalance', { account: account.name })}
        </p>
        {block === 'no-balance' && (
          <Button variant="primary" onPress={() => onAddBalance(account)}>
            {t('money.accounts.addBalance')}
          </Button>
        )}
      </div>
    )
  } else {
    const fc = forecast.data.forecast
    const buffer = fc.currency === settings.displayCurrency ? settings.safetyBufferMinor : null
    body = (
      <>
        <Headline forecast={fc} />
        {view === 'chart' ? (
          <>
            <ForecastChart points={upcomingPoints(fc)} currency={fc.currency} bufferMinor={buffer} accountName={account.name} lowest={fc.lowest} />
            <p className="footnote">
              <i className="key-line dashed" aria-hidden />
              {t('money.forecast.legend')}
            </p>
          </>
        ) : (
          <ForecastTable forecast={fc} accountName={account.name} />
        )}
        {narrow && (
          <Button className="wide" onPress={() => setView(view === 'chart' ? 'table' : 'chart')}>
            {t(view === 'chart' ? 'money.forecast.viewTable' : 'money.forecast.viewChart')}
          </Button>
        )}
        {buffer === null && <p className="footnote">{t('money.forecast.bufferOther', { currency: settings.displayCurrency })}</p>}
        {hasShortHistory(forecast.data.notes) && <p className="footnote">{t('money.forecast.shortHistory')}</p>}
      </>
    )
  }

  return (
    <section className="card forecast-card" aria-labelledby="money-forecast">
      {head}
      {body}
    </section>
  )
}

function Headline({ forecast }: { forecast: Forecast }) {
  const { t } = useTranslation()
  const f = useFormat()
  const now = todayPoint(forecast)
  const low = forecast.lowest
  const cause = lowestCause(forecast)
  return (
    <div className="forecast-figure">
      {now && <div className="hero-number">{f.minor(now.balanceMinor, forecast.currency)}</div>}
      {low && (
        <p className="forecast-low">
          {t('money.forecast.today')}{' '}
          <Trans
            i18nKey={cause ? 'money.forecast.lowestAfter' : 'money.forecast.lowest'}
            values={{
              amount: f.minor(low.balanceMinor, forecast.currency),
              date: f.date(low.date),
              label: cause?.label,
              payment: cause ? f.minor(Math.abs(cause.amountMinor), forecast.currency) : undefined,
            }}
            components={{ b: <strong /> }}
          />
        </p>
      )}
    </div>
  )
}

/** The chart's table alternative (spec §14.2): every day, its balance and what moves it. */
function ForecastTable({ forecast, accountName }: { forecast: Forecast; accountName: string }) {
  const { t } = useTranslation()
  const f = useFormat()
  const rows = upcomingPoints(forecast)
  return (
    <div className="scroll-box">
      <Table aria-label={`${t('money.forecast.title')} · ${accountName}`}>
        <TableHeader>
          <Column isRowHeader>{t('money.forecast.date')}</Column>
          <Column align="end">{t('money.forecast.balance')}</Column>
          <Column>{t('money.forecast.events')}</Column>
        </TableHeader>
        <TableBody items={rows}>
          {(p) => (
            <Row id={p.date} className={p.date === forecast.lowest?.date ? 'low' : undefined}>
              <Cell className="nowrap">
                {f.date(p.date)}
                {p.projected ? '' : ` · ${t('date.today')}`}
              </Cell>
              <Cell align="end" numeric className="nowrap">
                <span className="strong">{f.minor(p.balanceMinor, forecast.currency)}</span>
              </Cell>
              <Cell>
                {p.events.map((e) => `${e.label} ${f.minor(e.amountMinor, forecast.currency, { sign: true })}`).join(', ')}
              </Cell>
            </Row>
          )}
        </TableBody>
      </Table>
    </div>
  )
}
