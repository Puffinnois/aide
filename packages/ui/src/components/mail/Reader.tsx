import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { BellPlus, Check, ExternalLink } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { MAIL_LIMITS, type Attachment, type EmailDetail, type MailLink } from '@aide/shared'
import { useNow } from '../../lib/clock'
import { useMailActions, useMailboxList } from '../../lib/mailData'
import { useMailMode } from '../../lib/mailMode'
import {
  fileText,
  fullTime,
  isWebLink,
  mailboxText,
  paragraphs,
  pillTone,
  reasonBanner,
  senderName,
  senderRules,
  sizeText,
  subjectOf,
  triagePill,
  type RuleChoice,
} from '../../lib/mailModel'
import type { Go } from '../../lib/navigation'
import { sampleReminder } from '../../lib/sampleMail'
import { useStore } from '../../lib/store'
import { NARROW, useMediaQuery } from '../../lib/useMediaQuery'
import { Avatar } from '../bits'
import { Button } from '../ui/Button'
import { Menu, MenuItem } from '../ui/Menu'
import { StatementCard } from './StatementCard'

/** Links shown before "Show N more": a newsletter has dozens. */
const LINKS = 6

export interface ReaderProps {
  detail: EmailDetail
  go: Go
  onHandled: (handled: boolean) => void
  onSettings: () => void
  /** The email whose subject takes the focus once shown: it was opened from the keyboard, or fills the screen. */
  focusRef: RefObject<string | null>
}

/**
 * One email (design: stage-3/Main.dc.html): who sent it and why it is where it is, what to do with
 * it, its text, and its links and attachments. The text is written as text: React escapes it, and
 * nothing of a message is ever given to the page as markup.
 */
export function Reader({ detail, go, onHandled, onSettings, focusRef }: ReaderProps) {
  const { t, i18n } = useTranslation()
  const now = useNow()
  const { mode } = useMailMode()
  const mailboxes = useMailboxList()
  const heading = useRef<HTMLHeadingElement>(null)
  const id = useId()
  const { email, imports } = detail
  const { triage } = email
  const from = senderName(t, email.from)
  const mailbox = mode === 'sample' ? t('inbox.reader.toAddress', { address: t('inbox.sample.mailbox') }) : mailboxText(t, email.mailboxId, mailboxes)

  useEffect(() => {
    if (focusRef.current !== email.id) return
    focusRef.current = null
    heading.current?.focus()
  }, [email.id, focusRef])

  const statements = email.attachments.filter((a) => a.statement !== null)
  return (
    <article className="card reader" aria-labelledby={`${id}-subject`}>
      <header className="reader-head">
        <Avatar name={from} />
        <div className="grow">
          <h2 id={`${id}-subject`} ref={heading} tabIndex={-1} dir="auto">
            {subjectOf(t, email.subject)}
          </h2>
          <p className="reader-from">{email.from.name && email.from.address ? `${from} · ${email.from.address}` : from}</p>
          <p className="caption">
            <time dateTime={email.receivedAt}>{fullTime(t, email.receivedAt, now, i18n.language)}</time>
            {mailbox && ` · ${mailbox}`}
          </p>
        </div>
        <span className={`pill ${pillTone(triage)}`}>{triagePill(t, triage)}</span>
      </header>

      {email.status === 'gone' && <p className="reader-note">{t('inbox.reader.gone')}</p>}
      <Reason detail={detail} />
      {statements.map((a) => (
        <StatementCard key={a.index} detail={detail} attachment={a} imported={imports.find((i) => i.index === a.index)} go={go} />
      ))}
      <Actions detail={detail} onHandled={onHandled} onSettings={onSettings} />

      <MailText text={email.text} />
      {email.textTruncated && <p className="reader-note">{t('inbox.reader.truncated', { size: sizeText(t, MAIL_LIMITS.textBytes, i18n.language) })}</p>}

      <Links links={email.links} />
      <Attachments attachments={email.attachments.filter((a) => a.statement === null)} />
      <p className="caption reader-closing">{t('inbox.reader.closing')}</p>
    </article>
  )
}

/** The message's own words, and nothing but text: paragraphs, and line breaks kept by the style sheet. */
export function MailText({ text }: { text: string }) {
  const { t } = useTranslation()
  const parts = paragraphs(text)
  if (parts.length === 0) return <p className="muted-line">{t('inbox.reader.noText')}</p>
  return (
    <div className="mail-text" dir="auto">
      {parts.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
    </div>
  )
}

/** Why it was filtered out, or shown all the same, with the way back. */
function Reason({ detail: { email } }: { detail: EmailDetail }) {
  const { t } = useTranslation()
  const actions = useMailActions()
  const banner = reasonBanner(t, email.triage)
  if (banner === null) return null
  const { reason } = email.triage
  const corrected = reason === 'shown-by-user' || reason === 'hidden-by-user'
  const { address } = email.from
  return (
    <div className="mail-reason">
      <p>
        <strong>{banner.title}</strong> {banner.detail}
      </p>
      <div className="row-actions">
        {corrected ? (
          <Button size="small" onPress={() => actions.correct(email, 'reset', reason === 'shown-by-user' ? 'show' : 'hide')}>
            {t('inbox.reader.putBack')}
          </Button>
        ) : (
          <Button size="small" onPress={() => actions.correct(email, 'show')}>
            {t('inbox.reader.showAnyway')}
          </Button>
        )}
        {email.triage.group === 'filtered' && address !== null && (
          <Button
            size="small"
            variant="ghost"
            onPress={() =>
              actions.setRule({ sender: address, label: senderName(t, email.from), choice: 'always-show', on: true, known: null, emailId: email.id })
            }
          >
            {t('inbox.reader.alwaysShow')}
          </Button>
        )}
      </div>
    </div>
  )
}

/** Handled, the sender's rules, "not important". At phone width the rules are behind one button. */
function Actions({ detail: { email, contacts }, onHandled, onSettings }: { detail: EmailDetail; onHandled: (handled: boolean) => void; onSettings: () => void }) {
  const { t } = useTranslation()
  const { mode, sample } = useMailMode()
  const actions = useMailActions()
  const narrow = useMediaQuery(NARROW)
  const { addReminder, reminders } = useStore()
  const { address } = email.from
  const { own, domain } = senderRules(contacts, address)
  const { group } = email.triage
  const reminder = mode === 'sample' ? sampleReminder(sample, email.id) : undefined
  const on: Record<RuleChoice, boolean> = { 'always-show': own?.override === 'always-show', 'never-show': own?.override === 'never-show', bank: own?.role === 'bank' }
  const LABEL = { 'always-show': t('inbox.reader.alwaysShow'), 'never-show': t('inbox.reader.neverShow'), bank: t('inbox.reader.bank') }

  const toggle = (choice: RuleChoice) => {
    if (address === null) return
    actions.setRule({ sender: address, label: senderName(t, email.from), choice, on: !on[choice], known: own, emailId: email.id })
  }
  // The banner of a filtered email has "Always show" already.
  const offered = (Object.keys(LABEL) as RuleChoice[]).filter((choice) => choice !== 'always-show' || group !== 'filtered' || on[choice])
  const rules = offered.map((choice) => ({ choice, label: LABEL[choice], isOn: on[choice] }))
  const canHide = group !== 'filtered' && email.triage.reason !== 'shown-by-user'

  return (
    <div className="reader-actions" role="group" aria-label={t('inbox.reader.actions')}>
      {email.status !== 'gone' && (
        <Button size="small" variant={email.status === 'handled' || group === 'filtered' ? 'secondary' : 'primary'} onPress={() => onHandled(email.status !== 'handled')}>
          {t(email.status === 'handled' ? 'inbox.reader.markOpen' : 'inbox.reader.markHandled')}
        </Button>
      )}
      {reminder &&
        (reminders.some((r) => r.title === reminder.title) ? (
          <span className="done-note">
            <Check size={14} aria-hidden /> {t('inbox.reader.reminderAdded')}
          </span>
        ) : (
          <Button size="small" onPress={() => addReminder({ title: reminder.title, source: senderName(t, email.from) }, reminder.dueInDays)}>
            <BellPlus size={14} aria-hidden /> {t('inbox.reader.remind')}
          </Button>
        ))}
      {narrow ? (
        <Menu
          label={t('inbox.reader.senderMenu')}
          trigger={<Button size="small">{t('inbox.reader.sender')}</Button>}
          onAction={(key) => (key === 'not-important' ? actions.correct(email, 'hide') : toggle(key as RuleChoice))}
        >
          {address !== null &&
            rules.map((r) => (
              <MenuItem key={r.choice} id={r.choice} textValue={r.label}>
                <span className="grow">{r.isOn ? t('inbox.reader.ruleOn', { rule: r.label }) : r.label}</span>
                {r.isOn && <Check size={14} aria-hidden />}
              </MenuItem>
            ))}
          {canHide && <MenuItem id="not-important">{t('inbox.reader.notImportant')}</MenuItem>}
        </Menu>
      ) : (
        <>
          {address !== null &&
            rules.map((r) => (
              <Button key={r.choice} size="small" variant={r.isOn ? 'secondary' : 'ghost'} className="rule-toggle" aria-pressed={r.isOn} onPress={() => toggle(r.choice)}>
                {r.isOn && <Check size={14} aria-hidden />} {r.label}
              </Button>
            ))}
          {canHide && (
            <Button size="small" variant="ghost" onPress={() => actions.correct(email, 'hide')}>
              {t('inbox.reader.notImportant')}
            </Button>
          )}
        </>
      )}
      {domain && (
        <p className="caption reader-domain">
          {t(`inbox.reader.domainRule.${domain.rule}`, { domain: domain.value })}{' '}
          <Button variant="ghost" size="small" className="inline-action" onPress={onSettings}>
            {t('inbox.reader.changeRule')}
          </Button>
        </p>
      )}
    </div>
  )
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section className="mail-panel" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {children}
    </section>
  )
}

/** Each link by its text and the site it really opens, which happens in the system's browser and only on a click. */
export function Links({ links }: { links: readonly MailLink[] }) {
  const { t } = useTranslation()
  const [all, setAll] = useState(false)
  const web = links.filter((l) => isWebLink(l.url))
  if (web.length === 0) return null
  const shown = all ? web : web.slice(0, LINKS)
  return (
    <Panel title={t('inbox.reader.links', { count: web.length })}>
      <ul className="mail-links">
        {shown.map((l, i) => (
          <li key={i} className={l.mismatch ? 'mismatch' : undefined}>
            <a className="text-link" href={l.url} target="_blank" rel="noreferrer noopener">
              {l.label ?? l.host} <ExternalLink size={13} aria-hidden />
            </a>
            <span className="mail-panel-detail">{t('inbox.reader.linkOpens', { host: l.host })}</span>
            {l.mismatch && (
              <span className="mail-link-warning">
                <span className="pill warning">{t('inbox.reader.linkCheck')}</span> {t('inbox.reader.linkMismatch')}
              </span>
            )}
          </li>
        ))}
      </ul>
      {shown.length < web.length && (
        <Button variant="ghost" size="small" onPress={() => setAll(true)}>
          {t('inbox.reader.moreLinks', { count: web.length - shown.length })}
        </Button>
      )}
    </Panel>
  )
}

/** By name, type and size: only a statement is ever downloaded. An image placed in the text is not a file sent along. */
export function Attachments({ attachments }: { attachments: readonly Attachment[] }) {
  const { t, i18n } = useTranslation()
  const files = attachments.filter((a) => a.inline !== true)
  const inline = attachments.length - files.length
  if (attachments.length === 0) return null
  if (files.length === 0) return <p className="caption">{t('inbox.reader.inline', { count: inline })}</p>
  return (
    <Panel title={t('inbox.reader.attachments', { count: files.length })}>
      <ul className="mail-files">
        {files.map((a) => (
          <li key={a.index}>
            <span className="strong">{a.name ?? t('inbox.file.unnamed')}</span>
            <span className="mail-panel-detail">{t('inbox.reader.attachment', { file: fileText(t, a, i18n.language) })}</span>
          </li>
        ))}
      </ul>
      {inline > 0 && <p className="mail-panel-detail">{t('inbox.reader.inline', { count: inline })}</p>}
    </Panel>
  )
}
