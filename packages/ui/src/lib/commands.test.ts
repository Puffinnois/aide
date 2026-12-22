import { describe, expect, it, vi } from 'vitest'
import { AccountListSchema, DEFAULT_SETTINGS } from '@aide/shared'
import { i18n } from '../i18n'
import { WatchStatusSchema } from '@aide/shared'
import { COMMANDS, resolveCommands, type CommandContext } from './commands'
import { waitingViews } from './importFlow'
import { importRecorded } from './testdata/importRecorded'
import * as rec from './testdata/recorded'
import { withAccountLabels } from './accountLabel'

function context(overrides: Partial<CommandContext> = {}): CommandContext {
  return { go: vi.fn(), openAssistant: vi.fn(), settings: DEFAULT_SETTINGS, update: vi.fn(), t: i18n.t, ...overrides }
}

describe('command palette commands', () => {
  it('have unique ids', () => {
    expect(new Set(COMMANDS.map((c) => c.id)).size).toBe(COMMANDS.length)
  })

  it('list the sections in order and hide the theme already in use', () => {
    const sections = resolveCommands(context())
    expect(sections.map((s) => s.section)).toEqual(['actions', 'goto', 'preferences'])
    const prefs = sections[2].items.map((i) => i.id)
    expect(prefs).not.toContain('theme.dark')
    expect(prefs).toContain('theme.light')
  })

  it('navigate and switch settings', () => {
    const c = context()
    const all = resolveCommands(c).flatMap((s) => s.items)
    all.find((i) => i.id === 'go.money')?.run()
    expect(c.go).toHaveBeenCalledWith('money')
    all.find((i) => i.id === 'language')?.run()
    expect(c.update).toHaveBeenCalledWith({ locale: 'fr' })
    expect(all.find((i) => i.id === 'language')?.label).toBe('Switch the language to Français')
  })

  it('import a statement, open the import folder, and open each waiting file', () => {
    const waitingFiles = WatchStatusSchema.parse(importRecorded.watch).waiting
    const importer = { start: vi.fn(), openWaiting: vi.fn(), openFolder: vi.fn(), folder: '/tmp/aide-test/Import', waitingFiles, waiting: waitingViews(waitingFiles, new Set()) }
    const actions = resolveCommands(context({ importer }))[0]
    expect(actions.section).toBe('actions')
    const ids = actions.items.map((i) => i.id)
    expect(ids[0]).toBe('import')
    expect(ids.slice(1, 3).every((id) => id.startsWith('import.waiting.'))).toBe(true)
    expect(ids[3]).toBe('import.folder')
    expect(actions.items[0].label).toBe('Import a statement…')
    expect(actions.items[1]).toMatchObject({ label: 'Import the file waiting in the import folder', hint: importer.waiting[0].name })
    actions.items[0].run()
    expect(importer.start).toHaveBeenCalled()
    actions.items[1].run()
    expect(importer.openWaiting).toHaveBeenCalledWith(waitingFiles.find((w) => w.id === importer.waiting[0].id))
    actions.items[3].run()
    expect(importer.openFolder).toHaveBeenCalled()
  })

  it('hide the import folder command outside the desktop app, and import commands without an importer', () => {
    const importer = { start: vi.fn(), openWaiting: vi.fn(), openFolder: null, folder: null, waitingFiles: [], waiting: [] }
    expect(resolveCommands(context({ importer })).flatMap((s) => s.items).map((i) => i.id)).not.toContain('import.folder')
    expect(resolveCommands(context()).flatMap((s) => s.items).map((i) => i.id)).not.toContain('import')
  })

  it('open Settings, and Settings at the import folder field', () => {
    const c = context()
    const all = resolveCommands(c).flatMap((s) => s.items)
    all.find((i) => i.id === 'go.settings')?.run()
    expect(c.go).toHaveBeenCalledWith('settings')
    all.find((i) => i.id === 'settings.folder')?.run()
    expect(c.go).toHaveBeenCalledWith('settings', { editFolder: true })
  })

  it('go to each account and add a balance to it, by the names shown', async () => {
    await i18n.changeLanguage('en')
    const accounts = withAccountLabels(AccountListSchema.parse(rec.accounts).items, i18n.t)
    const c = context({ accounts })
    const sections = resolveCommands(c)
    const actions = sections.find((s) => s.section === 'actions')?.items ?? []
    const goto = sections.find((s) => s.section === 'goto')?.items ?? []
    const first = accounts[0]
    const balance = actions.find((i) => i.id === `account.balance.${first.id}`)
    expect(balance?.label).toBe(`Set today’s balance of ${first.name}`)
    expect(first.name).toBe('Current account ••• 5678')
    const noBalance = accounts.find((a) => a.balance === null)
    if (noBalance) expect(actions.find((i) => i.id === `account.balance.${noBalance.id}`)?.label).toBe(`Add a balance to ${noBalance.name}`)
    balance?.run()
    expect(c.go).toHaveBeenCalledWith('accounts', { accountId: first.id, balance: true })
    const go = goto.find((i) => i.id === `account.go.${first.id}`)
    expect(go).toMatchObject({ label: first.name, hint: 'Account' })
    go?.run()
    expect(c.go).toHaveBeenCalledWith('accounts', { accountId: first.id })
    // Accounts come after the views, and the view commands keep their place.
    expect(goto.findIndex((i) => i.id === 'go.settings')).toBeLessThan(goto.findIndex((i) => i.id === `account.go.${first.id}`))
  })

  it('reach the mail: sync, add a mailbox, the importance settings, one mailbox', async () => {
    await i18n.changeLanguage('en')
    const mail = { canAdd: true, hasMail: true, mailboxes: [{ id: 'm1', address: 'camille@atelier.example' }], sync: vi.fn() }
    const c = context({ mail })
    const all = resolveCommands(c).flatMap((s) => s.items)
    const run = (id: string) => all.find((i) => i.id === id)?.run()
    run('mail.sync')
    expect(mail.sync).toHaveBeenCalled()
    run('mail.add')
    expect(c.go).toHaveBeenCalledWith('settings', { addMailbox: true })
    run('go.importance')
    expect(c.go).toHaveBeenCalledWith('inbox', { importance: true })
    expect(all.find((i) => i.id === 'mailbox.go.m1')).toMatchObject({ label: 'camille@atelier.example', hint: 'Mailbox' })
    run('mailbox.go.m1')
    expect(c.go).toHaveBeenCalledWith('inbox', { mailboxId: 'm1' })
    // Nothing to sync before the first mailbox, and nothing at all without a core.
    const before = resolveCommands(context({ mail: { ...mail, hasMail: false, mailboxes: [] } })).flatMap((s) => s.items).map((i) => i.id)
    expect(before).toContain('mail.add')
    expect(before).not.toEqual(expect.arrayContaining(['mail.sync']))
    expect(resolveCommands(context()).flatMap((s) => s.items).map((i) => i.id).filter((id) => /mail|importance/.test(id))).toEqual([])
  })
})
