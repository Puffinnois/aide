// The user's settings, for any part of the interface. SettingsProvider holds them and keeps them in
// sync with the core.
import { createContext, useContext } from 'react'
import type { Settings, SettingsPatch } from '@aide/shared'

export interface SettingsContext {
  settings: Settings
  update: (patch: SettingsPatch) => void
}

export const SettingsCtx = createContext<SettingsContext | null>(null)

export function useSettings(): SettingsContext {
  const v = useContext(SettingsCtx)
  if (!v) throw new Error('useSettings outside SettingsProvider')
  return v
}
