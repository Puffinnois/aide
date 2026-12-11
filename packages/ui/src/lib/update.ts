// The "update ready" card (spec §12.1; design/screens/stage-2/Extras.dc.html). The shell reports
// an update only once it is downloaded and checked; nothing shows while it checks or downloads,
// or after a failure, because the shell never sends those states (shared/src/update.ts).
import { useCallback, useEffect, useState } from 'react'
import { NO_UPDATE, releasePageUrl, UpdateStatusSchema, type AideBridge, type UpdateStatus } from '@aide/shared'

export type UpdateCardModel =
  | { kind: 'hidden' }
  | { kind: 'ready'; version: string; notesUrl: string }
  /** "Update and restart" was chosen: the core is stopping, then the installer takes over. */
  | { kind: 'installing' }

/** What the shell sent, or nothing to show when it does not parse. */
export function parseUpdateStatus(raw: unknown): UpdateStatus {
  const parsed = UpdateStatusSchema.safeParse(raw)
  return parsed.success ? parsed.data : NO_UPDATE
}

/**
 * The card for a status. `pressed` is true from the press until the shell answers, so the closing
 * line shows at once; `canInstall` is false when the shell offers no way to install (a browser).
 */
export function updateCardModel(status: UpdateStatus, pressed: boolean, canInstall: boolean): UpdateCardModel {
  if (!canInstall || status.state === 'none') return { kind: 'hidden' }
  if (status.state === 'installing' || pressed) return { kind: 'installing' }
  return { kind: 'ready', version: status.version, notesUrl: releasePageUrl(status.version) }
}

type UpdateBridge = Pick<AideBridge, 'updateStatus' | 'onUpdateStatus' | 'installUpdate'>

/** The update card's state from the desktop bridge, and "Update and restart". */
export function useUpdate(bridge: UpdateBridge | undefined = globalThis.window?.aide): { card: UpdateCardModel; install: () => void } {
  const [status, setStatus] = useState<UpdateStatus>(NO_UPDATE)
  const [pressed, setPressed] = useState(false)

  useEffect(() => {
    if (!bridge?.updateStatus) return
    let live = true
    bridge.updateStatus().then(
      (raw) => {
        if (live) setStatus(parseUpdateStatus(raw))
      },
      () => {},
    )
    const off = bridge.onUpdateStatus?.((raw) => setStatus(parseUpdateStatus(raw)))
    return () => {
      live = false
      off?.()
    }
  }, [bridge])

  const install = useCallback(() => {
    const installUpdate = bridge?.installUpdate
    if (!installUpdate) return
    setPressed(true)
    // False means nothing was ready after all: show the card as the shell reports it again.
    installUpdate().then(
      (started) => {
        if (!started) setPressed(false)
      },
      () => setPressed(false),
    )
  }, [bridge])

  return { card: updateCardModel(status, pressed, Boolean(bridge?.installUpdate)), install }
}
