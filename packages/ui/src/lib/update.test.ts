import { describe, expect, it } from 'vitest'
import { i18n } from '../i18n'
import { parseUpdateStatus, updateCardModel } from './update'

describe('parseUpdateStatus', () => {
  it('keeps what the shell may send', () => {
    expect(parseUpdateStatus({ state: 'ready', version: '0.3.0' })).toEqual({ state: 'ready', version: '0.3.0' })
    expect(parseUpdateStatus({ state: 'installing', version: '0.3.0' })).toEqual({ state: 'installing', version: '0.3.0' })
  })

  it('shows nothing for anything else, a failure included', () => {
    for (const raw of [undefined, null, 'ready', { state: 'error', message: 'offline' }, { state: 'checking' }, { state: 'ready', version: '<b>1</b>' }]) {
      expect(parseUpdateStatus(raw), JSON.stringify(raw)).toEqual({ state: 'none' })
    }
  })
})

describe('updateCardModel', () => {
  it('is hidden with no update, while checking or downloading, and after a failure (all "none")', () => {
    expect(updateCardModel({ state: 'none' }, false, true)).toEqual({ kind: 'hidden' })
    expect(updateCardModel({ state: 'none' }, true, true)).toEqual({ kind: 'hidden' })
  })

  it('offers the restart and the release page once an update is ready', () => {
    expect(updateCardModel({ state: 'ready', version: '0.3.0' }, false, true)).toEqual({
      kind: 'ready',
      version: '0.3.0',
      notesUrl: 'https://github.com/Puffinnois/aide/releases/tag/v0.3.0',
    })
  })

  it('shows the closing line from the press, before the shell answers, and while it installs', () => {
    expect(updateCardModel({ state: 'ready', version: '0.3.0' }, true, true)).toEqual({ kind: 'installing' })
    expect(updateCardModel({ state: 'installing', version: '0.3.0' }, false, true)).toEqual({ kind: 'installing' })
  })

  it('is hidden where the shell cannot install (a browser)', () => {
    expect(updateCardModel({ state: 'ready', version: '0.3.0' }, false, false)).toEqual({ kind: 'hidden' })
  })
})

describe('the card text', () => {
  it('reads as in the design, in English and in French', () => {
    const en = i18n.getFixedT('en')
    const fr = i18n.getFixedT('fr')
    expect(en('update.ready', { version: '0.3.0' })).toBe('Aide 0.3.0 is ready')
    expect(en('update.detail')).toBe('Downloaded and checked. Installs when you restart; your data stays.')
    expect(en('update.restart')).toBe('Update and restart')
    expect(en('update.closing')).toBe('Closing the importer and the database, then restarting…')
    expect(fr('update.ready', { version: '0.3.0' })).toBe('Aide 0.3.0 est prêt')
    expect(fr('update.restart')).toBe('Mettre à jour et redémarrer')
    // The link's accessible name holds its visible text.
    expect(en('update.notesLabel', { version: '0.3.0' })).toContain(en('update.notes'))
    expect(fr('update.notesLabel', { version: '0.3.0' })).toContain(fr('update.notes'))
  })
})
