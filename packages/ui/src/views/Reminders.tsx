import { useState } from 'react'
import { Check, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useStore } from '../lib/store'
import { useFormat } from '../lib/format'
import { Card, Empty } from '../components/bits'
import { inDays, todayIso } from '../lib/dates'

export function Reminders() {
  const s = useStore()
  const { t } = useTranslation()
  const f = useFormat()
  const [title, setTitle] = useState('')
  const [due, setDue] = useState(inDays(1))
  const open = s.reminders.filter((r) => !r.done).sort((a, b) => (a.due < b.due ? -1 : 1))
  const done = s.reminders.filter((r) => r.done)

  return (
    <div className="view narrow">
      <header className="page-head">
        <div>
          <h1>{t('reminders.title')}</h1>
          <p className="lede">{t('reminders.lede')}</p>
        </div>
      </header>

      <Card>
        <form
          className="add"
          onSubmit={(e) => {
            e.preventDefault()
            if (!title.trim()) return
            s.addReminderOn({ title: title.trim() }, due)
            setTitle('')
          }}
        >
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('reminders.placeholder')} aria-label={t('reminders.titleLabel')} />
          <input type="date" value={due} min={todayIso()} onChange={(e) => setDue(e.target.value)} aria-label={t('reminders.dueLabel')} />
          <button className="btn primary" disabled={!title.trim()}><Plus size={15} /> {t('reminders.add')}</button>
        </form>
      </Card>

      <Card title={t('reminders.open', { count: open.length })}>
        {open.length === 0 && <Empty>{t('reminders.nothingLeft')}</Empty>}
        <ul className="list roomy">
          {open.map((r) => (
            <li key={r.id}>
              <button className="check" onClick={() => s.toggleReminder(r.id)} aria-label={t('reminders.complete', { title: r.title })}><Check size={12} /></button>
              <span className="grow">
                {r.title}
                {r.alertId ? (
                  <small className="source">{t('reminders.fromAlert')}</small>
                ) : (
                  r.source && <small className="source">{t('reminders.from', { source: r.source })}</small>
                )}
              </span>
              <span className={`when ${r.due < todayIso() ? 'late' : ''}`}>{f.relative(r.due)}</span>
              <button className="icon-btn" onClick={() => s.removeReminder(r.id)} aria-label={t('reminders.delete', { title: r.title })}><Trash2 size={15} /></button>
            </li>
          ))}
        </ul>
      </Card>

      {done.length > 0 && (
        <Card title={t('reminders.done', { count: done.length })}>
          <ul className="list roomy">
            {done.map((r) => (
              <li key={r.id} className="is-done">
                <button className="check on" onClick={() => s.toggleReminder(r.id)} aria-label={t('reminders.reopen', { title: r.title })}><Check size={12} /></button>
                <span className="grow">{r.title}</span>
                <button className="icon-btn" onClick={() => s.removeReminder(r.id)} aria-label={t('reminders.delete', { title: r.title })}><Trash2 size={15} /></button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}
