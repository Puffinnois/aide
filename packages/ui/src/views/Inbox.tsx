import { useState } from 'react'
import { BellPlus, Check, Copy, PenLine, SlidersHorizontal, Sparkles, Star, VolumeX } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useStore } from '../lib/store'
import { useFormat } from '../lib/format'
import { Avatar, Card, Empty } from '../components/bits'
import { DEFAULT_RULES, isImportant } from '../lib/sampleMail'
import type { EmailAction, EmailCategory } from '../lib/types'

const CATEGORIES = Object.keys(DEFAULT_RULES.categories) as EmailCategory[]

export function Inbox({ selected, select }: { selected: string | null; select: (id: string | null) => void }) {
  const s = useStore()
  const { t } = useTranslation()
  const f = useFormat()
  const [tab, setTab] = useState<'important' | 'other'>('important')
  const [showRules, setShowRules] = useState(false)
  const [draft, setDraft] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const other = s.emails.filter((e) => !isImportant(e, s.rules)).sort((a, b) => a.hoursAgo - b.hoursAgo)
  const list = tab === 'important' ? s.important : other
  const email = s.emails.find((e) => e.id === selected) ?? null
  const vip = email ? s.rules.vip.includes(email.address) : false
  const muted = email ? s.rules.muted.includes(email.address) : false

  const run = (a: EmailAction) => {
    if (a.kind === 'reminder' && a.title) s.addReminder({ title: a.title, source: email?.from }, a.dueInDays ?? 1)
    if (a.kind === 'reply') {
      setDraft(a.draft ?? '')
      setCopied(false)
    }
  }
  const toggle = (key: 'vip' | 'muted', address: string) =>
    s.setRules((r) => {
      const has = r[key].includes(address)
      const otherKey = key === 'vip' ? 'muted' : 'vip'
      return {
        ...r,
        [key]: has ? r[key].filter((a) => a !== address) : [...r[key], address],
        [otherKey]: r[otherKey].filter((a) => a !== address),
      }
    })

  return (
    <div className="view">
      <header className="page-head">
        <div>
          <h1>{t('inbox.title')}</h1>
          <p className="lede">{t('inbox.lede', { important: s.important.length, count: s.emails.length })}</p>
        </div>
        <button className={`btn ${showRules ? 'active' : ''}`} onClick={() => setShowRules((v) => !v)}>
          <SlidersHorizontal size={15} /> {t('inbox.rulesButton')}
        </button>
      </header>

      {showRules && (
        <Card title={t('inbox.rulesTitle')} className="rules">
          <div className="chips">
            {CATEGORIES.map((c) => (
              <button
                key={c}
                className={`chip ${s.rules.categories[c] ? 'on' : ''}`}
                aria-pressed={s.rules.categories[c]}
                onClick={() => s.setRules((r) => ({ ...r, categories: { ...r.categories, [c]: !r.categories[c] } }))}
              >
                {s.rules.categories[c] && <Check size={13} />} {t(`emailCategory.${c}`)}
              </button>
            ))}
          </div>
          <p className="footnote">
            {t('inbox.rulesHint')}
            {s.rules.vip.length > 0 && ` ${t('inbox.vipCount', { count: s.rules.vip.length })}`}
            {s.rules.muted.length > 0 && ` ${t('inbox.mutedCount', { count: s.rules.muted.length })}`}
          </p>
        </Card>
      )}

      <div className="grid inbox">
        <Card className="flush">
          <div className="tabs">
            <button className={tab === 'important' ? 'on' : ''} onClick={() => setTab('important')}>
              {t('inbox.important')} <span>{s.important.length}</span>
            </button>
            <button className={tab === 'other' ? 'on' : ''} onClick={() => setTab('other')}>
              {t('inbox.filteredOut')} <span>{other.length}</span>
            </button>
          </div>
          {list.length === 0 && <Empty>{t('inbox.nothingHere')}</Empty>}
          {list.map((e) => (
            <button
              key={e.id}
              className={`mail-row ${selected === e.id ? 'selected' : ''} ${s.handled.includes(e.id) ? 'handled' : ''}`}
              onClick={() => {
                select(e.id)
                setDraft(null)
              }}
            >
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
          ))}
        </Card>

        <Card className="reader">
          {!email ? (
            <Empty>{t('inbox.selectEmail')}</Empty>
          ) : (
            <>
              <div className="reader-head">
                <Avatar name={email.from} />
                <div className="grow">
                  <h2>{email.subject}</h2>
                  <p className="muted">
                    {email.from} · {email.address} · {f.hoursAgo(email.hoursAgo)}
                  </p>
                </div>
                <span className="tag">{t(`emailCategory.${email.category}`)}</span>
              </div>

              <div className="recap">
                <div className="recap-label"><Sparkles size={13} /> {t('inbox.recap')}</div>
                <p>{email.summary}</p>
                <div className="row-actions">
                  {email.actions.map((a) => {
                    const added = a.kind === 'reminder' && s.reminders.some((r) => r.title === a.title)
                    return added ? (
                      <span className="done-note" key={a.kind}><Check size={14} /> {t('inbox.reminderAdded')}</span>
                    ) : (
                      <button className="btn small primary" key={a.kind} onClick={() => run(a)}>
                        {a.kind === 'reminder' ? <BellPlus size={14} /> : <PenLine size={14} />}{' '}
                        {t(a.kind === 'reminder' ? 'inbox.remind' : 'inbox.draftReply')}
                      </button>
                    )
                  })}
                  <button className="btn small" onClick={() => s.markHandled(email.id)}>
                    <Check size={14} /> {t(s.handled.includes(email.id) ? 'inbox.markOpen' : 'inbox.markHandled')}
                  </button>
                </div>
              </div>

              {draft !== null && (
                <div className="draft">
                  <div className="recap-label"><PenLine size={13} /> {t('inbox.suggestedReply')}</div>
                  <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={6} />
                  <button
                    className="btn small"
                    onClick={() => {
                      navigator.clipboard?.writeText(draft).then(() => setCopied(true))
                    }}
                  >
                    {copied ? <Check size={14} /> : <Copy size={14} />} {t(copied ? 'inbox.copied' : 'inbox.copy')}
                  </button>
                </div>
              )}

              <pre className="mail-body">{email.body}</pre>

              <div className="row-actions sender-rules">
                <button className={`btn small ghost ${vip ? 'active' : ''}`} onClick={() => toggle('vip', email.address)}>
                  <Star size={14} /> {t(vip ? 'inbox.alwaysShown' : 'inbox.alwaysShow')}
                </button>
                <button className={`btn small ghost ${muted ? 'active' : ''}`} onClick={() => toggle('muted', email.address)}>
                  <VolumeX size={14} /> {t(muted ? 'inbox.alwaysHidden' : 'inbox.neverShow')}
                </button>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  )
}
