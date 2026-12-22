import {
  DEFAULT_IMPORTANCE,
  DEFAULT_MAIL_SETTINGS,
  ImportanceSettingsSchema,
  MailSettingsSchema,
  type ImportanceSettings,
  type ImportanceSettingsPatch,
  type MailSettings,
  type MailSettingsPatch,
} from '@aide/shared'
import type { z } from 'zod'
import type { Db } from '../../db/open.js'

/**
 * Mail's settings, one row each in the settings table under a key of their own: SettingsStore
 * ignores keys it does not know, so the interface's Settings never carry them.
 */
export class MailSettingsStore {
  constructor(private readonly db: Db) {}

  importance(): ImportanceSettings {
    return this.read('mailImportance', ImportanceSettingsSchema) ?? DEFAULT_IMPORTANCE
  }

  updateImportance(patch: ImportanceSettingsPatch, now: string): ImportanceSettings {
    const { show } = this.importance()
    return this.write('mailImportance', ImportanceSettingsSchema.parse({ show: { ...show, ...defined(patch.show) } }), now)
  }

  mail(): MailSettings {
    return this.read('mail', MailSettingsSchema) ?? DEFAULT_MAIL_SETTINGS
  }

  updateMail(patch: MailSettingsPatch, now: string): MailSettings {
    return this.write('mail', MailSettingsSchema.parse({ ...this.mail(), ...defined(patch) }), now)
  }

  private read<S extends z.ZodType>(key: string, schema: S): z.infer<S> | undefined {
    const value = this.db.prepare('SELECT value FROM settings WHERE key = ?').pluck().get(key) as string | undefined
    return value === undefined ? undefined : schema.parse(JSON.parse(value))
  }

  private write<T>(key: string, value: T, now: string): T {
    this.db
      .prepare(`
        INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `)
      .run(key, JSON.stringify(value), now)
    return value
  }
}

/** Without the fields given as undefined, which would otherwise overwrite. */
const defined = <T extends object>(patch: T) => Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))
