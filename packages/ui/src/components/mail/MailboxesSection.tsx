import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MailboxSummary } from '@aide/shared'
import { useNow } from '../../lib/clock'
import { useCore } from '../../lib/coreContext'
import { useMailboxes, useSyncNow } from '../../lib/mailQueries'
import { mailboxAction, mailboxDetail, progressPercent, STATE_TONE, type MailboxAction } from '../../lib/mailboxModel'
import { useOutlookSignIn } from '../../lib/mailSignIn'
import { Button } from '../ui/Button'
import { ProgressBar } from '../ui/ProgressBar'
import { Skeleton, SkeletonGroup } from '../ui/Skeleton'
import { showToast } from '../ui/toastStore'
import { AddMailboxDialog } from './AddMailboxDialog'
import { NewPasswordDialog, RemoveMailboxDialog, SignInAgainDialog } from './MailboxDialogs'
import { MailSettingsCards } from './MailSettingsCards'
import '../../styles/money.css'
import '../../styles/mail.css'

type Open = { kind: 'add' } | { kind: 'signIn' | 'password' | 'remove'; mailbox: MailboxSummary }

/**
 * The mailboxes with their live state, what Aide keeps of them, and the Outlook application id
 * (design: stage-3/Mailboxes.dc.html), with the dialogs they open.
 */
export function MailboxesSection({ startAdding, startAt, onInbox }: { startAdding: boolean; startAt: string | undefined; onInbox: () => void }) {
  const { t } = useTranslation()
  const { client } = useCore()
  const mailboxes = useMailboxes()
  const outlook = useOutlookSignIn()
  const [open, setOpen] = useState<Open | null>(startAdding && client ? { kind: 'add' } : null)
  const applicationId = useRef<HTMLInputElement>(null)
  const { reset, start } = outlook

  const close = useCallback(() => {
    reset()
    setOpen(null)
  }, [reset])
  const openSetting = useCallback(() => {
    close()
    // After the dialog gave the focus back to the button that opened it.
    setTimeout(() => {
      applicationId.current?.focus()
      applicationId.current?.scrollIntoView({ block: 'center' })
    }, 100)
  }, [close])

  const items = mailboxes.data?.items
  return (
    <>
      <section className="card settings-card" aria-labelledby="settings-mailboxes">
        <div className="mailboxes-head">
          <div className="grow">
            <h2 id="settings-mailboxes" className="title-heading">{t('mailboxes.title')}</h2>
            <p className="settings-detail">{t('mailboxes.intro')}</p>
          </div>
          {client && (
            <Button variant="primary" onPress={() => setOpen({ kind: 'add' })}>
              {t('mailboxes.action.add')}
            </Button>
          )}
        </div>
        {!client ? (
          <p className="settings-row muted-line">{t('mailboxes.noCore')}</p>
        ) : !items ? (
          <div className="settings-row">
            {mailboxes.isError ? (
              <p className="muted-line">{t('money.unavailable')}</p>
            ) : (
              <SkeletonGroup label={t('ui.loading')}>
                <Skeleton width="30%" />
                <Skeleton width="60%" />
              </SkeletonGroup>
            )}
          </div>
        ) : items.length === 0 ? (
          <p className="settings-row settings-detail mailboxes-empty">{t('mailboxes.empty')}</p>
        ) : (
          <ul className="mailbox-list" aria-label={t('mailboxes.list')}>
            {items.map((m) => (
              <MailboxRow
                key={m.id}
                mailbox={m}
                focused={m.id === startAt}
                onRemove={() => setOpen({ kind: 'remove', mailbox: m })}
                onPassword={() => setOpen({ kind: 'password', mailbox: m })}
                onSignIn={() => {
                  start({ mailboxId: m.id })
                  setOpen({ kind: 'signIn', mailbox: m })
                }}
              />
            ))}
          </ul>
        )}
      </section>
      {client && <MailSettingsCards applicationIdRef={applicationId} />}

      {open?.kind === 'add' && (
        <AddMailboxDialog
          outlook={outlook}
          onClose={close}
          onInbox={() => {
            close()
            onInbox()
          }}
          onOpenSetting={openSetting}
        />
      )}
      {open?.kind === 'signIn' && <SignInAgainDialog mailbox={open.mailbox} outlook={outlook} onClose={close} onOpenSetting={openSetting} />}
      {open?.kind === 'password' && <NewPasswordDialog mailbox={open.mailbox} onClose={close} />}
      {open?.kind === 'remove' && <RemoveMailboxDialog mailbox={open.mailbox} onClose={close} />}
    </>
  )
}

const MARK = { outlook: 'O', gmail: 'G', fastmail: 'F', icloud: 'i', other: '@' } as const

function MailboxRow({
  mailbox: m,
  focused,
  onRemove,
  onPassword,
  onSignIn,
}: {
  mailbox: MailboxSummary
  /** Settings was opened for this mailbox: what it needs takes the focus. */
  focused: boolean
  onRemove: () => void
  onPassword: () => void
  onSignIn: () => void
}) {
  const { t, i18n } = useTranslation()
  const now = useNow()
  const sync = useSyncNow()
  const action = mailboxAction(m)
  const percent = progressPercent(m.status)

  const run = (a: MailboxAction) => {
    if (a === 'password') return onPassword()
    if (a === 'signIn') return onSignIn()
    sync.mutate(m.id, { ...(a === 'sync' && { onSuccess: () => showToast({ message: t('mailboxes.syncToast', { address: m.address }) }) }) })
  }
  const label = (text: string) => ({ children: text, 'aria-label': t('mailboxes.action.labelled', { action: text, address: m.address }) })

  return (
    <li className="mailbox-row">
      <span className="mailbox-mark" aria-hidden>
        {MARK[m.provider]}
      </span>
      <div className="mailbox-text">
        <div className="mailbox-name">
          <strong>{m.address}</strong>
          <span className={`pill ${STATE_TONE[m.status.state]}`}>{t(`mailboxes.state.${m.status.state}`)}</span>
        </div>
        <p className="settings-detail">{mailboxDetail(t, m, now, i18n.language)}</p>
        {percent !== null && <ProgressBar className="mailbox-progress" label={t('mailboxes.firstSync', { address: m.address })} percent={percent} />}
      </div>
      <div className="mailbox-actions">
        {action && (
          <Button
            size="small"
            autoFocus={focused}
            isDisabled={sync.isPending}
            onPress={() => run(action)}
            {...label(t(action === 'password' && m.provider === 'other' ? 'mailboxes.action.passwordOther' : `mailboxes.action.${action}`))}
          />
        )}
        <Button size="small" variant="ghost" onPress={onRemove} {...label(t('mailboxes.action.remove'))} />
      </div>
    </li>
  )
}
