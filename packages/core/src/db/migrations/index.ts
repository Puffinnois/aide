import type { Migration } from '../migrate.js'
import { migration as m001 } from './001-settings.js'
import { migration as m002 } from './002-money.js'
import { migration as m003 } from './003-exchange-rates.js'
import { migration as m004 } from './004-account-default-names.js'

/** Every migration, in order. Add a new file NNN-name.ts and append it here. */
export const MIGRATIONS: readonly Migration[] = [m001, m002, m003, m004]
