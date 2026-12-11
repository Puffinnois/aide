// In-app updates (spec §12.1): what the shell tells the interface about a downloaded update.
// The shell's updater has more states (checking, downloading, a failed check); the interface is
// told only the two it shows, so a check or a failure can never reach the screen.
import { z } from 'zod'

/** A release version as electron-builder writes it in latest.yml: 1.2.3, or 1.2.3-beta.1. */
export const ReleaseVersionSchema = z
  .string()
  .max(64)
  .regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,40})?$/)

export const UpdateStatusSchema = z.discriminatedUnion('state', [
  /** Nothing to show: no update, still checking or downloading, or the last check failed. */
  z.object({ state: z.literal('none') }),
  /** Downloaded and checked against latest.yml's sha512; installs on "Update and restart". */
  z.object({ state: z.literal('ready'), version: ReleaseVersionSchema }),
  /** "Update and restart" was chosen: the core is stopping, then the installer runs. */
  z.object({ state: z.literal('installing'), version: ReleaseVersionSchema }),
])
export type UpdateStatus = z.infer<typeof UpdateStatusSchema>

export const NO_UPDATE: UpdateStatus = { state: 'none' }

/** The repository whose releases the installed app updates from (electron-builder.yml, publish). */
export const RELEASES_REPOSITORY = 'Puffinnois/aide'

/** The release page of a version, for "What's new". */
export function releasePageUrl(version: string): string {
  return `https://github.com/${RELEASES_REPOSITORY}/releases/tag/v${encodeURIComponent(version)}`
}
