import { ArrowRight, Check, Mail } from 'lucide-react'
import { Trans, useTranslation } from 'react-i18next'
import { useStore } from '../lib/store'
import { useFormat } from '../lib/format'
import { AlertRow, Avatar, Card, Empty } from '../components/bits'
import { BalanceChart } from '../components/BalanceChart'
import { inDays, todayIso } from '../lib/dates'
import type { View } from '../App'

export function Today({ go, openEmail }: { go: (v: View) => void; openEmail: (id: string) => void }) {
  const s = useStore()
  const { t } = useTranslation()
  const f = useFormat()
  const hour = new Date().getHours()
  const greeting = t(hour < 12 ? 'today.morning' : hour < 18 ? 'today.afternoon' : 'today.evening')
  const urgent = s.alerts.filter((a) => a.severity !== 'info')
  const mail = s.important.filter((e) => !s.handled.includes(e.id))
  const dueSoon = s.reminders.filter((r) => !r.done && r.due <= inDays(2)).sort((a, b) => (a.due < b.due ? -1 : 1))
  const upcoming = s.recurring.filter((r) => r.overdueDays === 0 && r.nextDate > todayIso() && r.nextDate <= inDays(10))
  const low = s.forecast.filter((p) => p.projected).reduce((m, p) => (p.balance < m.balance ? p : m))
  const filtered = s.emails.length - s.important.length
  const bold = { b: <b /> }

  return (
    <div className="view">
      <header className="hero">
        <p className="eyebrow">{f.longDate(todayIso())}</p>
        <h1>{greeting}</h1>
        <p className="lede">
          {urgent.length + mail.length === 0 ? (
            t('today.caughtUp')
          ) : (
            <Trans
              i18nKey={dueSoon.length > 0 ? 'today.attentionWithReminders' : 'today.attention'}
              components={{
                issues: <Trans i18nKey="today.issues" count={urgent.length} components={bold} />,
                emails: <Trans i18nKey="today.emails" count={mail.length} components={bold} />,
                reminders: <Trans i18nKey="today.reminders" count={dueSoon.length} components={bold} />,
              }}
            />
          )}
        </p>
      </header>

      <div className="grid two">
        <div className="stack">
          <Card
            title={t('today.needsAttention')}
            action={<button className="link" onClick={() => go('money')}>{t('today.allAlerts')} <ArrowRight size={14} /></button>}
          >
            {urgent.length === 0 ? <Empty>{t('today.noIssues')}</Empty> : urgent.map((a) => <AlertRow key={a.id} alert={a} />)}
          </Card>

          <Card
            title={t('today.importantEmail')}
            action={<button className="link" onClick={() => go('inbox')}>{t('today.openInbox')} <ArrowRight size={14} /></button>}
          >
            {mail.length === 0 ? (
              <Empty>{t('today.noEmail')}</Empty>
            ) : (
              mail.slice(0, 5).map((e) => (
                <button className="mail-row" key={e.id} onClick={() => openEmail(e.id)}>
                  <Avatar name={e.from} />
                  <span className="mail-main">
                    <span className="mail-top">
                      <strong>{e.from}</strong>
                      <time>{f.hoursAgo(e.hoursAgo)}</time>
                    </span>
                    <span className="mail-subject">{e.subject}</span>
                    <span className="mail-summary">{e.summary}</span>
                  </span>
                </button>
              ))
            )}
            {filtered > 0 && (
              <p className="footnote">
                <Mail size={13} /> {t('today.filteredOut', { count: filtered })}
              </p>
            )}
          </Card>
        </div>

        <div className="stack">
          <Card className="balance-card">
            <div className="stat-label">{t('today.currentAccount')}</div>
            <div className="hero-number">{f.money(s.balance)}</div>
            <div className={`stat-sub ${low.balance < s.buffer ? 'warn' : ''}`}>
              <Trans
                i18nKey="today.lowest"
                values={{ amount: f.money(low.balance), when: f.relative(low.date, { inline: true }) }}
                components={bold}
              />
            </div>
            <BalanceChart points={s.forecast.slice(20)} buffer={s.buffer} height={190} />
          </Card>

          <Card
            title={t('today.comingUp')}
            action={<button className="link" onClick={() => go('reminders')}>{t('today.remindersLink')} <ArrowRight size={14} /></button>}
          >
            <ul className="list">
              {dueSoon.map((r) => (
                <li key={r.id}>
                  <button className="check" onClick={() => s.toggleReminder(r.id)} aria-label={t('reminders.complete', { title: r.title })}>
                    <Check size={12} />
                  </button>
                  <span className="grow">{r.title}</span>
                  <span className={`when ${r.due < todayIso() ? 'late' : ''}`}>{f.relative(r.due)}</span>
                </li>
              ))}
              {upcoming.map((r) => (
                <li key={r.merchant}>
                  <span className={`dot-mark ${r.amount > 0 ? 'in' : ''}`} />
                  <span className="grow">{r.merchant}</span>
                  <span className="num">{f.money(r.amount, { sign: true })}</span>
                  <span className="when">{f.relative(r.nextDate)}</span>
                </li>
              ))}
            </ul>
            {dueSoon.length + upcoming.length === 0 && <Empty>{t('today.nothingScheduled')}</Empty>}
          </Card>
        </div>
      </div>
    </div>
  )
}
