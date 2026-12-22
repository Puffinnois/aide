import { useState } from 'react'
import { FolderOpen } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Input, Label, Text, TextField } from 'react-aria-components'
import { currencyExponent, CurrencySchema, LocaleSchema, ThemeSchema, type ImportSettings } from '@aide/shared'
import type { TFunction } from 'i18next'
import { useSettings } from '../lib/settings'
import { useCore, type Connection } from '../lib/coreContext'
import { useImporter } from '../lib/importer'
import { useImportSettings, usePatchImportSettings } from '../lib/queries'
import { useMoneyMode } from '../lib/moneyMode'
import { useMailMode } from '../lib/mailMode'
import { minorToDecimal } from '../lib/format'
import { checkFolderInput, currencyChoices, downloadsSwitch, folderProblemFromCore, parseBuffer, type FolderProblem } from '../lib/settingsModel'
import { useMailboxes } from '../lib/mailQueries'
import { mailboxesSummary } from '../lib/mailboxModel'
import type { Go, Intent } from '../lib/navigation'
import { LOCALES, MESSAGES } from '../i18n'
import { MailboxesSection } from '../components/mail/MailboxesSection'
import { Button } from '../components/ui/Button'
import { Segmented } from '../components/ui/Segmented'
import { Select } from '../components/ui/Select'
import { Skeleton, SkeletonGroup } from '../components/ui/Skeleton'
import { Switch } from '../components/ui/Switch'
import { showToast } from '../components/ui/toastStore'

/**
 * Settings: the mailboxes (design: stage-3/Mailboxes.dc.html), which the header sums up once there
 * are some, then the import folders (stage-2/Extras.dc.html, "Settings · Importing"), then how
 * money is shown, then language and theme. Each change applies at once; a folder change offers
 * Undo. Reachable from the navigation at every width, so preferences work on a phone too.
 */
export function Settings({ go, intent }: { go: Go; intent: Intent | null }) {
  const { t } = useTranslation()
  const mailboxes = useMailboxes().data?.items ?? []
  return (
    <div className="view settings-view">
      <header className="page-head">
        <div>
          <h1>{t('settings.title')}</h1>
          <p className="lede">{mailboxes.length > 0 ? mailboxesSummary(t, mailboxes) : t('settings.lede')}</p>
        </div>
      </header>
      <MailboxesSection startAdding={intent?.addMailbox === true} startAt={intent?.mailboxId} onInbox={() => go('inbox')} />
      <ImportingSection editFolder={intent?.editFolder === true} />
      <MoneySection />
      <DisplaySection />
      <SampleSection />
      <SourcesSection />
    </div>
  )
}

function ImportingSection({ editFolder }: { editFolder: boolean }) {
  const { t } = useTranslation()
  const settings = useImportSettings()
  const { client } = useCore()

  return (
    <section className="card settings-card" aria-labelledby="settings-importing">
      <h2 id="settings-importing" className="title-heading">{t('settings.importing.title')}</h2>
      <p className="settings-intro">{t('settings.importing.intro')}</p>
      {!client ? (
        <p className="settings-row muted-line">{t('settings.importing.noCore')}</p>
      ) : !settings.data ? (
        settings.isError ? (
          <p className="settings-row muted-line">{t('money.unavailable')}</p>
        ) : (
          <div className="settings-row">
            <SkeletonGroup label={t('ui.loading')}>
              <Skeleton width="30%" />
              <Skeleton width="60%" />
            </SkeletonGroup>
          </div>
        )
      ) : (
        <>
          <FolderRow settings={settings.data} startEditing={editFolder} />
          <DownloadsRow settings={settings.data} />
        </>
      )}
    </section>
  )
}

function problemText(problem: FolderProblem, t: TFunction): string {
  return t(`settings.folder.problem.${problem}`)
}

function FolderRow({ settings, startEditing }: { settings: ImportSettings; startEditing: boolean }) {
  const { t } = useTranslation()
  const importer = useImporter()
  const patch = usePatchImportSettings()
  const [editing, setEditing] = useState(startEditing)
  const [text, setText] = useState(settings.folder)
  const [problem, setProblem] = useState<FolderProblem | null>(null)

  const apply = (folder: string | null, after: () => void) => {
    const before = settings.folderIsDefault ? null : settings.folder
    patch.mutateAsync({ folder }).then(
      (next) => {
        setProblem(null)
        after()
        showToast({
          message: next.folderIsDefault ? t('settings.folder.resetToast') : t('settings.folder.setToast', { folder: next.folder }),
          undo: () => void patch.mutateAsync({ folder: before }).catch(() => undefined),
        })
      },
      (err: unknown) => setProblem(folderProblemFromCore(err)),
    )
  }

  const save = () => {
    const local = checkFolderInput(text)
    if (local) return setProblem(local)
    const folder = text.trim()
    if (folder === settings.folder) {
      setEditing(false)
      return
    }
    apply(folder, () => setEditing(false))
  }

  const cancel = () => {
    setEditing(false)
    setProblem(null)
    setText(settings.folder)
  }

  return (
    <div className="settings-row">
      <div className="settings-label">
        <div className="strong">{t('settings.folder.title')}</div>
        {!editing && (
          <div className="settings-detail path">
            {settings.folder}
            {settings.folderIsDefault && <span className="muted"> · {t('settings.folder.default')}</span>}
          </div>
        )}
        {editing && (
          <form
            className="folder-form"
            onSubmit={(e) => {
              e.preventDefault()
              save()
            }}
          >
            <TextField
              className="field"
              value={text}
              onChange={(v) => {
                setText(v)
                setProblem(null)
              }}
              isInvalid={problem !== null}
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  cancel()
                }
              }}
            >
              <Label className="ui-field-label">{t('settings.folder.field')}</Label>
              <Input className="ui-input path" spellCheck={false} />
              <Text slot={problem ? 'errorMessage' : 'description'} className="field-hint">
                {problem ? problemText(problem, t) : t('settings.folder.hint')}
              </Text>
            </TextField>
            <div className="folder-actions">
              <Button variant="primary" type="submit" isDisabled={patch.isPending}>
                {t('settings.folder.save')}
              </Button>
              <Button variant="ghost" onPress={cancel}>
                {t('settings.folder.cancel')}
              </Button>
              {!settings.folderIsDefault && (
                <Button variant="ghost" onPress={() => apply(null, cancel)} isDisabled={patch.isPending}>
                  {t('settings.folder.useDefault')}
                </Button>
              )}
            </div>
          </form>
        )}
      </div>
      {!editing && (
        <div className="settings-control">
          {importer.openFolder && (
            <Button onPress={importer.openFolder}>
              <FolderOpen size={15} aria-hidden /> {t('settings.folder.open')}
            </Button>
          )}
          <Button
            onPress={() => {
              setText(settings.folder)
              setEditing(true)
            }}
          >
            {t('settings.folder.change')}
          </Button>
        </div>
      )}
    </div>
  )
}

function DownloadsRow({ settings }: { settings: ImportSettings }) {
  const { t } = useTranslation()
  const patch = usePatchImportSettings()
  const [failed, setFailed] = useState<FolderProblem | null>(null)
  const sw = downloadsSwitch(settings)

  return (
    <div className="settings-row">
      <div className="settings-label">
        <div className="strong">{t('settings.downloads.title')}</div>
        <div className="settings-detail">
          {!sw.available ? t('settings.downloads.none') : t('settings.downloads.detail')}
          {sw.other && <> {t('settings.downloads.other', { folder: sw.other })}</>}
        </div>
        {failed && (
          <p className="field-error" role="alert">
            {problemText(failed, t)}
          </p>
        )}
      </div>
      <div className="settings-control">
        <Switch
          isSelected={sw.on}
          isDisabled={!sw.available || patch.isPending}
          aria-label={t('settings.downloads.title')}
          onChange={(on) => {
            setFailed(null)
            patch
              .mutateAsync({ extraFolder: on ? settings.downloadsFolder : null })
              .catch((err: unknown) => setFailed(folderProblemFromCore(err)))
          }}
        >
          {sw.on ? t('settings.on') : t('settings.off')}
        </Switch>
      </div>
    </div>
  )
}

function currencyLabel(code: string, locale: string): string {
  try {
    const name = new Intl.DisplayNames([locale], { type: 'currency' }).of(code) ?? code
    const symbol = new Intl.NumberFormat(locale, { style: 'currency', currency: code }).formatToParts(0).find((p) => p.type === 'currency')?.value
    const capital = name.charAt(0).toLocaleUpperCase(locale) + name.slice(1)
    return symbol && symbol !== code ? `${capital} (${symbol})` : `${capital} (${code})`
  } catch {
    return code
  }
}

function MoneySection() {
  const { t } = useTranslation()
  const { settings, update } = useSettings()
  const currency = settings.displayCurrency

  return (
    <section className="card settings-card" aria-labelledby="settings-money">
      <h2 id="settings-money" className="title-heading">{t('settings.money.title')}</h2>
      <div className="settings-row first">
        <div className="settings-label">
          <div className="strong" id="settings-currency">{t('prefs.currency')}</div>
          <div className="settings-detail">{t('settings.money.currencyDetail')}</div>
        </div>
        <div className="settings-control">
          <Select
            aria-label={t('prefs.currency')}
            value={currency}
            options={currencyChoices(currency).map((c) => ({ id: c, label: currencyLabel(c, settings.locale) }))}
            onChange={(c) => update({ displayCurrency: CurrencySchema.parse(c) })}
          />
        </div>
      </div>
      <BufferRow key={`${currency}-${settings.locale}`} />
    </section>
  )
}

/** The amount as typed in a field: grouped for the language, no symbol (the currency is beside it). */
function plainAmount(minor: number, currency: string, locale: string): string {
  const places = currencyExponent(currency)
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: places }).format(minorToDecimal(minor, currency))
}

function BufferRow() {
  const { t } = useTranslation()
  const { settings, update } = useSettings()
  const currency = settings.displayCurrency
  const [text, setText] = useState(() => plainAmount(settings.safetyBufferMinor, currency, settings.locale))
  const [problem, setProblem] = useState<'invalid' | 'negative' | null>(null)

  const commit = () => {
    const parsed = parseBuffer(text, currency)
    if (!parsed.ok) return setProblem(parsed.problem)
    setProblem(null)
    if (parsed.minor !== settings.safetyBufferMinor) update({ safetyBufferMinor: parsed.minor })
  }

  return (
    <div className="settings-row">
      <div className="settings-label">
        <div className="strong">{t('settings.money.buffer')}</div>
        <div className="settings-detail">{t('settings.money.bufferDetail', { currency })}</div>
      </div>
      <div className="settings-control">
        <TextField
          className="field buffer-field"
          value={text}
          onChange={(v) => {
            setText(v)
            setProblem(null)
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
          }}
          isInvalid={problem !== null}
          inputMode="decimal"
          aria-label={t('settings.money.buffer')}
        >
          <div className="field-row">
            <Input className="ui-input num" />
            <span className="field-suffix">{currency}</span>
          </div>
          {problem && (
            <Text slot="errorMessage" className="field-hint">
              {t(problem === 'negative' ? 'settings.money.bufferNegative' : 'settings.money.bufferInvalid')}
            </Text>
          )}
        </TextField>
      </div>
    </div>
  )
}

const THEME_LABEL = { dark: 'settings.display.dark', light: 'settings.display.light', system: 'settings.display.system' } as const

function DisplaySection() {
  const { t } = useTranslation()
  const { settings, update } = useSettings()
  return (
    <section className="card settings-card" aria-labelledby="settings-display">
      <h2 id="settings-display" className="title-heading">{t('settings.display.title')}</h2>
      <div className="settings-row first">
        <div className="settings-label">
          <div className="strong">{t('prefs.language')}</div>
        </div>
        <div className="settings-control">
          <Segmented
            label={t('prefs.language')}
            value={settings.locale}
            options={LOCALES.map((l) => ({ id: l, label: MESSAGES[l].meta.nativeName }))}
            onChange={(l) => update({ locale: LocaleSchema.parse(l) })}
          />
        </div>
      </div>
      <div className="settings-row">
        <div className="settings-label">
          <div className="strong">{t('settings.display.theme')}</div>
          <div className="settings-detail">{t('settings.display.themeDetail')}</div>
        </div>
        <div className="settings-control">
          <Segmented
            label={t('settings.display.theme')}
            value={settings.theme}
            options={ThemeSchema.options.map((th) => ({ id: th, label: t(THEME_LABEL[th]) }))}
            onChange={(th) => update({ theme: ThemeSchema.parse(th) })}
          />
        </div>
      </div>
    </section>
  )
}

/** Explore or leave the sample household, while there is no account of one's own. */
function SampleSection() {
  const { t } = useTranslation()
  const { client } = useCore()
  const { mode, exploreSample, leaveSample } = useMoneyMode()
  if (!client || (mode !== 'sample' && mode !== 'empty')) return null
  return (
    <section className="card settings-card" aria-labelledby="settings-sample">
      <h2 id="settings-sample" className="title-heading">{t('settings.sample.title')}</h2>
      <div className="settings-row first">
        <div className="settings-label">
          <div className="settings-detail">{t(mode === 'sample' ? 'settings.sample.on' : 'settings.sample.off')}</div>
        </div>
        <div className="settings-control">
          {mode === 'sample' ? (
            <Button onPress={leaveSample}>{t('money.leaveSample')}</Button>
          ) : (
            <Button onPress={exploreSample}>{t('empty.sample.explore')}</Button>
          )}
        </div>
      </div>
    </section>
  )
}

/** What Aide is connected to: the core, and which parts are real data. Moved here from the sidebar. */
function SourcesSection() {
  const { t } = useTranslation()
  const { connection } = useCore()
  const { mode } = useMoneyMode()
  const { mode: mail } = useMailMode()
  const core = coreLine(connection, t)
  const agent = connection.kind === 'connected' && connection.status.agent
  const rows = [
    { label: t('sources.core'), value: core.text, hint: core.hint, state: core.live ? 'live' : 'off' },
    { label: t('sources.bank'), value: t(mode === 'live' ? 'sources.live' : mode === 'empty' ? 'sources.none' : 'sources.sample'), state: mode === 'live' ? 'live' : 'sample' },
    { label: t('sources.email'), value: t(mail === 'live' ? 'sources.mailboxes' : mail === 'sample' ? 'sources.sample' : 'sources.noMailbox'), state: mail === 'live' ? 'live' : 'sample' },
    { label: t('sources.agent'), value: t(agent ? 'sources.agentOn' : 'sources.agentOff'), state: agent ? 'live' : 'off' },
  ]
  return (
    <section className="card settings-card" aria-labelledby="settings-sources">
      <h2 id="settings-sources" className="title-heading">{t('sources.title')}</h2>
      <ul className="sources-list">
        {rows.map((r) => (
          <li key={r.label} title={r.hint}>
            <i className={`led ${r.state}`} aria-hidden />
            <span className="grow">{r.label}</span>
            <span className="muted">{r.value}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function coreLine(c: Connection, t: TFunction): { live: boolean; text: string; hint?: string } {
  switch (c.kind) {
    case 'connected':
      return { live: true, text: t('sources.coreVersion', { version: c.status.version }) }
    case 'connecting':
      return { live: false, text: t('sources.coreConnecting') }
    case 'unreachable':
      return { live: false, text: t('sources.coreUnreachable'), hint: t('sources.coreUnreachableHint') }
    case 'none':
      return { live: false, text: t('sources.coreNone'), hint: t('sources.coreNoneHint') }
  }
}
