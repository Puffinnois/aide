// What the mailbox dialogs share: a field with its problem, the waiting line, and the help on
// app passwords, and the wait for the browser.
import type { ReactNode, RefObject } from 'react'
import { ExternalLink } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Input, Label, Link, Text, TextField, type TextFieldProps } from 'react-aria-components'
import { APP_PASSWORD_PAGES, hostOf } from '../../lib/mailboxModel'
import type { SignInWaitingState } from '../../lib/mailSignIn'
import { Button } from '../ui/Button'

interface MailFieldProps extends Omit<TextFieldProps, 'children' | 'className' | 'isInvalid'> {
  label: string
  /** What is wrong with it, as a sentence. */
  problem?: string | undefined
  placeholder?: string
  inputRef?: RefObject<HTMLInputElement | null>
  className?: string
}

export function MailField({ label, problem, placeholder, inputRef, className, ...props }: MailFieldProps) {
  return (
    <TextField
      {...props}
      // The checks and their sentences are ours, in the app's language, not the browser's.
      validationBehavior="aria"
      isInvalid={problem !== undefined}
      spellCheck="false"
      autoCorrect="off"
      className={['field', className].filter(Boolean).join(' ')}
    >
      <Label className="ui-field-label">{label}</Label>
      <Input className="ui-input" {...(placeholder !== undefined && { placeholder })} {...(inputRef && { ref: inputRef })} />
      {problem !== undefined && (
        <Text slot="errorMessage" role="alert" className="field-hint">
          {problem}
        </Text>
      )}
    </TextField>
  )
}

/** Something is under way, elsewhere: the mail server, or the browser. */
export function WaitingLine({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className="mail-waiting" role="status">
      <span className="mail-waiting-mark" aria-hidden />
      <span>
        {children}
        {note && <span className="mail-waiting-note">{note}</span>}
      </span>
    </div>
  )
}

/** The three steps to an app password, and the provider's page, which opens in the system's browser. */
export function AppPasswordHelp({ provider }: { provider: keyof typeof APP_PASSWORD_PAGES }) {
  const { t } = useTranslation()
  const page = APP_PASSWORD_PAGES[provider]
  return (
    <div className="mail-help">
      <strong>{t('mailboxes.help.title')}</strong>
      <ol>
        <li>{t(`mailboxes.help.${provider}.first`)}</li>
        <li>{t(`mailboxes.help.${provider}.second`)}</li>
        <li>{t(`mailboxes.help.${provider}.third`)}</li>
      </ol>
      <a className="text-link" href={page} target="_blank" rel="noreferrer">
        {t('mailboxes.help.open', { host: hostOf(page) })} <ExternalLink size={13} aria-hidden />
      </a>
    </div>
  )
}

/** The user is on Microsoft's page, for a new mailbox or one that must sign in again. */
export function SignInWaiting({ signIn, onOpenAgain, onCancel }: { signIn: SignInWaitingState; onOpenAgain: () => void; onCancel: () => void }) {
  const { t } = useTranslation()
  const host = hostOf(signIn.authorizeUrl)
  return (
    <>
      <WaitingLine>{t('mailboxes.outlook.waiting', { host })}</WaitingLine>
      <p className="caption mail-permissions">{t('mailboxes.outlook.permissions')}</p>
      <div className="ui-dialog-actions">
        <Button variant="ghost" onPress={onCancel}>
          {t('mailboxes.add.cancel')}
        </Button>
        {signIn.opened === null ? (
          // Without the desktop shell nothing opens by itself. The contract lets only Microsoft's page through.
          <Link className="ui-button primary" href={signIn.authorizeUrl} target="_blank" rel="noreferrer" autoFocus>
            {t('mailboxes.outlook.openPage', { host })} <ExternalLink size={14} aria-hidden />
          </Link>
        ) : (
          <Button onPress={onOpenAgain} autoFocus>
            {t('mailboxes.outlook.openAgain')}
          </Button>
        )}
      </div>
    </>
  )
}
