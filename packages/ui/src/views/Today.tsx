import { useMemo } from 'react'
import { ArrowRight, BellPlus, Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { Alert, CombinedTotal } from '@aide/shared'
import '../styles/money.css'
import { useStore } from '../lib/store'
import { useSettings } from '../lib/settings'
import { useFormat } from '../lib/format'
import { useClock, useNow } from '../lib/clock'
import { useImporter } from '../lib/importer'
import { useMoneyMode } from '../lib/moneyMode'
import { useMoneyAccounts, useMoneyAlerts, useMoneyForecast, useMoneyRecurring, useMoneySource } from '../lib/moneyData'
import { bufferCrossing, convertedCurrencies, forecastBlock, primaryAccount, totalSummary, upcomingPoints } from '../lib/moneyModel'
import { useMailSummary } from '../lib/mailData'
import { formatCount } from '../lib/mailboxModel'
import { useMailMode } from '../lib/mailMode'
import { attentionAlerts, comingUp, mailboxRow, mailBrief, mailRow, openAlertCount } from '../lib/todayModel'
import { moneyAlertText, oneStop } from '../i18n/moneyAlerts'
import type { Go } from '../lib/navigation'
import { MoneyProvider } from '../components/money/MoneyProvider'
import { ForecastChart } from '../components/money/ForecastChart'
import { Button } from '../components/ui/Button'
import { Skeleton, SkeletonGroup } from '../components/ui/Skeleton'

interface Props {
  go: Go
}

/**
 * Today (design: stage-2 and stage-3/Today.dc.html): the briefing sentence, what needs attention,
 * the mail in figures, the balance with the next 30 days, and what is coming up. The money parts
 * read the same data as Money, the mail parts the same as the Inbox.
 */
export function Today(props: Props) {
  return (
    <MoneyProvider>
      <TodayView {...props} />
    </MoneyProvider>
  )
}

function TodayView({ go }: Props) {
  const { t, i18n } = useTranslation()
  const f = useFormat()
  const s = useStore()
  const { settings } = useSettings()
  const { hour } = useClock()
  const now = useNow()
  const { mode } = useMoneyMode()
  const { mode: mailMode } = useMailMode()
  const mail = useMailSummary()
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
  const alertItems = alerts.data?.items ?? []
  const open = openAlertCount(alertItems)
  const crossing = bufferCrossing(alertItems, settings.displayCurrency)
  const upcoming = comingUp(recurring.data?.items ?? [], s.reminders, currencies, today)

  // Alerts that press, then mailboxes nothing arrives from, then the rest, mail last.
  const listed = attentionAlerts(alertItems)
  const pressing = listed.filter((a) => a.severity !== 'info')
  const others = listed.filter((a) => a.severity === 'info')
  const mailboxes = mail?.needAttention ?? []
  const emails = mail?.latestImportant ?? []
  const alertRow = (a: Alert) => <AttentionAlert key={a.id} alert={a} accountName={names.get(a.accountId) ?? ''} go={go} />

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
          {[moneyLine, mail && mailBrief(t, mail)].filter(Boolean).join(' ')}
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
              {pressing.map(alertRow)}
              {mailboxes.map((m) => {
                const row = mailboxRow(t, m, i18n.language)
                return (
                  <li key={row.id} className="attention-row">
                    <span className="pill warning">{t('today.checkPill')}</span>
                    <div className="grow">
                      <div className="strong">{row.title}</div>
                      <div className="attention-detail">
                        {row.detail} <span className="muted">· {t('nav.settings')}</span>
                      </div>
                    </div>
                    <Button variant={row.signIn ? 'secondary' : 'ghost'} onPress={() => go('settings', { mailboxId: row.id })}>
                      {t(row.signIn ? 'today.mailbox.act' : 'today.mailbox.see')}
                    </Button>
                  </li>
                )
              })}
              {others.map(alertRow)}
              {emails.map((e) => {
                const row = mailRow(t, e, now, i18n.language, mailMode === 'sample')
                return (
                  <li key={e.id} className="attention-row">
                    <span className="pill accent">{t('today.mailPill')}</span>
                    <div className="grow">
                      <div className="strong attention-mail">{row.title}</div>
                      <div className="attention-detail">{row.detail}</div>
                    </div>
                    <Button variant="ghost" onPress={() => go('inbox', { emailId: e.id })} aria-label={t('today.openMailLabel', { subject: row.title })}>
                      {t('today.openMail')}
                    </Button>
                  </li>
                )
              })}
              {open === 0 && mailboxes.length === 0 && emails.length === 0 && <li className="muted-line">{t('today.nothing')}</li>}
            </ul>
          )}
        </section>

        <div className="stack">
          <MailCard go={go} />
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
                  <div className="coming-amount">{t(i.sample ? 'today.reminderSample' : 'today.reminder')}</div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="caption">
        {[mail && t('today.footnoteMail'), upcoming.some((i) => i.kind === 'reminder' && i.sample) && t('today.footnoteReminders')].filter(Boolean).join(' ')}
      </p>
    </div>
  )
}

/** The mail in figures: to read, not sorted, filtered out, and how the mailboxes are. */
function MailCard({ go }: { go: Go }) {
  const { t, i18n } = useTranslation()
  const { mode, exploreSample } = useMailMode()
  const mail = useMailSummary()
  const n = (x: number) => formatCount(x, i18n.language)
  const lines = mail && [
    { label: t('today.mail.unsorted'), value: n(mail.toRead.unsorted) },
    { label: t('today.mail.filtered', { days: mail.filteredDays }), value: n(mail.filtered) },
    ...(mode === 'live' ? [{ label: t('today.mail.upToDate'), value: t('today.mail.ofTotal', { n: n(mail.mailboxes.upToDate), total: n(mail.mailboxes.total) }) }] : []),
  ]
  return (
    <section className="card today-mail" aria-labelledby="today-mail">
      <div className="card-head">
        <h2 id="today-mail">{t('today.mail.title')}</h2>
        {mode === 'sample' && <span className="pill sample-pill">{t('inbox.sample.pill')}</span>}
      </div>
      {mode === 'empty' ? (
        <div className="today-start">
          <p>{t('today.mail.start')}</p>
          <div className="today-start-actions">
            <Button onPress={() => go('settings', { addMailbox: true })}>{t('inbox.empty.add')}</Button>
            <Button variant="ghost" onPress={exploreSample}>
              {t('inbox.empty.sample')}
            </Button>
          </div>
        </div>
      ) : !mail || !lines ? (
        <SkeletonGroup label={t('ui.loading')}>
          <Skeleton shape="figure" width="30%" />
          <Skeleton width="80%" />
          <Skeleton width="70%" />
        </SkeletonGroup>
      ) : (
        <>
          <p className="today-mail-count">
            <span className="hero-number">{n(mail.toRead.important)}</span> {t('today.mail.important', { count: mail.toRead.important })}
          </p>
          <dl className="today-mail-lines">
            {lines.map((l) => (
              <div key={l.label}>
                <dt>{l.label}</dt>
                <dd className="num">{l.value}</dd>
              </div>
            ))}
          </dl>
          <Button size="small" onPress={() => go('inbox')}>
            {t('today.mail.go')}
          </Button>
        </>
      )}
    </section>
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
