import type { Migration } from '../migrate.js'
import { migration as m001 } from './001-settings.js'
import { migration as m002 } from './002-money.js'
import { migration as m003 } from './003-exchange-rates.js'
import { migration as m004 } from './004-account-default-names.js'
import { migration as m005 } from './005-mail.js'
import { migration as m006 } from './006-import-undo.js'
import { migration as m007 } from './007-inline-images.js'

/** Every migration, in order. Add a new file NNN-name.ts and append it here. */
export const MIGRATIONS: readonly Migration[] = [m001, m002, m003, m004, m005, m006, m007]
