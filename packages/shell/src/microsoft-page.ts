// Which address the shell may open for a Microsoft sign-in, and where it gets it. No Electron
// here, so the tests can load it; mail-sign-in.ts has the wiring.
import { AUTH_SCHEME, IdSchema, MailSignInSchema, MICROSOFT_AUTHORIZE_URL, routePath, ROUTES } from '@aide/shared'

/**
 * Whether a text is Microsoft's sign-in page with its parameters, and nothing else: the origin and
 * the path are compared as parsed, and the text must be exactly what the browser would read, so a
 * user name, a port, a fragment, a tab or a backslash is refused.
 */
export function isMicrosoftSignInPage(text: unknown): text is string {
  if (typeof text !== 'string') return false
  const url = URL.parse(text)
  const allowed = new URL(MICROSOFT_AUTHORIZE_URL)
  return (
    url !== null &&
    url.origin === allowed.origin &&
    url.pathname === allowed.pathname &&
    url.search.length > 1 &&
    url.href === text &&
    text === `${MICROSOFT_AUTHORIZE_URL}${url.search}`
  )
}

/** The page of a sign-in that is waiting, as the core has it; null for anything else. */
export async function signInPage(core: { apiBase: string; token: string }, signInId: unknown, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  const id = IdSchema.safeParse(signInId)
  if (!id.success) return null
  try {
    const res = await fetchImpl(`${core.apiBase}${routePath(ROUTES.mailSignIn, { id: id.data })}`, {
      headers: { authorization: `${AUTH_SCHEME} ${core.token}` },
      signal: AbortSignal.timeout(5_000),
    })
    if (!res.ok) return null
    const signIn = MailSignInSchema.safeParse(await res.json())
    if (!signIn.success || signIn.data.state !== 'waiting') return null
    return isMicrosoftSignInPage(signIn.data.authorizeUrl) ? signIn.data.authorizeUrl : null
  } catch {
    return null
  }
}
