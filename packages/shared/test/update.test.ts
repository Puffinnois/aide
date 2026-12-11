import { describe, expect, it } from 'vitest'
import { releasePageUrl, UpdateStatusSchema } from '../src/index.js'

describe('UpdateStatusSchema', () => {
  it('accepts the states the interface shows', () => {
    expect(UpdateStatusSchema.parse({ state: 'none' })).toEqual({ state: 'none' })
    expect(UpdateStatusSchema.parse({ state: 'ready', version: '0.2.0' })).toEqual({ state: 'ready', version: '0.2.0' })
    expect(UpdateStatusSchema.parse({ state: 'installing', version: '1.0.0-beta.1' }).state).toBe('installing')
  })

  it('refuses the shell-only states and odd versions', () => {
    for (const bad of [
      { state: 'checking' },
      { state: 'error', message: 'offline' },
      { state: 'ready' },
      { state: 'ready', version: '../../evil' },
      { state: 'ready', version: '1.2' },
      { state: 'ready', version: '1.2.3 ' },
      null,
    ]) {
      expect(UpdateStatusSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
    }
  })
})

describe('releasePageUrl', () => {
  it('points at the tag of the version on GitHub', () => {
    expect(releasePageUrl('0.2.0')).toBe('https://github.com/Puffinnois/aide/releases/tag/v0.2.0')
  })
})
