import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { MailboxSummary, MailPreset, MailProvider } from '@aide/shared'
import { useAddMailbox, useMailboxes, useMailPresets } from '../../lib/mailQueries'
import {
  EMPTY_FORM,
  formatCount,
  isAddress,
  mailboxCreate,
  mailboxDetail,
  problemField,
  problemText,
  progressPercent,
  type MailboxForm,
  type MailProblem,
} from '../../lib/mailboxModel'
import { waitingText, type OutlookSignIn } from '../../lib/mailSignIn'
import { useNow } from '../../lib/clock'
import { Button } from '../ui/Button'
import { ChoiceGroup } from '../ui/ChoiceGroup'
import { Dialog } from '../ui/Dialog'
import { ProgressBar } from '../ui/ProgressBar'
import { Skeleton, SkeletonGroup } from '../ui/Skeleton'
import { MailField, SignInWaiting } from './fields'
import { PasswordForm } from './PasswordForm'
import { useConnectionTest } from './useConnectionTest'

interface Props {
  outlook: OutlookSignIn
  onClose: () => void
  onInbox: () => void
  /** To the application id, in Settings behind this dialog. */
  onOpenSetting: () => void
}

/**
 * Adds a mailbox, one step at a time (design: stage-3/AddMailbox.dc.html). Mounted only while it is
 * open: closing it forgets what was typed, the password first, and gives up what was under way.
 */
export function AddMailboxDialog({ outlook, onClose, onInbox, onOpenSetting }: Props) {
  const { t } = useTranslation()
  const presets = useMailPresets()
  const list = useMailboxes().data
  const add = useAddMailbox()
  const test = useConnectionTest()
  const [chosen, setChosen] = useState<MailProvider | ''>('')
  const [step, setStep] = useState<'provider' | 'form'>('provider')
  const [form, setForm] = useState<MailboxForm>(EMPTY_FORM)
  const [added, setAdded] = useState<MailboxSummary | null>(null)

  const preset = presets.data?.items.find((p) => p.provider === chosen)
  const signIn = outlook.state
  const addedId = added?.id ?? (signIn.kind === 'done' ? signIn.mailboxId : null)

  const back = () => {
    test.clear()
    outlook.reset()
    setForm((f) => ({ ...f, password: '' }))
    setStep('provider')
  }
  const another = () => {
    outlook.reset()
    setAdded(null)
    setForm(EMPTY_FORM)
    setChosen('')
    setStep('provider')
  }
  const submit = (provider: MailProvider) => {
    const body = mailboxCreate(provider, form)
    if (!body) return
    test.run(
      (signal) => add(body, signal),
      (mailbox) => {
        setForm(EMPTY_FORM)
        setAdded(mailbox)
      },
    )
  }

  // One dialog throughout, whose title and content change with the step.
  let title: string = t('mailboxes.add.title')
  let description: string | undefined
  let body: ReactNode
  // A click beside the dialog must not lose what was typed; Escape and the buttons close it.
  let isDismissable = false

  if (addedId !== null) {
    const mailbox = list?.items.find((m) => m.id === addedId) ?? added
    title = mailbox ? t('mailboxes.done.title', { address: mailbox.address }) : t('ui.loading')
    isDismissable = true
    body = <AddedStep mailbox={mailbox} onAnother={another} onInbox={onInbox} />
  } else if (step === 'provider' || !preset) {
    description = t('mailboxes.add.intro')
    isDismissable = true
    body = <ProviderStep presets={presets.data?.items} failed={presets.isError} value={chosen} onChange={setChosen} onCancel={onClose} onContinue={() => setStep('form')} />
  } else if (preset.signInMode === 'password') {
    const { provider } = preset
    title = provider === 'other' ? t('mailboxes.add.serverTitle') : t('mailboxes.add.signInTo', { provider: t(`mailboxes.provider.${provider}`) })
    body = (
      <PasswordForm
        provider={provider}
        form={form}
        onChange={(next) => {
          setForm(next)
          test.clear()
        }}
        host={preset.server?.host ?? form.host.trim()}
        busy={test.busy}
        problem={test.problem}
        submitLabel={t('mailboxes.add.submit')}
        backLabel={t('mailboxes.add.back')}
        onSubmit={() => submit(provider)}
        onBack={back}
        onStop={test.cancel}
      />
    )
  } else if (signIn.kind === 'waiting') {
    title = t('mailboxes.outlook.waitingTitle')
    description = t(waitingText(signIn.opened))
    body = <SignInWaiting signIn={signIn} onOpenAgain={outlook.openAgain} onCancel={outlook.cancel} />
  } else {
    title = t('mailboxes.add.signInTo', { provider: 'Outlook' })
    description = t('mailboxes.outlook.intro')
    body = (
      <OutlookAddress
        address={form.address}
        onAddress={(address) => setForm((f) => ({ ...f, address }))}
        starting={signIn.kind === 'starting'}
        problem={signIn.kind === 'failed' ? signIn.problem : null}
        onStart={() => outlook.start({ address: form.address.trim() })}
        onForget={outlook.reset}
        onBack={back}
        onOpenSetting={onOpenSetting}
      />
    )
  }

  return (
    <Dialog isOpen isDismissable={isDismissable} onOpenChange={(open) => !open && onClose()} title={title} description={description}>
      {body}
    </Dialog>
  )
}

function ProviderStep({
  presets,
  failed,
  value,
  onChange,
  onCancel,
  onContinue,
}: {
  presets: MailPreset[] | undefined
  failed: boolean
  value: MailProvider | ''
  onChange: (provider: MailProvider) => void
  onCancel: () => void
  onContinue: () => void
}) {
  const { t } = useTranslation()
  return (
    <>
      {presets ? (
        <ChoiceGroup
          aria-label={t('mailboxes.add.providers')}
          layout="column"
          className="mail-providers"
          value={value}
          onChange={(id) => {
            const preset = presets.find((p) => p.provider === id)
            if (preset) onChange(preset.provider)
          }}
          choices={presets.map(({ provider }) => ({
            id: provider,
            label: <strong>{t(`mailboxes.provider.${provider}`)}</strong>,
            aside: <span className="muted">{t(`mailboxes.providerHint.${provider}`)}</span>,
          }))}
        />
      ) : failed ? (
        <p className="field-error" role="alert">
          {t('mailboxes.problem.service-unreachable')}
        </p>
      ) : (
        <SkeletonGroup label={t('ui.loading')}>
          <Skeleton width="70%" />
          <Skeleton width="45%" />
        </SkeletonGroup>
      )}
      <div className="ui-dialog-actions">
        <Button variant="ghost" onPress={onCancel}>
          {t('mailboxes.add.cancel')}
        </Button>
        <Button variant="primary" isDisabled={value === '' || !presets} onPress={onContinue}>
          {t('mailboxes.add.continue')}
        </Button>
      </div>
    </>
  )
}

/** Outlook needs the address typed: Aide does not ask Microsoft who signed in. */
function OutlookAddress({
  address,
  onAddress,
  starting,
  problem,
  onStart,
  onForget,
  onBack,
  onOpenSetting,
}: {
  address: string
  onAddress: (address: string) => void
  starting: boolean
  problem: MailProblem | null
  onStart: () => void
  /** The last failure no longer applies: the address is being changed. */
  onForget: () => void
  onBack: () => void
  onOpenSetting: () => void
}) {
  const { t } = useTranslation()
  const [invalid, setInvalid] = useState(false)
  const said = problem === null ? null : problemText(t, problem, 'outlook')
  const onField = problem !== null && problemField(problem) === 'address'
  return (
    <form
      className="mail-form"
      noValidate
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault()
        if (starting) return
        const ok = isAddress(address)
        setInvalid(!ok)
        if (ok) onStart()
      }}
    >
      <MailField
        label={t('mailboxes.add.address')}
        type="email"
        autoComplete="off"
        autoFocus
        value={address}
        onChange={(v) => {
          onAddress(v)
          setInvalid(false)
          if (problem !== null) onForget()
        }}
        problem={invalid ? t('mailboxes.field.address') : onField && said !== null ? said : undefined}
      />
      {said !== null && !onField && (
        <p className="field-error" role="alert">
          {said}
        </p>
      )}
      {problem === 'application-id-missing' && (
        <div>
          <Button size="small" onPress={onOpenSetting}>
            {t('mailboxes.outlook.openSetting')}
          </Button>
        </div>
      )}
      <p className="caption">{t('mailboxes.outlook.permissions')}</p>
      <div className="ui-dialog-actions">
        <Button variant="ghost" onPress={onBack}>
          {t('mailboxes.add.back')}
        </Button>
        <Button variant="primary" type="submit" isDisabled={starting}>
          {t('mailboxes.outlook.start')}
        </Button>
      </div>
    </form>
  )
}

function AddedStep({ mailbox: m, onAnother, onInbox }: { mailbox: MailboxSummary | null; onAnother: () => void; onInbox: () => void }) {
  const { t, i18n } = useTranslation()
  const now = useNow()
  const percent = m && progressPercent(m.status)

  const text = ({ status, backfillDays: days, emailCount, ...rest }: MailboxSummary): string => {
    if (status.state === 'syncing') return t((status.progress?.done ?? 0) > 0 ? 'mailboxes.done.reading' : 'mailboxes.done.starting', { days })
    if (status.state === 'up-to-date') return t('mailboxes.done.read', { days, count: emailCount, n: formatCount(emailCount, i18n.language) })
    // The connection was lost right after: the same words as in the list.
    return mailboxDetail(t, { status, backfillDays: days, emailCount, ...rest }, now, i18n.language)
  }
  return (
    <>
      {m ? (
        <p className="ui-dialog-description" role="status">
          {text(m)}
        </p>
      ) : (
        <SkeletonGroup label={t('ui.loading')}>
          <Skeleton width="70%" />
        </SkeletonGroup>
      )}
      {m && percent !== null && <ProgressBar label={t('mailboxes.firstSync', { address: m.address })} percent={percent} />}
      <div className="ui-dialog-actions">
        <Button variant="ghost" onPress={onAnother}>
          {t('mailboxes.done.another')}
        </Button>
        <Button variant="primary" onPress={onInbox} autoFocus>
          {t('mailboxes.done.inbox')}
        </Button>
      </div>
    </>
  )
}
