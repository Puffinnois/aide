// "Sign in with Microsoft": the page names a sign-in by its id, the core says which address that
// is, and the shell opens it only when it is Microsoft's sign-in page (microsoft-page.ts).
import { ipcMain, shell } from 'electron'
import type { CoreAddress } from './import-folder.js'
import { signInPage } from './microsoft-page.js'
import { isAppOrigin } from './security.js'

// Also spelled out in preload.cts, which cannot import from here.
const CHANNEL = 'aide:open-mail-sign-in'

/** Answers the preload's request from the app's own top frame only. */
export function serveOpenMailSignIn(current: () => CoreAddress | null): void {
  ipcMain.handle(CHANNEL, async (event, signInId: unknown) => {
    const frame = event.senderFrame
    if (frame === null || frame !== event.sender.mainFrame || !isAppOrigin(frame.url)) return false
    const core = current()
    if (!core) return false
    const page = await signInPage(core, signInId)
    if (page === null) return false
    try {
      await shell.openExternal(page)
      return true
    } catch {
      return false
    }
  })
}
