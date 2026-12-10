import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Sparkles, X } from 'lucide-react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useStore } from '../lib/store'
import { useFormat, type Format } from '../lib/format'
import { alertText } from '../i18n/alerts'

interface Msg {
  role: 'user' | 'assistant'
  content: string
}

// Until the model layer exists (stage 4) every question gets the same local
// summary. A model-backed reply replaces `reply` and appends to the last
// assistant message as it streams.
export function Assistant({ open, onClose }: { open: boolean; onClose: () => void }) {
  const store = useStore()
  const { t } = useTranslation()
  const format = useFormat()
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [input, setInput] = useState('')
  const scroller = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (open) field.current?.focus()
  }, [open])
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight })
  }, [msgs])

  const reply = () => localSummary(store, t, format)

  function ask(text: string) {
    const q = text.trim()
    if (!q) return
    setInput('')
    setMsgs((all) => [...all, { role: 'user', content: q }, { role: 'assistant', content: reply() }])
  }

  return (
    <>
      <div className={`scrim ${open ? 'show' : ''}`} onClick={onClose} />
      <aside className={`assistant ${open ? 'open' : ''}`} aria-hidden={!open} aria-label={t('assistant.label')}>
        <header>
          <div className="assistant-title">
            <span className="orb"><Sparkles size={14} /></span>
            <div>
              <strong>{t('assistant.title')}</strong>
              <small>{t('assistant.mode')}</small>
            </div>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label={t('assistant.close')}><X size={18} /></button>
        </header>

        <div className="assistant-body" ref={scroller}>
          {msgs.length === 0 && (
            <div className="assistant-empty">
              <p>{t('assistant.empty')}</p>
              <div className="suggestions">
                <button onClick={() => ask(t('assistant.suggestion'))}>{t('assistant.suggestion')}</button>
              </div>
            </div>
          )}
          {msgs.map((m, i) => (
            <div key={i} className={`bubble from-${m.role}`}>{m.content}</div>
          ))}
        </div>

        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault()
            ask(input)
          }}
        >
          <textarea
            ref={field}
            rows={1}
            value={input}
            placeholder={t('assistant.placeholder')}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                ask(input)
              }
            }}
          />
          <button className="send" disabled={!input.trim()} aria-label={t('assistant.send')}><ArrowUp size={16} /></button>
        </form>
      </aside>
    </>
  )
}

/** A plain briefing built from the dashboard data. */
function localSummary(s: ReturnType<typeof useStore>, t: TFunction, format: Format): string {
  const lines: string[] = []
  if (s.alerts.length) {
    lines.push(t('assistant.summary.intro'))
    for (const a of s.alerts.slice(0, 4)) {
      const { title, detail } = alertText(a, t, format)
      lines.push(`• ${title}. ${detail}`)
    }
  } else lines.push(t('assistant.summary.calm'))
  const open = s.important.filter((e) => !s.handled.includes(e.id))
  if (open.length) {
    lines.push('', t('assistant.summary.emails', { count: open.length, subject: open[0].subject, from: open[0].from }))
  }
  lines.push('', t('assistant.summary.footer'))
  return lines.join('\n')
}
