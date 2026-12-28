import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MailProvider } from '@aide/shared'
import { checkForm, checkPassword, problemField, problemText, withSecurity, type FieldProblems, type MailboxForm, type MailProblem } from '../../lib/mailboxModel'
import { Button } from '../ui/Button'
import { Select } from '../ui/Select'
import { AppPasswordHelp, MailField, WaitingLine } from './fields'

interface Props {
  provider: MailProvider
  form: MailboxForm
  onChange: (form: MailboxForm) => void
  /** Only the password: the mailbox is already added. */
  passwordOnly?: boolean
  /** The server being signed in to. */
  host: string
  busy: boolean
  problem: MailProblem | null
  submitLabel: string
  backLabel: string
  onSubmit: () => void
  onBack: () => void
  onStop: () => void
}

/**
 * The address, the password and, for another provider, the server. "Test and add" connects before
 * anything is saved; meanwhile the fields rest and the wait can be cancelled.
 */
export function PasswordForm({ provider, form, onChange, passwordOnly = false, host, busy, problem, submitLabel, backLabel, onSubmit, onBack, onStop }: Props) {
  const { t } = useTranslation()
  const [checked, setChecked] = useState<FieldProblems>({})
  const formRef = useRef<HTMLFormElement>(null)
  const manual = provider === 'other' && !passwordOnly
  const field = problem === null ? null : problemField(problem)

  const set = (patch: Partial<MailboxForm>) => {
    onChange({ ...form, ...patch })
    // A field being corrected is no longer called wrong; the others keep their sentence.
    setChecked((before) => Object.fromEntries(Object.entries(before).filter(([name]) => !(name in patch))))
  }
  const say = (name: keyof FieldProblems): string | undefined => {
    const own = checked[name]
    if (own) return t(`mailboxes.field.${own}`)
    return problem !== null && !busy && field === name ? problemText(t, problem, provider) : undefined
  }
  // Said under the form when it is about no field, or about one this form does not show.
  const shown = field === 'password' || (field === 'address' && !passwordOnly) || (field === 'host' && manual)
  const general = problem !== null && !busy && !shown ? problemText(t, problem, provider) : null

  // The fields and the button were off during the test: focus comes back to what needs the user.
  const wasBusy = useRef(false)
  useEffect(() => {
    if (wasBusy.current && !busy) formRef.current?.querySelector<HTMLElement>('input[aria-invalid="true"], button[type="submit"]')?.focus()
    wasBusy.current = busy
  }, [busy])

  const submit = () => {
    if (busy) return
    const problems = passwordOnly ? checkPassword(form.password) : checkForm(provider, form)
    setChecked(problems)
    if (Object.keys(problems).length === 0) return onSubmit()
    requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('input[aria-invalid="true"]')?.focus())
  }

  return (
    <form
      ref={formRef}
      className="mail-form"
      noValidate
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      {!passwordOnly && (
        <MailField
          label={t('mailboxes.add.address')}
          type="email"
          autoComplete="off"
          autoFocus
          value={form.address}
          onChange={(address) => set({ address })}
          isDisabled={busy}
          problem={say('address')}
        />
      )}
      {manual && (
        <>
          <div className="mail-server">
            <MailField label={t('mailboxes.add.host')} autoComplete="off" value={form.host} onChange={(v) => set({ host: v })} isDisabled={busy} problem={say('host')} />
            <MailField label={t('mailboxes.add.port')} autoComplete="off" inputMode="numeric" value={form.port} onChange={(port) => set({ port })} isDisabled={busy} problem={say('port')} />
          </div>
          <Select
            className="field-select"
            label={t('mailboxes.add.security')}
            value={form.security}
            options={[
              { id: 'tls', label: t('mailboxes.add.tls') },
              { id: 'starttls', label: t('mailboxes.add.starttls') },
            ]}
            isDisabled={busy}
            onChange={(id) => onChange(withSecurity(form, id === 'starttls' ? 'starttls' : 'tls'))}
          />
        </>
      )}
      <MailField
        label={t(provider === 'other' ? 'mailboxes.add.password' : 'mailboxes.add.appPassword')}
        type="password"
        autoComplete="off"
        autoFocus={passwordOnly}
        value={form.password}
        onChange={(password) => set({ password })}
        isDisabled={busy}
        problem={say('password')}
      />
      {general && (
        <p className="field-error" role="alert">
          {general}
        </p>
      )}
      {busy ? (
        <WaitingLine note={t('mailboxes.add.testingNote')}>{t('mailboxes.add.testing', { host })}</WaitingLine>
      ) : provider === 'other' ? (
        <p className="caption">{t('mailboxes.add.encryptionNote')}</p>
      ) : (
        provider !== 'outlook' && <AppPasswordHelp provider={provider} />
      )}
      <div className="ui-dialog-actions">
        {busy ? (
          <Button key="stop" variant="ghost" onPress={onStop} autoFocus>
            {t('mailboxes.add.stop')}
          </Button>
        ) : (
          <Button key="back" variant="ghost" onPress={onBack}>
            {backLabel}
          </Button>
        )}
        <Button variant="primary" type="submit" isDisabled={busy}>
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}
