// Mailboxes, the Microsoft sign-in and the mail settings.
//
// A password comes in the body of POST and PATCH /mailboxes and nowhere else, and no answer holds
// it: what is sent back is a record of mail.ts, checked against a schema with no field for one.
// The server's name and port are typed in by the user; nothing here takes a URL or a path.
import {
  API_ERROR_CODES,
  MAILBOX_API_ERRORS,
  MailboxCreateSchema,
  MailboxDeletedSchema,
  MailboxDeleteQuerySchema,
  MailboxListSchema,
  MailboxPatchSchema,
  MailboxSummarySchema,
  MailPresetListSchema,
  MailSettingsPatchSchema,
  MailSettingsSchema,
  MailSignInSchema,
  MailSignInStartSchema,
  ROUTES,
  type MailboxErrorCode,
} from '@aide/shared'
import type { Context, Hono } from 'hono'
import { SignInStartError } from '../../mail/connector/oauth/index.js'
import type { MailboxRefusal, Mailboxes } from '../../mail/mailboxes.js'
import { apiError, notFound, readId, readJson, readQuery, type Reply } from '../http.js'

/** The mail server, or the way to it, refused: one code per reason, which the interface puts into words. */
export function mailError(c: Context, reason: MailboxErrorCode) {
  const code = MAILBOX_API_ERRORS[reason]
  return apiError(c, API_ERROR_CODES[code], code, `The mailbox could not be read: ${reason}`)
}

function refused(c: Context, refusal: MailboxRefusal) {
  switch (refusal.reason) {
    case 'not-found':
      return notFound(c)
    case 'already-added':
      return apiError(c, 409, 'CONFLICT', 'This address is already added')
    case 'not-allowed':
      return apiError(c, 409, 'CONFLICT', 'Not possible for this mailbox')
    case 'busy':
      return apiError(c, 429, 'MAIL_TEST_IN_PROGRESS', 'A connection is being tried already')
    case 'failed':
      return mailError(c, refusal.code)
  }
}

function signInRefused(c: Context, { code }: SignInStartError) {
  switch (code) {
    case 'application-id-missing':
      return apiError(c, 409, 'MAIL_APPLICATION_ID_MISSING', 'No Microsoft application id to sign in with')
    case 'unknown-mailbox':
      return notFound(c, 'No mailbox signed in with Microsoft has this id')
    case 'already-added':
      return apiError(c, 409, 'CONFLICT', 'This address is already added')
    case 'no-listener':
    case 'stopped':
      return apiError(c, 500, 'INTERNAL', 'The sign-in could not start')
  }
}

export function mailboxRoutes(app: Hono, mailboxes: Mailboxes, reply: Reply): void {
  app.get(ROUTES.mailPresets, (c) => reply(c, MailPresetListSchema, { items: mailboxes.presets() }))

  app.get(ROUTES.mailboxes, (c) => reply(c, MailboxListSchema, { items: mailboxes.list() }))

  // Both answer once the connection was tried, which can take CONNECTION_TEST_MS. A request given
  // up meanwhile (the dialog closed) saves nothing.
  app.post(ROUTES.mailboxes, async (c) => {
    const body = await readJson(c, MailboxCreateSchema)
    if (!body.ok) return body.response
    const result = await mailboxes.add(body.data, c.req.raw.signal)
    return result.ok ? reply(c, MailboxSummarySchema, result.value, 201) : refused(c, result)
  })

  app.patch(ROUTES.mailbox, async (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const body = await readJson(c, MailboxPatchSchema)
    if (!body.ok) return body.response
    const result = await mailboxes.update(id.data, body.data, c.req.raw.signal)
    return result.ok ? reply(c, MailboxSummarySchema, result.value) : refused(c, result)
  })

  app.delete(ROUTES.mailbox, async (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    if (!readQuery(c, MailboxDeleteQuerySchema).ok) {
      return apiError(c, 400, 'CONFIRMATION_REQUIRED', 'Removing a mailbox deletes the mail kept from it: add confirm=true')
    }
    const result = await mailboxes.remove(id.data)
    return result.ok ? reply(c, MailboxDeletedSchema, result.value) : refused(c, result)
  })

  app.post(ROUTES.mailSync, (c) => {
    mailboxes.syncNow()
    return c.body(null, 204)
  })

  app.post(ROUTES.mailboxSync, (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const result = mailboxes.syncNow(id.data)
    return result.ok ? c.body(null, 204) : refused(c, result)
  })

  app.post(ROUTES.mailSignIns, async (c) => {
    const body = await readJson(c, MailSignInStartSchema)
    if (!body.ok) return body.response
    try {
      return reply(c, MailSignInSchema, await mailboxes.startSignIn(body.data), 201)
    } catch (error) {
      if (error instanceof SignInStartError) return signInRefused(c, error)
      throw error
    }
  })

  // The shell reads this one too, before it opens the page (packages/shell/src/microsoft-page.ts).
  app.get(ROUTES.mailSignIn, (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const signIn = mailboxes.signIn(id.data)
    return signIn === undefined ? notFound(c) : reply(c, MailSignInSchema, signIn)
  })

  app.delete(ROUTES.mailSignIn, (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const signIn = mailboxes.cancelSignIn(id.data)
    return signIn === undefined ? notFound(c) : reply(c, MailSignInSchema, signIn)
  })

  app.get(ROUTES.mailSettings, (c) => reply(c, MailSettingsSchema, mailboxes.settings()))

  app.patch(ROUTES.mailSettings, async (c) => {
    const body = await readJson(c, MailSettingsPatchSchema)
    return body.ok ? reply(c, MailSettingsSchema, mailboxes.updateSettings(body.data)) : body.response
  })
}
