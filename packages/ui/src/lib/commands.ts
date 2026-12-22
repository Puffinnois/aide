// The command palette's commands. Adding one is one line in COMMANDS: an id, a section, a label
// from the strings, and what it does with the CommandContext. Files waiting in the import folder
// add one command each (waitingCommands), and so do each account (accountCommands: go to it, and
// give it a balance) and each mailbox (mailboxCommands: its mail).
import type { TFunction } from 'i18next'
import type { AccountSummary, Locale, MailboxSummary, Settings, SettingsPatch } from '@aide/shared'
import { MESSAGES } from '../i18n'
import type { Importer } from './importer'
import type { Go } from './navigation'

export type CommandSection = 'actions' | 'goto' | 'preferences'

export const SECTIONS: readonly CommandSection[] = ['actions', 'goto', 'preferences']

export interface CommandContext {
  go: Go
  openAssistant: () => void
  settings: Settings
  update: (patch: SettingsPatch) => void
  t: TFunction
  /** The import flow's entry points; absent where there is none (tests of other commands). */
  importer?: Pick<Importer, 'start' | 'openWaiting' | 'waiting' | 'waitingFiles' | 'openFolder' | 'folder'>
  /** The user's accounts, names as shown (lib/accountLabel); absent on sample data. */
  accounts?: readonly AccountSummary[]
  mail?: {
    /** There is a core to add a mailbox to. */
    canAdd: boolean
    /** The Inbox lists mail, real or sample: its settings have something to act on. */
    hasMail: boolean
    /** The user's mailboxes; none on sample mail. */
    mailboxes: readonly Pick<MailboxSummary, 'id' | 'address'>[]
    /** "Sync now", for every mailbox. */
    sync: () => void
  }
}

export interface Command {
  id: string
  section: CommandSection
  label: (c: CommandContext) => string
  /** Shown on the right, in muted text: where the command leads, or the current value. */
  hint?: (c: CommandContext) => string
  /** Extra words the filter matches, beyond the label. */
  keywords?: (c: CommandContext) => string[]
  /** Hidden when false: a command that would do nothing now. */
  when?: (c: CommandContext) => boolean
  run: (c: CommandContext) => void
}

const other = (l: Locale): Locale => (l === 'en' ? 'fr' : 'en')

export const COMMANDS: Command[] = [
  {
    id: 'import',
    section: 'actions',
    label: (c) => c.t('palette.importStatement'),
    keywords: (c) => c.t('palette.importStatementKeywords').split(' '),
    when: (c) => c.importer !== undefined,
    run: (c) => c.importer?.start(),
  },
  {
    id: 'import.folder',
    section: 'actions',
    label: (c) => c.t('palette.openImportFolder'),
    hint: (c) => c.importer?.folder ?? '',
    when: (c) => (c.importer?.openFolder ?? null) !== null,
    run: (c) => c.importer?.openFolder?.(),
  },
  {
    id: 'mail.sync',
    section: 'actions',
    label: (c) => c.t('palette.syncMail'),
    keywords: (c) => c.t('palette.syncMailKeywords').split(' '),
    when: (c) => (c.mail?.mailboxes.length ?? 0) > 0,
    run: (c) => c.mail?.sync(),
  },
  {
    id: 'mail.add',
    section: 'actions',
    label: (c) => c.t('palette.addMailbox'),
    keywords: (c) => c.t('palette.addMailboxKeywords').split(' '),
    when: (c) => c.mail?.canAdd === true,
    run: (c) => c.go('settings', { addMailbox: true }),
  },
  { id: 'assistant', section: 'actions', label: (c) => c.t('palette.askAide'), keywords: (c) => [c.t('assistant.title')], run: (c) => c.openAssistant() },

  { id: 'go.today', section: 'goto', label: (c) => c.t('nav.today'), run: (c) => c.go('today') },
  { id: 'go.inbox', section: 'goto', label: (c) => c.t('nav.inbox'), run: (c) => c.go('inbox') },
  {
    id: 'go.importance',
    section: 'goto',
    label: (c) => c.t('palette.importance'),
    hint: (c) => c.t('nav.inbox'),
    keywords: (c) => c.t('palette.importanceKeywords').split(' '),
    when: (c) => c.mail?.hasMail === true,
    run: (c) => c.go('inbox', { importance: true }),
  },
  { id: 'go.money', section: 'goto', label: (c) => c.t('nav.money'), run: (c) => c.go('money') },
  { id: 'go.reminders', section: 'goto', label: (c) => c.t('nav.reminders'), run: (c) => c.go('reminders') },
  { id: 'go.accounts', section: 'goto', label: (c) => c.t('accounts.title'), hint: (c) => c.t('nav.money'), run: (c) => c.go('accounts') },
  { id: 'go.settings', section: 'goto', label: (c) => c.t('nav.settings'), keywords: (c) => c.t('palette.settingsKeywords').split(' '), run: (c) => c.go('settings') },

  { id: 'theme.dark', section: 'preferences', label: (c) => c.t('palette.themeDark'), when: (c) => c.settings.theme !== 'dark', keywords: (c) => [c.t('palette.theme')], run: (c) => c.update({ theme: 'dark' }) },
  { id: 'theme.light', section: 'preferences', label: (c) => c.t('palette.themeLight'), when: (c) => c.settings.theme !== 'light', keywords: (c) => [c.t('palette.theme')], run: (c) => c.update({ theme: 'light' }) },
  { id: 'theme.system', section: 'preferences', label: (c) => c.t('palette.themeSystem'), when: (c) => c.settings.theme !== 'system', keywords: (c) => [c.t('palette.theme')], run: (c) => c.update({ theme: 'system' }) },
  {
    id: 'settings.folder',
    section: 'preferences',
    label: (c) => c.t('palette.setImportFolder'),
    hint: (c) => c.t('nav.settings'),
    run: (c) => c.go('settings', { editFolder: true }),
  },
  { id: 'language', section: 'preferences', label: (c) => c.t('palette.language', { name: MESSAGES[other(c.settings.locale)].meta.nativeName }), keywords: () => ['English', 'Français', 'language', 'langue'], run: (c) => c.update({ locale: other(c.settings.locale) }) },
]

/** One command per file waiting in the import folder (not those left until they change): it opens the file's question. */
export function waitingCommands(c: CommandContext): Command[] {
  const importer = c.importer
  if (!importer) return []
  return importer.waiting.map((view) => ({
    id: `import.waiting.${view.id}`,
    section: 'actions' as const,
    label: (ctx: CommandContext) => ctx.t('palette.importWaiting'),
    hint: () => view.name,
    keywords: () => [view.name],
    run: () => {
      const file = importer.waitingFiles.find((w) => w.id === view.id)
      if (file) importer.openWaiting(file)
    },
  }))
}

/**
 * Two commands per account: "Add a balance to …" (or "Set today's balance of …" when it has one),
 * which opens the balance dialog on Accounts, and the account itself under "Go to".
 */
export function accountCommands(c: CommandContext): { actions: Command[]; goto: Command[] } {
  const accounts = c.accounts ?? []
  return {
    actions: accounts.map((a) => ({
      id: `account.balance.${a.id}`,
      section: 'actions' as const,
      label: (ctx: CommandContext) => ctx.t(a.balance ? 'palette.setBalance' : 'palette.addBalance', { account: a.name }),
      keywords: (ctx: CommandContext) => ctx.t('palette.balanceKeywords').split(' '),
      run: (ctx: CommandContext) => ctx.go('accounts', { accountId: a.id, balance: true }),
    })),
    goto: accounts.map((a) => ({
      id: `account.go.${a.id}`,
      section: 'goto' as const,
      label: () => a.name,
      hint: (ctx: CommandContext) => ctx.t('palette.account'),
      keywords: (ctx: CommandContext) => [ctx.t('palette.account'), a.institution ?? '', a.numberEnding ?? ''],
      run: (ctx: CommandContext) => ctx.go('accounts', { accountId: a.id }),
    })),
  }
}

/** One command per mailbox: the Inbox with its mail only. */
export function mailboxCommands(c: CommandContext): Command[] {
  return (c.mail?.mailboxes ?? []).map((m) => ({
    id: `mailbox.go.${m.id}`,
    section: 'goto' as const,
    label: () => m.address,
    hint: (ctx: CommandContext) => ctx.t('palette.mailbox'),
    keywords: (ctx: CommandContext) => [ctx.t('palette.mailbox'), ...ctx.t('palette.mailboxKeywords').split(' ')],
    run: (ctx: CommandContext) => ctx.go('inbox', { mailboxId: m.id }),
  }))
}

/**
 * COMMANDS with the waiting files' commands after "Import a statement…", the balance commands
 * after the other actions, and the accounts and the mailboxes after the views.
 */
export function allCommands(c: CommandContext): Command[] {
  const accounts = accountCommands(c)
  const at = COMMANDS.findIndex((cmd) => cmd.id === 'import') + 1
  const actionsEnd = COMMANDS.findIndex((cmd) => cmd.section !== 'actions')
  const gotoEnd = COMMANDS.findIndex((cmd) => cmd.section === 'preferences')
  return [
    ...COMMANDS.slice(0, at),
    ...waitingCommands(c),
    ...COMMANDS.slice(at, actionsEnd),
    ...accounts.actions,
    ...COMMANDS.slice(actionsEnd, gotoEnd),
    ...accounts.goto,
    ...mailboxCommands(c),
    ...COMMANDS.slice(gotoEnd),
  ]
}

/** The commands that apply now, in palette order, with their text resolved. */
export function resolveCommands(c: CommandContext, commands: Command[] = allCommands(c)) {
  return SECTIONS.map((section) => ({
    id: section,
    section,
    items: commands
      .filter((cmd) => cmd.section === section && (cmd.when?.(c) ?? true))
      .map((cmd) => ({
        id: cmd.id,
        label: cmd.label(c),
        hint: cmd.hint?.(c),
        textValue: [cmd.label(c), ...(cmd.keywords?.(c) ?? [])].join(' '),
        run: () => cmd.run(c),
      })),
  })).filter((s) => s.items.length > 0)
}
