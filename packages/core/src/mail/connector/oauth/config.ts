// Who Aide is to Microsoft, and where it signs in. The only place these values are set.
import { MICROSOFT_AUTHORIZE_URL } from '@aide/shared'

/** Stands for "not registered yet": no sign-in starts with it. */
export const MICROSOFT_APPLICATION_ID_PLACEHOLDER = '00000000-0000-0000-0000-000000000000'

/**
 * The project's own application id (plan decision 1). Not a secret: it ships in the code, and a
 * user can put their own in Settings.
 *
 * TODO(owner): replace the placeholder with the id of the registration in Microsoft Entra,
 * between quotes. Nothing else changes.
 */
export const MICROSOFT_APPLICATION_ID: string = MICROSOFT_APPLICATION_ID_PLACEHOLDER

/**
 * `offline_access` gives the refresh token. Nothing asks who signed in (`openid`, `email`): the
 * user types the address, so Microsoft's page lists two permissions and no more.
 */
export const MICROSOFT_SCOPES = 'https://outlook.office.com/IMAP.AccessAsUser.All offline_access'

export interface MicrosoftEndpoints {
  authorize: string
  token: string
}

/** `common`: personal and work accounts. The application must be registered for both. */
export const MICROSOFT_ENDPOINTS: Readonly<MicrosoftEndpoints> = {
  authorize: MICROSOFT_AUTHORIZE_URL,
  token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
}
