import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Sparkles, X } from 'lucide-react'
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components'
import { Button } from './ui/Button'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useStore } from '../lib/store'
import { useFormat, type Format } from '../lib/format'
import { alertText } from '../i18n/alerts'
import { useMailSummary } from '../lib/mailData'
import { senderName, subjectOf } from '../lib/mailModel'
import type { MailOverview } from '@aide/shared'

interface Msg {
  role: 'user' | 'assistant'
  content: string
}

// Until the model layer exists (stage 4) every question gets the same local
// summary. A model-backed reply replaces `reply` and appends to the last
// assistant message as it streams.
export function Assistant({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const store = useStore()
  const mail = useMailSummary()
  const { t } = useTranslation()
  const format = useFormat()
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [input, setInput] = useState('')
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight })
  }, [msgs])

  const reply = () => localSummary(store, mail, t, format)

  function ask(text: string) {
    const q = text.trim()
    if (!q) return
    setInput('')
    setMsgs((all) => [...all, { role: 'user', content: q }, { role: 'assistant', content: reply() }])
  }

  return (
    <ModalOverlay isOpen={open} onOpenChange={onOpenChange} isDismissable className="assistant-overlay">
      <Modal className="assistant">
        <Dialog aria-label={t('assistant.label')} className="assistant-dialog">
          <header>
            <div className="assistant-title">
              <span className="orb"><Sparkles size={14} aria-hidden /></span>
              <div>
                <Heading slot="title">{t('assistant.title')}</Heading>
                <small>{t('assistant.mode')}</small>
              </div>
            </div>
            <Button variant="ghost" icon onPress={() => onOpenChange(false)} aria-label={t('assistant.close')}>
              <X size={18} aria-hidden />
            </Button>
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
              // The dialog moves focus here when it opens: the question is the first thing to type.
              autoFocus
              rows={1}
              value={input}
              placeholder={t('assistant.placeholder')}
              aria-label={t('assistant.placeholder')}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  ask(input)
                }
              }}
            />
            <button className="send" disabled={!input.trim()} aria-label={t('assistant.send')}><ArrowUp size={16} aria-hidden /></button>
          </form>
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}

/** A plain briefing built from the dashboard data. */
function localSummary(s: ReturnType<typeof useStore>, mail: MailOverview | undefined, t: TFunction, format: Format): string {
  const lines: string[] = []
  if (s.alerts.length) {
    lines.push(t('assistant.summary.intro'))
    for (const a of s.alerts.slice(0, 4)) {
      const { title, detail } = alertText(a, t, format)
      lines.push(`• ${title}. ${detail}`)
    }
  } else lines.push(t('assistant.summary.calm'))
  const newest = mail?.latestImportant[0]
  if (mail && newest) {
    lines.push('', t('assistant.summary.emails', { count: mail.toRead.important, subject: subjectOf(t, newest.subject), from: senderName(t, newest.from) }))
  }
  lines.push('', t('assistant.summary.footer'))
  return lines.join('\n')
}
