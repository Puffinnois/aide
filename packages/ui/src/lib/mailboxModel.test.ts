import { afterEach, describe, expect, it } from 'vitest'
import { API_ERROR_CODES, MAILBOX_API_ERRORS, MAILBOX_ERROR_CODES, MailboxListSchema, MailSignInErrorSchema, type MailboxErrorCode, type MailboxStatus, type MailboxSummary } from '@aide/shared'
import { i18n } from '../i18n'
import { CoreError } from './core'
import {
  APP_PASSWORD_PAGES,
  checkForm,
  checkPassword,
  cleanPassword,
  EMPTY_FORM,
  hostOf,
  mailboxAction,
  mailboxCreate,
  mailboxDetail,
  mailboxesSummary,
  mailProblem,
  parseApplicationId,
  problemField,
  problemText,
  progressPercent,
  withSecurity,
  type MailProblem,
} from './mailboxModel'
import { mailRecorded } from './testdata/mailRecorded'

const { t } = i18n
const mailboxes = MailboxListSchema.parse(mailRecorded.mailboxes).items
const box = (provider: MailboxSummary['provider'], status?: MailboxStatus, more: Partial<MailboxSummary> = {}): MailboxSummary => {
  const found = mailboxes.find((m) => m.provider === provider)
  if (!found) throw new Error(`no recorded ${provider} mailbox`)
  return { ...found, ...(status && { status }), ...more }
}
const NOW = Date.parse('2026-12-21T14:00:00.000Z')
const synced = '2026-12-19T12:00:00.000Z'
const said = (m: MailboxSummary, now = NOW) => mailboxDetail(t, m, now, i18n.language)

afterEach(() => i18n.changeLanguage('en'))

describe('a mailbox’s line', () => {
  it('says how it is read, what is kept and when the last mail came', () => {
    const m = box('outlook', { state: 'up-to-date', lastSyncedAt: synced }, { emailCount: 1204, lastEmailAt: '2026-12-21T13:56:00.000Z' })
    expect(said(m)).toBe('Outlook, signed in with Microsoft · 1,204 emails kept · new mail arrives as it comes, last one 4 minutes ago')
    expect(said({ ...m, lastEmailAt: '2026-12-21T14:00:05.000Z', emailCount: 1 })).toBe('Outlook, signed in with Microsoft · 1 email kept · new mail arrives as it comes, last one just now')
    expect(said({ ...m, lastEmailAt: '2026-12-21T11:00:00.000Z' })).toContain('last one 3 hours ago')
    expect(said({ ...m, lastEmailAt: '2026-12-10T12:00:00.000Z' })).toContain('last one on Dec 10')
    expect(said({ ...m, lastEmailAt: null, emailCount: 0 })).toBe('Outlook, signed in with Microsoft · 0 emails kept · new mail arrives as it comes')
  })

  it('counts a first read, and has no bar before the count is known', () => {
    const reading: MailboxStatus = { state: 'syncing', lastSyncedAt: null, progress: { done: 320, total: 870 } }
    expect(said(box('gmail', reading))).toBe('Gmail, app password · reading the last 30 days, newest first: 320 of 870')
    expect(progressPercent(reading)).toBe(36)
    for (const progress of [null, { done: 0, total: 0 }]) {
      const status: MailboxStatus = { state: 'syncing', lastSyncedAt: null, progress }
      expect(progressPercent(status)).toBeNull()
      expect(said(box('gmail', status))).toBe('Gmail, app password · checking for new mail')
    }
    expect(progressPercent({ state: 'up-to-date', lastSyncedAt: null })).toBeNull()
  })

  it('says why a sign-in is needed and that the mail stays', () => {
    const refused: MailboxStatus = { state: 'sign-in-needed', lastSyncedAt: synced, error: 'wrong-password' }
    expect(said(box('fastmail', refused, { emailCount: 96 }))).toBe(
      'The server refused the app password, so nothing new has arrived since Dec 19. The 96 emails already read stay here.',
    )
    expect(said(box('other', { ...refused, lastSyncedAt: null }, { emailCount: 0 }))).toBe('The server refused the password, so nothing has arrived yet.')
    expect(said(box('outlook', { ...refused, error: 'sign-in-expired' }))).toMatch(/^Microsoft ended this sign-in/)
    expect(said(box('gmail', { ...refused, error: 'imap-disabled' }))).toContain('then press Try now')
    // Today, the time rather than the date.
    expect(said(box('fastmail', { ...refused, lastSyncedAt: '2026-12-21T13:00:00.000Z' }))).toMatch(/since \d{1,2}:\d\d/)
  })

  it('names the server that cannot be reached, and when Aide tries again', () => {
    const at = (error: MailboxErrorCode, retryAt: string | null): MailboxSummary => box('other', { state: 'cannot-connect', lastSyncedAt: synced, error, retryAt }, { emailCount: 212 })
    expect(said(at('unreachable', '2026-12-21T14:04:30.000Z'))).toBe('mail.atelier-nord.example did not answer. Aide tries again in 5 minutes. 212 emails kept.')
    expect(said(at('server-error', '2026-12-21T14:00:10.000Z'))).toBe('mail.atelier-nord.example answered with an error. Aide tries again in a minute. 212 emails kept.')
    expect(said(at('certificate-refused', '2026-12-21T20:00:00.000Z'))).toContain('cannot be verified, so Aide did not sign in. Aide tries again in 6 hours.')
    expect(said(at('no-encryption', null))).toContain('offers no encryption, so Aide did not sign in. Press Try now to try again.')
    // The time passed, and the event has not come yet.
    expect(said(at('unreachable', '2026-12-21T13:59:00.000Z'))).toContain('in a minute')
  })

  it('offers what the state calls for', () => {
    const action = (signInMode: 'password' | 'oauth', status: MailboxStatus) => mailboxAction({ signInMode, status })
    expect(action('password', { state: 'up-to-date', lastSyncedAt: null })).toBe('sync')
    expect(action('password', { state: 'syncing', lastSyncedAt: null, progress: null })).toBeNull()
    expect(action('password', { state: 'cannot-connect', lastSyncedAt: null, error: 'unreachable', retryAt: null })).toBe('try')
    expect(action('password', { state: 'sign-in-needed', lastSyncedAt: null, error: 'wrong-password' })).toBe('password')
    expect(action('oauth', { state: 'sign-in-needed', lastSyncedAt: null, error: 'sign-in-expired' })).toBe('signIn')
    // A new password would change nothing.
    expect(action('password', { state: 'sign-in-needed', lastSyncedAt: null, error: 'imap-disabled' })).toBe('try')
  })

  it('has every sentence in French too', async () => {
    await i18n.changeLanguage('fr')
    expect(said(box('outlook', { state: 'up-to-date', lastSyncedAt: synced }, { emailCount: 1204, lastEmailAt: '2026-12-21T13:56:00.000Z' }))).toMatch(
      /^Outlook, connecté avec Microsoft · 1\s204\se-mails conservés · les nouveaux e-mails arrivent au fil de l’eau, le dernier il y a 4\sminutes$/,
    )
    // The short month ends with a full stop of its own.
    expect(said(box('fastmail', { state: 'sign-in-needed', lastSyncedAt: synced, error: 'wrong-password' }, { emailCount: 96 }))).toMatch(/arrivé depuis le 19 déc\. Les 96/)
    for (const error of MAILBOX_ERROR_CODES) {
      for (const m of [box('gmail', { state: 'sign-in-needed', lastSyncedAt: synced, error }), box('other', { state: 'cannot-connect', lastSyncedAt: synced, error, retryAt: null })]) {
        expect(said(m), error).not.toMatch(/mailboxes\.|\{\{|undefined/)
      }
    }
  })
})

describe('the summary over the list', () => {
  const of = (...states: MailboxStatus['state'][]) =>
    mailboxesSummary(t, states.map((state) => ({ status: { state, lastSyncedAt: null, error: 'unreachable', retryAt: null, progress: null } as MailboxStatus })))

  it('counts the mailboxes, and those that need the user', () => {
    expect(of('up-to-date', 'syncing', 'sign-in-needed', 'cannot-connect')).toBe('4 mailboxes. One needs you to sign in again, and one cannot be reached right now.')
    expect(of('up-to-date', 'syncing')).toBe('2 mailboxes.')
    expect(of('sign-in-needed')).toBe('1 mailbox. It needs you to sign in again.')
    expect(of('sign-in-needed', 'sign-in-needed')).toBe('2 mailboxes. 2 need you to sign in again.')
    expect(of('cannot-connect', 'up-to-date')).toBe('2 mailboxes. One cannot be reached right now.')
  })
})

describe('what goes wrong', () => {
  it('turns every code of the core into a problem, whatever its message', () => {
    for (const reason of MAILBOX_ERROR_CODES) expect(mailProblem(new CoreError(MAILBOX_API_ERRORS[reason], 'Ce message ne compte pas'))).toBe(reason)
    // Each MAIL_* code the API has is known here.
    for (const code of Object.keys(API_ERROR_CODES).filter((c) => c.startsWith('MAIL_'))) expect(mailProblem(new CoreError(code, 'x')), code).not.toBe('unknown')
    expect(mailProblem(new CoreError('MAIL_APPLICATION_ID_MISSING', 'x'))).toBe('application-id-missing')
    expect(mailProblem(new CoreError('MAIL_TEST_IN_PROGRESS', 'x'))).toBe('test-in-progress')
    expect(mailProblem(new CoreError(mailRecorded.alreadyAdded.error.code, 'x'))).toBe('already-added')
    expect(mailProblem(new CoreError('NOT_FOUND', 'x'))).toBe('mailbox-gone')
    expect(mailProblem(new CoreError('unreachable', 'x'))).toBe('service-unreachable')
    expect(mailProblem(new CoreError('INTERNAL', 'x'))).toBe('unknown')
    expect(mailProblem(new Error('MAIL_UNREACHABLE'))).toBe('unknown')
    // The user pressed Cancel: nothing to say.
    expect(mailProblem(new CoreError('aborted', 'x'))).toBeNull()
  })

  it('has a sentence for each, in both languages and for each provider', async () => {
    const problems: MailProblem[] = [...MailSignInErrorSchema.options, 'application-id-missing', 'test-in-progress', 'mailbox-gone', 'sign-in-lost', 'service-unreachable', 'unknown']
    const seen: Record<string, string> = {}
    for (const language of ['en', 'fr']) {
      await i18n.changeLanguage(language)
      for (const problem of problems) {
        for (const provider of ['outlook', 'gmail', 'fastmail', 'icloud', 'other'] as const) {
          const text = problemText(t, problem, provider)
          expect(text, `${language} ${problem} ${provider}`).toMatch(/^\p{Lu}.+\.$/u)
          expect(text).not.toMatch(/mailboxes\.|\{\{/)
          if (language === 'fr') expect(text).not.toBe(seen[`${problem} ${provider}`])
          else seen[`${problem} ${provider}`] = text
        }
      }
    }
  })

  it('names the provider that refused, and puts the sentence at the field it is about', () => {
    expect(problemText(t, 'wrong-password', 'gmail')).toBe('Google refused this password. Gmail needs an app password here, not the password you use on the web.')
    expect(problemText(t, 'imap-disabled', 'outlook')).toContain('Forwarding and IMAP')
    expect(problemText(t, 'cancelled', 'outlook')).toBe('You closed the page before finishing. Nothing was added.')
    expect(problemText(t, 'cancelled', 'outlook', true)).toContain('Nothing was changed.')
    expect(problemField('wrong-password')).toBe('password')
    expect(problemField('already-added')).toBe('address')
    expect(problemField('certificate-refused')).toBe('host')
    expect(problemField('server-error')).toBeNull()
  })
})

describe('the forms', () => {
  const form = { ...EMPTY_FORM, address: ' Camille@Atelier-Nord.example ', password: 'fake pass', host: ' Mail.Atelier-Nord.example ' }

  it('finds what is missing or malformed with the contract’s rules', () => {
    expect(checkForm('gmail', EMPTY_FORM)).toEqual({ address: 'address', password: 'password' })
    expect(checkForm('other', { ...EMPTY_FORM, port: '' })).toEqual({ address: 'address', password: 'password', host: 'host', port: 'port' })
    expect(checkForm('other', form)).toEqual({})
    for (const host of ['https://mail.example.org', 'mail.example.org:993', 'mail/inbox', '::1', '2130706433', 'mail example']) expect(checkForm('other', { ...form, host }), host).toEqual({ host: 'hostForm' })
    for (const host of ['localhost', '127.0.0.1', '192.168.1.20']) expect(checkForm('other', { ...form, host }), host).toEqual({})
    for (const port of ['0', '65536', '99x', '-1', '1e3']) expect(checkForm('other', { ...form, port }), port).toEqual({ port: 'port' })
    expect(checkPassword('a\u0007b')).toEqual({ password: 'passwordCharacters' })
    // The server is the preset's: nothing to check.
    expect(checkForm('icloud', { ...form, host: '', port: '' })).toEqual({})
  })

  it('makes the request the core reads', () => {
    expect(mailboxCreate('other', form)).toEqual({
      provider: 'other',
      address: 'Camille@Atelier-Nord.example',
      password: 'fake pass',
      host: 'mail.atelier-nord.example',
      port: 993,
      security: 'tls',
    })
    expect(mailboxCreate('gmail', { ...form, password: 'abcd efgh\u00a0ijkl mnop' })).toEqual({ provider: 'gmail', address: 'Camille@Atelier-Nord.example', password: 'abcdefghijklmnop' })
    expect(mailboxCreate('outlook', form)).toBeNull()
    expect(mailboxCreate('other', { ...form, port: 'x' })).toBeNull()
  })

  it('takes the spaces out of Google’s app passwords and leaves any other alone', () => {
    expect(cleanPassword('gmail', ' my own pass ')).toBe(' my own pass ')
    expect(cleanPassword('other', 'abcd efgh ijkl mnop')).toBe('abcd efgh ijkl mnop')
  })

  it('moves the usual port with the security, not one the user typed', () => {
    expect(withSecurity(EMPTY_FORM, 'starttls')).toMatchObject({ security: 'starttls', port: '143' })
    expect(withSecurity({ ...EMPTY_FORM, security: 'starttls', port: '143' }, 'tls').port).toBe('993')
    expect(withSecurity({ ...EMPTY_FORM, port: '1993' }, 'starttls').port).toBe('1993')
  })

  it('reads an application id, or nothing for Aide’s own', () => {
    expect(parseApplicationId('  ')).toBeNull()
    expect(parseApplicationId(' 1B2C3D4E-0000-4000-8000-123456789ABC ')).toBe('1b2c3d4e-0000-4000-8000-123456789abc')
    for (const text of ['1b2c3d4e', '1b2c3d4e-0000-4000-8000-123456789abz', 'https://login.example/']) expect(parseApplicationId(text), text).toBeUndefined()
  })

  it('links each help to the provider’s own page, over https', () => {
    expect(Object.values(APP_PASSWORD_PAGES).map(hostOf)).toEqual(['myaccount.google.com', 'app.fastmail.com', 'account.apple.com'])
    for (const page of Object.values(APP_PASSWORD_PAGES)) expect(page).toMatch(/^https:\/\//)
  })
})
