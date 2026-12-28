import { useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { BackfillDaysSchema, type MailSettings } from '@aide/shared'
import { useMailSettings, usePatchMailSettings } from '../../lib/mailQueries'
import { parseApplicationId } from '../../lib/mailboxModel'
import { Button } from '../ui/Button'
import { Select } from '../ui/Select'
import { Skeleton, SkeletonGroup } from '../ui/Skeleton'
import { showToast } from '../ui/toastStore'
import { MailField } from './fields'

const PERIODS = BackfillDaysSchema.options.map((o) => o.value)

/** "What Aide keeps" and "Outlook sign-in, advanced" (design: stage-3/Mailboxes.dc.html). */
export function MailSettingsCards({ applicationIdRef }: { applicationIdRef: RefObject<HTMLInputElement | null> }) {
  const { t } = useTranslation()
  const { data, isError } = useMailSettings()
  const waiting = isError ? (
    <p className="muted-line">{t('money.unavailable')}</p>
  ) : (
    <SkeletonGroup label={t('ui.loading')}>
      <Skeleton width="60%" />
      <Skeleton width="80%" />
    </SkeletonGroup>
  )
  return (
    <div className="grid two even">
      <section className="card settings-card mail-card" aria-labelledby="settings-mail-keep">
        <h2 id="settings-mail-keep" className="title-heading">{t('mailboxes.keep.title')}</h2>
        {data ? <Period settings={data} /> : waiting}
        <p className="settings-detail">{t('mailboxes.keep.body')}</p>
      </section>
      <section className="card settings-card mail-card" aria-labelledby="settings-mail-outlook">
        <h2 id="settings-mail-outlook" className="title-heading">{t('mailboxes.advanced.title')}</h2>
        {data ? <ApplicationId key={data.microsoftClientId ?? ''} settings={data} inputRef={applicationIdRef} /> : waiting}
        <p className="settings-detail">{t('mailboxes.advanced.body')}</p>
      </section>
    </div>
  )
}

function Period({ settings }: { settings: MailSettings }) {
  const { t } = useTranslation()
  const patch = usePatchMailSettings()
  const value = (patch.isPending ? patch.variables.backfillDays : undefined) ?? settings.backfillDays
  return (
    <div className="mail-period">
      <Select
        className="field-select"
        label={t('mailboxes.keep.label')}
        value={String(value)}
        options={PERIODS.map((days) => ({ id: String(days), label: t('mailboxes.keep.days', { days }) }))}
        onChange={(id) => patch.mutate({ backfillDays: BackfillDaysSchema.parse(Number(id)) })}
      />
      <p className="caption">{t('mailboxes.keep.applies')}</p>
      {patch.isError && (
        <p className="field-error" role="alert">
          {t('mailboxes.keep.failed')}
        </p>
      )}
    </div>
  )
}

/** Saved with a button, not on leaving the field: a change signs the Outlook mailboxes out. */
function ApplicationId({ settings, inputRef }: { settings: MailSettings; inputRef: RefObject<HTMLInputElement | null> }) {
  const { t } = useTranslation()
  const patch = usePatchMailSettings()
  const saved = settings.microsoftClientId ?? ''
  const [text, setText] = useState(saved)
  const [invalid, setInvalid] = useState(false)
  const changed = text.trim().toLowerCase() !== saved

  const save = () => {
    const id = parseApplicationId(text)
    setInvalid(id === undefined)
    if (id === undefined || !changed) return
    patch.mutate({ microsoftClientId: id }, { onSuccess: () => showToast({ message: t(id === null ? 'mailboxes.advanced.savedEmpty' : 'mailboxes.advanced.saved') }) })
  }
  return (
    <form
      className="mail-form"
      noValidate
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      <MailField
        label={t('mailboxes.advanced.label')}
        placeholder={t('mailboxes.advanced.placeholder')}
        autoComplete="off"
        inputRef={inputRef}
        value={text}
        onChange={(v) => {
          setText(v)
          setInvalid(false)
          patch.reset()
        }}
        problem={invalid ? t('mailboxes.advanced.invalid') : patch.isError ? t('mailboxes.keep.failed') : undefined}
      />
      {changed && (
        <div className="folder-actions">
          <Button variant="primary" type="submit" isDisabled={patch.isPending}>
            {t(text.trim() === '' ? 'mailboxes.advanced.saveEmpty' : 'mailboxes.advanced.save')}
          </Button>
          <Button
            variant="ghost"
            onPress={() => {
              setText(saved)
              setInvalid(false)
              patch.reset()
            }}
          >
            {t('mailboxes.advanced.cancel')}
          </Button>
        </div>
      )}
    </form>
  )
}
