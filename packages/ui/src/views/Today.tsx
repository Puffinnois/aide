import { useMemo } from 'react'
import { ArrowRight, BellPlus, Check, Mail } from 'lucide-react'
import { Trans, useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { Alert, CombinedTotal } from '@aide/shared'
import '../styles/money.css'
import { useStore } from '../lib/store'
import { useSettings } from '../lib/settings'
import { useFormat } from '../lib/format'
import { useClock } from '../lib/clock'
import { useImporter } from '../lib/importer'
import { useMoneyMode } from '../lib/moneyMode'
import { useMoneyAccounts, useMoneyAlerts, useMoneyForecast, useMoneyRecurring, useMoneySource } from '../lib/moneyData'
import { bufferCrossing, convertedCurrencies, forecastBlock, primaryAccount, totalSummary, upcomingPoints } from '../lib/moneyModel'
import { attentionAlerts, comingUp, openAlertCount } from '../lib/todayModel'
import { moneyAlertText, oneStop } from '../i18n/moneyAlerts'
import type { Go } from '../lib/navigation'
import { MoneyProvider } from '../components/money/MoneyProvider'
import { ForecastChart } from '../components/money/ForecastChart'
import { Button } from '../components/ui/Button'
import { Skeleton, SkeletonGroup } from '../components/ui/Skeleton'

interface Props {
  go: Go
  openEmail: (id: string) => void
}

/**
 * Today (design: stage-2/Today.dc.html): the briefing sentence, what needs attention, the balance
 * with the next 30 days, and what is coming up. The money parts read the same data as Money;
 * mail stays sample data until stage 3 and says so.
 */
export function Today(props: Props) {
  return (
    <MoneyProvider>
      <TodayView {...props} />
    </MoneyProvider>
  )
}

/** Important mail shown among the things needing attention: sample data, labelled. */
const MAIL_ROWS = 2

function TodayView({ go, openEmail }: Props) {
  const { t } = useTranslation()
  const f = useFormat()
  const s = useStore()
  const { settings } = useSettings()
  const { hour } = useClock()
  const { mode } = useMoneyMode()
  const { today } = useMoneySource()
  const accounts = useMoneyAccounts()
  const alerts = useMoneyAlerts()
  const recurring = useMoneyRecurring()
  const items = accounts.data?.items
  const primary = items ? primaryAccount(items, settings.displayCurrency) : undefined
  const forecast = useMoneyForecast(primary?.id)
  const empty = mode === 'empty'

  const names = useMemo(() => new Map((items ?? []).map((a) => [a.id, a.name])), [items])
  const currencies = useMemo(() => new Map((items ?? []).map((a) => [a.id, a.currency])), [items])
  const mail = s.important.filter((e) => !s.handled.includes(e.id))
  const alertItems = alerts.data?.items ?? []
  const open = openAlertCount(alertItems)
  const crossing = bufferCrossing(alertItems, settings.displayCurrency)
  const upcoming = comingUp(recurring.data?.items ?? [], s.reminders, currencies, today)

  const greeting = t(hour < 12 ? 'today.morning' : hour < 18 ? 'today.afternoon' : 'today.evening')
  const moneyLine = empty
    ? t('today.brief.noAccount')
    : !alerts.data
      ? null
      : oneStop(
          [open > 0 ? t('today.brief.alerts', { count: open }) : null, crossing ? t('today.brief.buffer', { date: f.date(crossing) }) : null]
            .filter(Boolean)
            .join(' ') || t('today.brief.clear'),
        )

  return (
    <div className="view today">
      <header className="hero">
        <h1>{greeting}</h1>
        <p className="lede">
          {moneyLine}{' '}
          {mail.length > 0 && <Trans i18nKey="today.brief.mail" count={mail.length} components={{ m: <span className="muted" /> }} />}
        </p>
      </header>

      <div className="today-grid">
        <section className="card today-attention" aria-labelledby="today-attention">
          <div className="card-head">
            <h2 id="today-attention">{t('today.needsAttention')}</h2>
            {!empty && (
              <Button variant="ghost" size="small" onPress={() => go('money')}>
                {t('today.allAlerts')} <ArrowRight size={14} aria-hidden />
              </Button>
            )}
          </div>
          {alerts.loading && !empty ? (
            <SkeletonGroup label={t('ui.loading')}>
              <Skeleton width="60%" />
              <Skeleton width="80%" />
            </SkeletonGroup>
          ) : (
            <ul className="attention-list">
              {attentionAlerts(alertItems).map((a) => (
                <AttentionAlert key={a.id} alert={a} accountName={names.get(a.accountId) ?? ''} go={go} />
              ))}
              {mail.slice(0, MAIL_ROWS).map((e) => (
                <li key={e.id} className="attention-row">
                  <span className="pill info">{t('today.samplePill')}</span>
                  <div className="grow">
                    <div className="strong">{e.subject}</div>
                    <div className="attention-detail">{t('today.mailDetail', { from: e.from })}</div>
                  </div>
                  <Button variant="ghost" onPress={() => openEmail(e.id)}>
                    <Mail size={14} aria-hidden /> {t('today.openMail')}
                  </Button>
                </li>
              ))}
              {open === 0 && mail.length === 0 && <li className="muted-line">{t('today.nothing')}</li>}
            </ul>
          )}
        </section>

        <section className="card today-balance" aria-labelledby="today-balance">
          <h2 id="today-balance">{t('today.balance')}</h2>
          {empty ? (
            <StartPrompt />
          ) : !accounts.data ? (
            <SkeletonGroup label={t('ui.loading')}>
              <Skeleton shape="figure" width="60%" />
              <Skeleton width="70%" />
              <Skeleton shape="block" height={100} />
            </SkeletonGroup>
          ) : (
            <>
              {accounts.data.total.accounts.length > 0 ? (
                <div className="hero-number">{f.minor(accounts.data.total.amountMinor, accounts.data.total.currency)}</div>
              ) : (
                // Nothing counted: a figure of 0.00 would read as a real balance.
                <p className="no-total">{noTotalSentence(accounts.data.total, t)}</p>
              )}
              <div className="stat-sub">
                {[
                  t('today.accounts', { count: accounts.data.items.length }),
                  accounts.data.total.rates && convertedCurrencies(accounts.data.total).length > 0
                    ? t('money.tiles.rateOf', { currencies: convertedCurrencies(accounts.data.total).join(', '), date: f.date(accounts.data.total.rates.date) })
                    : null,
                  accounts.data.total.leftOut.length > 0 ? t('money.tiles.leftOut', { count: accounts.data.total.leftOut.length }) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
              {primary && forecast.data?.forecast ? (
                <div className="today-chart">
                  <ForecastChart
                    points={upcomingPoints(forecast.data.forecast)}
                    currency={forecast.data.forecast.currency}
                    bufferMinor={forecast.data.forecast.currency === settings.displayCurrency ? settings.safetyBufferMinor : null}
                    accountName={primary.name}
                    lowest={forecast.data.forecast.lowest}
                    compact
                  />
                </div>
              ) : primary && forecast.data && forecastBlock(forecast.data.notes) === 'no-balance' ? (
                <div className="notice">
                  <p>{t('today.noForecast', { account: primary.name })}</p>
                  <Button onPress={() => go('accounts', { accountId: primary.id, balance: true })}>{t('money.accounts.addBalance')}</Button>
                </div>
              ) : forecast.loading && primary ? (
                <Skeleton shape="block" height={100} />
              ) : null}
            </>
          )}
        </section>
      </div>

      <section className="card today-coming" aria-labelledby="today-coming">
        <h2 id="today-coming">{t('today.comingUp')}</h2>
        {recurring.loading && !empty ? (
          <SkeletonGroup label={t('ui.loading')}>
            <Skeleton width="40%" />
          </SkeletonGroup>
        ) : upcoming.length === 0 ? (
          <p className="muted-line">{t(empty ? 'today.comingUpEmpty' : 'today.nothingScheduled')}</p>
        ) : (
          <ul className="coming-grid">
            {upcoming.map((i) => (
              <li key={`${i.kind}-${i.id}`}>
                <div className="caption">{f.relative(i.date)}</div>
                <div className="strong clip">{i.name}</div>
                {i.kind === 'payment' ? (
                  <div className={`num ${i.amountMinor > 0 ? 'pos' : 'coming-amount'}`}>{f.minor(i.amountMinor, i.currency, { sign: true })}</div>
                ) : (
                  <div className="coming-amount">{t('today.reminder')}</div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function AttentionAlert({ alert, accountName, go }: { alert: Alert; accountName: string; go: Go }) {
  const { t } = useTranslation()
  const f = useFormat()
  const { addReminder, reminders } = useStore()
  const { title, detail, suggestion } = moneyAlertText(alert, t, f, accountName)
  const due = alert.suggestDueInDays
  const added = reminders.some((r) => r.alertId === alert.id)
  return (
    <li className="attention-row">
      <span className={`pill ${alert.severity}`}>{t(`severity.${alert.severity}`)}</span>
      <div className="grow">
        <div className="strong">{title}</div>
        <div className="attention-detail">
          {detail} <span className="muted">· {t('nav.money')}</span>
        </div>
      </div>
      {alert.kind === 'low-balance' ? (
        <Button variant="ghost" onPress={() => go('money')}>
          {t('today.seeForecast')}
        </Button>
      ) : suggestion !== undefined && due !== undefined ? (
        added ? (
          <span className="done-note">
            <Check size={14} aria-hidden /> {t('alert.reminderAdded')}
          </span>
        ) : (
          <Button onPress={() => addReminder({ title: suggestion, alertId: alert.id }, due)}>
            <BellPlus size={14} aria-hidden /> {t('alert.remindMe')}
          </Button>
        )
      ) : (
        <Button variant="ghost" onPress={() => go('money')}>
          {t('today.seeInMoney')}
        </Button>
      )}
    </li>
  )
}

/** Today's balance card before the first import. */
function StartPrompt() {
  const { t } = useTranslation()
  const importer = useImporter()
  const { exploreSample } = useMoneyMode()
  return (
    <div className="today-start">
      <p>{t('today.start')}</p>
      <div className="today-start-actions">
        <Button variant="primary" onPress={importer.start}>
          {t('empty.start.choose')}
        </Button>
        <Button variant="ghost" onPress={exploreSample}>
          {t('empty.sample.explore')}
        </Button>
      </div>
    </div>
  )
}

/** Today's line when no account counts towards the total (no balance, or no rate yet). */
function noTotalSentence(total: CombinedTotal, t: TFunction): string {
  return totalSummary(total)
    .flatMap((p) => (p.key === 'noneNoBalance' || p.key === 'noneCounted' ? [t(`money.summary.${p.key}`, { count: p.count })] : []))
    .join(' ')
}
