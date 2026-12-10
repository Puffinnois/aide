import { app, session, shell, type WebContents } from 'electron'

let appOrigin: string | null = null
let contentSecurityPolicy: string | null = null

/**
 * The one origin windows may navigate within. A CSP is only given for the production origin:
 * the Vite dev server needs inline scripts and its own websocket for hot reload.
 */
export function setAppOrigin(origin: string, production: boolean): void {
  appOrigin = origin
  contentSecurityPolicy = production ? productionCsp(origin) : null
}

export function isAppOrigin(url: string): boolean {
  return appOrigin !== null && originOf(url) === appOrigin
}

function productionCsp(origin: string): string {
  const ws = origin.replace(/^http/, 'ws')
  return [
    "default-src 'self'",
    "script-src 'self'",
    // Vite and React may set inline styles; scripts stay strict.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' ${ws}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ')
}

function originOf(url: string): string | null {
  return URL.parse(url)?.origin ?? null
}

function openIfWeb(url: string): void {
  const protocol = URL.parse(url)?.protocol
  if (protocol === 'http:' || protocol === 'https:') void shell.openExternal(url)
}

function hardenContents(contents: WebContents): void {
  contents.on('will-navigate', (event, url) => {
    if (isAppOrigin(url)) return
    event.preventDefault()
    openIfWeb(url)
  })
  contents.on('will-redirect', (event, url) => {
    if (!isAppOrigin(url)) event.preventDefault()
  })
  contents.setWindowOpenHandler(({ url }) => {
    openIfWeb(url)
    return { action: 'deny' }
  })
  contents.on('will-attach-webview', (event) => event.preventDefault())
}

/** Applies the default-deny rules to every session and web contents. Call once, after `ready`. */
export function installSecurity(): void {
  const ses = session.defaultSession
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  ses.setPermissionCheckHandler(() => false)
  ses.setDevicePermissionHandler(() => false)
  ses.webRequest.onHeadersReceived((details, callback) => {
    if (!contentSecurityPolicy || !isAppOrigin(details.url)) return callback({})
    callback({
      responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [contentSecurityPolicy] },
    })
  })
  app.on('web-contents-created', (_event, contents) => hardenContents(contents))
}
