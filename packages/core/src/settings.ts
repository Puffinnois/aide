import { DEFAULT_SETTINGS, SettingsSchema, type Settings, type SettingsPatch } from '@aide/shared'
import type { Db } from './db/open.js'

/** Settings live as one row per key, JSON-encoded, layered over DEFAULT_SETTINGS. */
export class SettingsStore {
  constructor(private readonly db: Db) {}

  get(): Settings {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]
    const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS }
    for (const { key, value } of rows) {
      if (Object.hasOwn(DEFAULT_SETTINGS, key)) merged[key] = JSON.parse(value)
    }
    return SettingsSchema.parse(merged)
  }

  update(patch: SettingsPatch): Settings {
    const upsert = this.db.prepare(`
      INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `)
    const now = new Date().toISOString()
    this.db.transaction(() => {
      for (const [key, value] of Object.entries(patch)) {
        if (value !== undefined) upsert.run(key, JSON.stringify(value), now)
      }
    })()
    return this.get()
  }
}
