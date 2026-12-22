// What a mailbox already in the list can be asked: a new password, a new Microsoft sign-in, and
// its removal.
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MailboxSummary } from '@aide/shared'
import { useNewMailboxPassword, useRemoveMailbox } from '../../lib/mailQueries'
import { cleanPassword, EMPTY_FORM, formatCount, problemText } from '../../lib/mailboxModel'
import { waitingText, type OutlookSignIn } from '../../lib/mailSignIn'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { showToast } from '../ui/toastStore'
import { SignInWaiting, WaitingLine } from './fields'
import { PasswordForm } from './PasswordForm'
import { useConnectionTest } from './useConnectionTest'

/** "Enter a new app password". Mounted only while open, so the password goes with it. */
export function NewPasswordDialog({ mailbox, onClose }: { mailbox: MailboxSummary; onClose: () => void }) {
  const { t } = useTranslation()
  const save = useNewMailboxPassword()
  const test = useConnectionTest()
  const [form, setForm] = useState({ ...EMPTY_FORM, address: mailbox.address })
  const { address, provider } = mailbox
  return (
    <Dialog
      isOpen
      isDismissable={false}
      onOpenChange={(open) => !open && onClose()}
      title={t(provider === 'other' ? 'mailboxes.renew.titleOther' : 'mailboxes.renew.title')}
      description={t('mailboxes.renew.intro', { address })}
    >
      <PasswordForm
        passwordOnly
        provider={provider}
        form={form}
        onChange={(next) => {
          setForm(next)
          test.clear()
        }}
        host={mailbox.host}
        busy={test.busy}
        problem={test.problem}
        submitLabel={t('mailboxes.renew.submit')}
        backLabel={t('mailboxes.add.cancel')}
        onSubmit={() =>
          test.run(
            (signal) => save(mailbox.id, cleanPassword(provider, form.password), signal),
            () => {
              showToast({ message: t('mailboxes.renew.saved', { address }) })
              onClose()
            },
          )
        }
        onBack={onClose}
        onStop={test.cancel}
      />
    </Dialog>
  )
}

/** "Sign in again", for Outlook. The sign-in was started by the button that opened this. */
export function SignInAgainDialog({
  mailbox,
  outlook,
  onClose,
  onOpenSetting,
}: {
  mailbox: MailboxSummary
  outlook: OutlookSignIn
  onClose: () => void
  onOpenSetting: () => void
}) {
  const { t } = useTranslation()
  const { state } = outlook
  const { address, id } = mailbox
  const done = state.kind === 'done'
  useEffect(() => {
    if (!done) return
    showToast({ message: t('mailboxes.outlook.againDone', { address }) })
    onClose()
  }, [done, address, onClose, t])

  const cancel = (
    <Button variant="ghost" onPress={onClose}>
      {t('mailboxes.add.cancel')}
    </Button>
  )
  let title: string = t('mailboxes.outlook.again', { address })
  let description: string | undefined
  let body = (
    <>
      <WaitingLine>{t('mailboxes.outlook.starting')}</WaitingLine>
      <div className="ui-dialog-actions">{cancel}</div>
    </>
  )
  if (state.kind === 'waiting') {
    title = t('mailboxes.outlook.waitingTitle')
    description = t(waitingText(state.opened))
    body = <SignInWaiting signIn={state} onOpenAgain={outlook.openAgain} onCancel={onClose} />
  } else if (state.kind === 'failed') {
    const { problem } = state
    title = t('mailboxes.outlook.failedTitle')
    body = (
      <>
        <p className="ui-dialog-description" role="alert">
          {problemText(t, problem, 'outlook', true)}
        </p>
        <div className="ui-dialog-actions">
          {cancel}
          {problem === 'application-id-missing' ? (
            <Button variant="primary" onPress={onOpenSetting} autoFocus>
              {t('mailboxes.outlook.openSetting')}
            </Button>
          ) : (
            problem !== 'mailbox-gone' && (
              <Button variant="primary" onPress={() => outlook.start({ mailboxId: id })} autoFocus>
                {t('mailboxes.outlook.retry')}
              </Button>
            )
          )}
        </div>
      </>
    )
  }
  return (
    <Dialog isOpen isDismissable={false} onOpenChange={(open) => !open && onClose()} title={title} description={description}>
      {body}
    </Dialog>
  )
}

/** "Remove …?": the core deletes the mail kept from it and its secret, with no undo. */
export function RemoveMailboxDialog({ mailbox, onClose }: { mailbox: MailboxSummary; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const remove = useRemoveMailbox()
  const { address, emailCount } = mailbox
  const secret = mailbox.signInMode === 'oauth' ? 'oauth' : mailbox.provider === 'other' ? 'other' : 'password'
  return (
    <Dialog
      isOpen
      role="alertdialog"
      onOpenChange={(open) => !open && onClose()}
      title={t('mailboxes.remove.title', { address })}
      description={t(`mailboxes.remove.${secret}`, { count: emailCount, n: formatCount(emailCount, i18n.language) })}
    >
      <p className="ui-dialog-description">{t('mailboxes.remove.stays')}</p>
      {remove.isError && (
        <p className="field-error" role="alert">
          {t('mailboxes.remove.failed')}
        </p>
      )}
      <div className="ui-dialog-actions">
        <Button variant="ghost" onPress={onClose} autoFocus>
          {t('mailboxes.remove.keep')}
        </Button>
        <Button
          variant="danger"
          isDisabled={remove.isPending}
          onPress={() =>
            remove.mutate(mailbox.id, {
              onSuccess: () => {
                showToast({ message: t('mailboxes.remove.done', { address }) })
                onClose()
              },
            })
          }
        >
          {t('mailboxes.remove.confirm')}
        </Button>
      </div>
    </Dialog>
  )
}
