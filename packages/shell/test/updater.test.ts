import type { UpdateStatus } from '@aide/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHECK_INTERVAL_MS, FIRST_RETRY_MS, publicStatus, startUpdater, type Updater, type UpdaterLike } from '../src/updater.js'

type Listener = (payload: never) => void

interface Options {
  enabled?: boolean
  /** What each checkForUpdates call does, in order; the last one repeats. */
  checks?: ('ok' | 'reject' | 'inactive')[]
  /** Resolves beforeInstall only when the test says so. */
  slowStop?: boolean
}

function harness({ enabled = true, checks = ['ok'], slowStop = false }: Options = {}) {
  const listeners = new Map<string, Listener>()
  const statuses: UpdateStatus[] = []
  const logs: string[] = []
  const events: string[] = []
  const installs: [boolean | undefined, boolean | undefined][] = []
  let checkCount = 0
  let loads = 0
  let releaseStop: () => void = () => {}

  const fake: UpdaterLike = {
    // electron-updater's own defaults, which startUpdater must change.
    autoDownload: false,
    autoInstallOnAppQuit: true,
    checkForUpdates() {
      const kind = checks[Math.min(checkCount, checks.length - 1)]
      checkCount++
      events.push('check')
      if (kind === 'reject') return Promise.reject(new Error('net::ERR_INTERNET_DISCONNECTED'))
      return Promise.resolve(kind === 'inactive' ? null : { updateInfo: {} })
    },
    quitAndInstall(isSilent, isForceRunAfter) {
      events.push('quitAndInstall')
      installs.push([isSilent, isForceRunAfter])
    },
    on(event: string, listener: Listener) {
      listeners.set(event, listener)
      return fake
    },
  }
  let failedInstalls = 0
  const updater: Updater = startUpdater({
    enabled,
    load: async () => {
      loads++
      return fake
    },
    onStatus: (s) => statuses.push(s),
    log: (m) => logs.push(m),
    beforeInstall: async () => {
      events.push('stop core: start')
      if (slowStop) await new Promise<void>((resolve) => (releaseStop = resolve))
      events.push('stop core: done')
    },
    onInstallFailed: () => failedInstalls++,
  })
  return {
    updater,
    fake,
    statuses,
    logs,
    events,
    installs,
    checks: () => checkCount,
    loads: () => loads,
    failedInstalls: () => failedInstalls,
    releaseStop: () => releaseStop(),
    emit: (event: string, payload?: unknown) => listeners.get(event)?.(payload as never),
  }
}

/** Lets the load promise and a check's promise settle. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('the updater', () => {
  it('checks at launch, then every four hours, with download on and install-on-quit off', async () => {
    const h = harness()
    await settle()
    expect(h.checks()).toBe(1)
    expect(h.fake.autoDownload).toBe(true)
    expect(h.fake.autoInstallOnAppQuit).toBe(false)
    expect(h.updater.state()).toEqual({ state: 'checking' })
    h.emit('update-not-available', { version: '0.1.0' })
    expect(h.updater.state()).toEqual({ state: 'idle' })

    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS - 1)
    expect(h.checks()).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(h.checks()).toBe(2)
    h.emit('update-not-available', { version: '0.1.0' })
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS)
    expect(h.checks()).toBe(3)
    // Nothing of this reaches the interface.
    expect(h.statuses).toEqual([])
    h.updater.dispose()
  })

  it('loads nothing and checks nothing when not enabled (development, self-test, unpackaged)', async () => {
    const h = harness({ enabled: false })
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS * 3)
    expect(h.loads()).toBe(0)
    expect(h.checks()).toBe(0)
    expect(h.updater.status()).toEqual({ state: 'none' })
    expect(await h.updater.installUpdate()).toBe(false)
    expect(h.events).toEqual([])
  })

  it('is ready only after update-downloaded, and shows nothing while checking or downloading', async () => {
    const h = harness()
    await settle()
    h.emit('update-available', { version: '0.2.0' })
    expect(h.updater.state()).toEqual({ state: 'downloading', version: '0.2.0' })
    expect(h.updater.status()).toEqual({ state: 'none' })
    expect(h.statuses).toEqual([])

    h.emit('update-downloaded', { version: '0.2.0' })
    expect(h.updater.state()).toEqual({ state: 'ready', version: '0.2.0' })
    expect(h.statuses).toEqual([{ state: 'ready', version: '0.2.0' }])

    // Ready until the user restarts: no more checks, and a later failure does not take it away.
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS * 2)
    expect(h.checks()).toBe(1)
    h.emit('error', new Error('rate limited'))
    expect(h.updater.status()).toEqual({ state: 'ready', version: '0.2.0' })
    expect(h.statuses).toHaveLength(1)
    h.updater.dispose()
  })

  it('logs a failed check, retries it sooner, backing off, and never tells the interface', async () => {
    const h = harness({ checks: ['reject', 'reject', 'reject', 'reject', 'reject', 'ok'] })
    await settle()
    // The check's rejection and its 'error' event are one failure.
    h.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'))
    expect(h.updater.state()).toMatchObject({ state: 'error' })
    expect(h.logs).toHaveLength(1)
    expect(h.logs[0]).toMatch(/update check failed \(1 in a row\), next try in 30 min: net::ERR_INTERNET_DISCONNECTED/)

    const at = [FIRST_RETRY_MS, FIRST_RETRY_MS * 2, FIRST_RETRY_MS * 4, CHECK_INTERVAL_MS, CHECK_INTERVAL_MS]
    for (const [i, wait] of at.entries()) {
      await vi.advanceTimersByTimeAsync(wait - 1)
      expect(h.checks(), `before retry ${i + 1}`).toBe(i + 1)
      await vi.advanceTimersByTimeAsync(1)
      expect(h.checks(), `retry ${i + 1}`).toBe(i + 2)
    }
    expect(h.logs.map((l) => /next try in (\d+) min/.exec(l)?.[1])).toEqual(['30', '60', '120', '240', '240'])

    // The sixth check works: the update downloads and only then shows.
    h.emit('update-available', { version: '0.2.0' })
    h.emit('update-downloaded', { version: '0.2.0' })
    expect(h.statuses).toEqual([{ state: 'ready', version: '0.2.0' }])
    h.updater.dispose()
  })

  it('treats a failed download like a failed check', async () => {
    const h = harness()
    await settle()
    h.emit('update-available', { version: '0.2.0' })
    h.emit('error', new Error('sha512 checksum mismatch'))
    expect(h.updater.state()).toEqual({ state: 'error', message: 'sha512 checksum mismatch' })
    expect(h.statuses).toEqual([])
    await vi.advanceTimersByTimeAsync(FIRST_RETRY_MS)
    expect(h.checks()).toBe(2)
    h.updater.dispose()
  })

  it('goes back to idle when electron-updater is inactive (no app-update.yml)', async () => {
    const h = harness({ checks: ['inactive'] })
    await settle()
    expect(h.updater.state()).toEqual({ state: 'idle' })
    h.updater.dispose()
  })

  it('refuses installUpdate before an update is ready', async () => {
    const h = harness()
    await settle()
    expect(await h.updater.installUpdate()).toBe(false)
    h.emit('update-available', { version: '0.2.0' })
    expect(await h.updater.installUpdate()).toBe(false)
    h.emit('error', new Error('offline'))
    expect(await h.updater.installUpdate()).toBe(false)
    expect(h.events).not.toContain('quitAndInstall')
    expect(h.events).not.toContain('stop core: start')
    h.updater.dispose()
  })

  it('stops the core, waits for it, then calls quitAndInstall once, silently and restarting', async () => {
    const h = harness({ slowStop: true })
    await settle()
    h.emit('update-available', { version: '0.2.0' })
    h.emit('update-downloaded', { version: '0.2.0' })

    const installing = h.updater.installUpdate()
    expect(h.statuses.at(-1)).toEqual({ state: 'installing', version: '0.2.0' })
    await settle()
    // The core is still stopping: the installer must not start yet.
    expect(h.events).toEqual(['check', 'stop core: start'])
    h.releaseStop()
    expect(await installing).toBe(true)
    expect(h.events).toEqual(['check', 'stop core: start', 'stop core: done', 'quitAndInstall'])
    expect(h.installs).toEqual([[true, true]])

    // A second press while installing does nothing.
    expect(await h.updater.installUpdate()).toBe(false)
    expect(h.installs).toHaveLength(1)
    // And no check runs meanwhile.
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS)
    expect(h.checks()).toBe(1)
  })

  it('starts the app again when the installer fails to start after the core stopped', async () => {
    const h = harness()
    await settle()
    h.emit('update-available', { version: '0.2.0' })
    h.emit('update-downloaded', { version: '0.2.0' })
    await h.updater.installUpdate()
    h.emit('error', new Error('spawn EACCES'))
    expect(h.failedInstalls()).toBe(1)
    expect(h.logs.at(-1)).toMatch(/installer did not start: spawn EACCES/)
  })

  it('never installs by itself: no quitAndInstall without installUpdate', async () => {
    const h = harness()
    await settle()
    h.emit('update-available', { version: '0.2.0' })
    h.emit('update-downloaded', { version: '0.2.0' })
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS * 10)
    expect(h.installs).toEqual([])
    h.updater.dispose()
  })
})

describe('publicStatus', () => {
  it('shows only ready and installing', () => {
    expect(publicStatus({ state: 'idle' })).toEqual({ state: 'none' })
    expect(publicStatus({ state: 'checking' })).toEqual({ state: 'none' })
    expect(publicStatus({ state: 'downloading', version: '0.2.0' })).toEqual({ state: 'none' })
    expect(publicStatus({ state: 'error', message: 'offline' })).toEqual({ state: 'none' })
    expect(publicStatus({ state: 'ready', version: '0.2.0' })).toEqual({ state: 'ready', version: '0.2.0' })
    expect(publicStatus({ state: 'installing', version: '0.2.0' })).toEqual({ state: 'installing', version: '0.2.0' })
  })
})
