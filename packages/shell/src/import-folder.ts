// "Open the import folder": the one shell action that touches a path for the page. The page sends
// nothing; the folder is the one the core reports in its import settings, asked for here with the
// shell's own token, so a compromised page can open that folder and no other.
import { statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { AUTH_SCHEME, ImportSettingsSchema, ROUTES } from '@aide/shared'
import { ipcMain, shell } from 'electron'
import { isAppOrigin } from './security.js'

// Also spelled out in preload.cts, which cannot import from here.
const CHANNEL = 'aide:open-import-folder'

export interface CoreAddress {
  apiBase: string
  token: string
}

/** The import folder the core is set to, when it answers and the folder is a directory. */
export async function configuredImportFolder(core: CoreAddress, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  let body: unknown
  try {
    const res = await fetchImpl(`${core.apiBase}${ROUTES.importSettings}`, {
      headers: { authorization: `${AUTH_SCHEME} ${core.token}` },
      signal: AbortSignal.timeout(5_000),
    })
    if (!res.ok) return null
    body = await res.json()
  } catch {
    return null
  }
  const parsed = ImportSettingsSchema.safeParse(body)
  if (!parsed.success) return null
  const folder = parsed.data.folder
  if (!isAbsolute(folder)) return null
  try {
    return statSync(folder).isDirectory() ? folder : null
  } catch {
    return null
  }
}

/** Answers the preload's request from the app's own top frame only. */
export function serveOpenImportFolder(current: () => CoreAddress | null): void {
  ipcMain.handle(CHANNEL, async (event) => {
    const frame = event.senderFrame
    if (frame === null || frame !== event.sender.mainFrame || !isAppOrigin(frame.url)) return false
    const core = current()
    if (!core) return false
    const folder = await configuredImportFolder(core)
    if (folder === null) return false
    // openPath answers with an error message, or '' when the file manager took it.
    return (await shell.openPath(folder)) === ''
  })
}
