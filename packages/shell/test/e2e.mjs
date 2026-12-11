// Drives the built app end to end with Playwright's Electron support.
// Uses the real core and interface when they are built, otherwise the fixtures.
// AIDE_E2E_FAKE_CORE=1 forces the fake core; AIDE_UI_DIR points at another built interface.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

const require = createRequire(import.meta.url)
const shellDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const realCore = join(dirname(require.resolve('@aide/core/package.json')), 'dist', 'main.js')
const realUi = join(dirname(require.resolve('@aide/ui/package.json')), 'dist')

const useRealCore = existsSync(realCore) && !process.env.AIDE_E2E_FAKE_CORE
const uiDir =
  process.env.AIDE_UI_DIR ?? (existsSync(join(realUi, 'index.html')) ? realUi : join(shellDir, 'test', 'fixtures', 'ui'))
const overrides = {
  ...(useRealCore ? {} : { AIDE_CORE_ENTRY: join(shellDir, 'test', 'fixtures', 'fake-core.mjs') }),
  AIDE_UI_DIR: uiDir,
}
console.log(`core: ${useRealCore ? 'real' : 'fake fixture'}; interface: ${uiDir}`)

const dataDir = mkdtempSync(join(tmpdir(), 'aide-e2e-'))
// The real core watches an import folder, by default ~/Aide/Import: never the developer's own.
const importDir = join(dataDir, 'Import')
const homeAideBefore = existsSync(join(homedir(), 'Aide'))
const PASSPHRASE = 'correct horse battery'

async function launch(extraEnv = {}) {
  const env = { ...process.env, ...overrides, AIDE_DATA_DIR: dataDir, AIDE_IMPORT_DIR: importDir, AIDE_DEBUG: '1', ...extraEnv }
  delete env.AIDE_DEV_SERVER_URL
  if (!('AIDE_PASSPHRASE' in extraEnv)) delete env.AIDE_PASSPHRASE
  const app = await electron.launch({ args: [shellDir], cwd: shellDir, env, timeout: 60_000 })
  app.process().stderr?.on('data', (chunk) => {
    for (const line of String(chunk).split('\n')) if (line.includes('[aide-shell]')) console.error(line)
  })
  return app
}

/** Returns the main window once it has loaded the app from the core. */
async function mainWindow(app) {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    const page = app.windows().find((w) => w.url().startsWith('http://127.0.0.1:'))
    if (page) {
      await page.waitForLoadState('load')
      return page
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('The main window did not load the app.')
}

async function checkMainWindow(app) {
  const page = await mainWindow(app)
  const cspViolations = []
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) cspViolations.push(message.text())
  })
  await page.reload()
  assert.equal(await page.title(), 'Aide')
  await page.waitForFunction(() => (document.getElementById('root')?.childNodes.length ?? 0) > 0, null, { timeout: 30_000 })
  assert.deepEqual(cspViolations, [], 'the interface loads without CSP violations')

  const bridge = await page.evaluate(() => window.aide)
  assert.deepEqual(Object.keys(bridge).sort(), ['apiBase', 'appVersion', 'platform', 'token'])
  assert.match(bridge.apiBase, /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.match(bridge.token, /^[0-9a-f]{64}$/)
  assert.ok(!page.url().includes(bridge.token), 'token must not be in the URL')

  const probe = await page.evaluate(async ({ apiBase, token }) => {
    const ok = await fetch(`${apiBase}/v1/status`, { headers: { Authorization: `Bearer ${token}` } })
    const noToken = await fetch(`${apiBase}/v1/status`)
    return {
      status: ok.status,
      body: await ok.json(),
      noTokenStatus: noToken.status,
      nodeGlobals: typeof require !== 'undefined' || typeof process !== 'undefined',
      notification: await Notification.requestPermission(),
    }
  }, bridge)
  assert.equal(probe.status, 200)
  assert.equal(probe.body.name, 'aide-core')
  assert.equal(probe.noTokenStatus, 401)
  assert.equal(probe.nodeGlobals, false, 'the page must not see Node globals')
  assert.equal(probe.notification, 'denied', 'permission requests are denied')

  const inlineBlocked = await page.evaluate(
    () =>
      new Promise((resolve) => {
        document.addEventListener('securitypolicyviolation', () => resolve(true), { once: true })
        const s = document.createElement('script')
        s.textContent = 'window.__inline = 1'
        document.head.append(s)
        setTimeout(() => resolve(window.__inline !== 1), 500)
      }),
  )
  assert.equal(inlineBlocked, true, 'the production CSP blocks inline scripts')

  // Record the hand-off to the system browser without launching one: a real browser
  // inherits the app's output pipes and keeps the test waiting after the app has quit.
  await app.evaluate(({ shell }) => {
    globalThis.__opened = []
    shell.openExternal = async (url) => {
      globalThis.__opened.push(url)
    }
  })
  const windowsBefore = app.windows().length
  await page.evaluate(() => window.open('https://example.invalid/', '_blank'))
  await page.evaluate(() => {
    location.href = 'file:///etc/passwd'
  }).catch(() => {})
  await page.waitForTimeout(500)
  assert.equal(app.windows().length, windowsBefore, 'window.open must not create a window')
  assert.deepEqual(await app.evaluate(() => globalThis.__opened), ['https://example.invalid/'], 'http(s) links go to the system browser, and only those')
  assert.ok(page.url().startsWith(bridge.apiBase), 'navigation away from the app is blocked')

  return bridge
}

async function coreIsDown(apiBase) {
  try {
    await fetch(`${apiBase}/v1/status`, { signal: AbortSignal.timeout(2_000) })
    return false
  } catch {
    return true
  }
}

/** Quits the app, and fails with what was still open if it does not exit. */
async function closeApp(app) {
  let timer
  const stuck = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const open = app.windows().map((w) => w.url())
      if (process.platform === 'linux') {
        console.error(execFileSync('ps', ['-eo', 'pid,ppid,stat,etime,args', '--forest']).toString().split('\n').map((l) => l.slice(0, 200)).join('\n'))
      }
      app.process().kill('SIGKILL')
      reject(new Error(`The app did not exit within 30 s of being asked to quit. Windows still open: ${JSON.stringify(open)}`))
    }, 30_000)
  })
  try {
    await Promise.race([app.close(), stuck])
  } finally {
    clearTimeout(timer)
  }
}

// A hung step must fail the run, not wait for the CI job timeout.
setTimeout(() => {
  console.error('\ne2e timed out after 5 minutes')
  process.exit(1)
}, 300_000).unref()

async function step(name, fn) {
  process.stdout.write(`- ${name} … `)
  await fn()
  console.log('ok')
}

try {
  await step('first run: choose a passphrase in the unlock window, app loads, core answers', async () => {
    const app = await launch()
    const keyPath = await app.evaluate(({ safeStorage }) =>
      safeStorage.isEncryptionAvailable() ? safeStorage.getSelectedStorageBackend?.() ?? 'available' : 'unavailable',
    )
    const keystore = () => JSON.parse(readFileSync(join(dataDir, 'keystore.json'), 'utf8')).kind
    if (keyPath === 'basic_text' || keyPath === 'unavailable') {
      const unlock = await app.firstWindow()
      await unlock.waitForSelector('#confirm-row:not([hidden])')
      await unlock.fill('#passphrase', 'short')
      await unlock.fill('#confirm', 'short')
      await unlock.click('#submit')
      await unlock.waitForFunction(() => document.getElementById('error')?.textContent?.includes('at least'))
      await unlock.fill('#passphrase', PASSPHRASE)
      await unlock.fill('#confirm', PASSPHRASE)
      await unlock.click('#submit')
    }
    const bridge = await checkMainWindow(app)
    console.log(`(keychain backend: ${keyPath}; key path: ${keystore()}) `)
    await closeApp(app)
    assert.ok(await coreIsDown(bridge.apiBase), 'quitting stops the core')
    assert.ok(existsSync(join(dataDir, 'window-state.json')), 'window state is saved')
  })

  const keystoreKind = JSON.parse(readFileSync(join(dataDir, 'keystore.json'), 'utf8')).kind
  if (keystoreKind === 'passphrase') {
    await step('second run: a wrong passphrase is refused and can be retried', async () => {
      const app = await launch()
      const unlock = await app.firstWindow()
      await unlock.waitForSelector('#passphrase')
      assert.equal(await unlock.isHidden('#confirm-row'), true, 'later runs only ask for the passphrase')
      await unlock.fill('#passphrase', 'not the passphrase')
      await unlock.click('#submit')
      await unlock.waitForFunction(() => document.getElementById('error')?.textContent?.includes('does not open'), null, {
        timeout: 30_000,
      })
      await unlock.fill('#passphrase', PASSPHRASE)
      await unlock.click('#submit')
      await checkMainWindow(app)
      await closeApp(app)
    })

    await step('AIDE_PASSPHRASE in the environment skips the prompt', async () => {
      const app = await launch({ AIDE_PASSPHRASE: PASSPHRASE })
      await checkMainWindow(app)
      await closeApp(app)
    })
  } else {
    await step('second run: the stored keychain key opens the data without a prompt', async () => {
      const app = await launch()
      await checkMainWindow(app)
      await closeApp(app)
    })
  }

  await step('secrets never reach disk in clear', async () => {
    for (const file of ['keystore.json', 'window-state.json']) {
      assert.ok(!readFileSync(join(dataDir, file), 'utf8').includes(PASSPHRASE), `${file} holds no passphrase`)
    }
  })
  await step('the import folder is the temporary one, not ~/Aide/Import', async () => {
    if (useRealCore) assert.ok(existsSync(importDir), 'the core created the import folder it was given')
    if (!homeAideBefore) assert.ok(!existsSync(join(homedir(), 'Aide')), 'nothing was created in the home folder')
  })
  console.log('e2e passed')
} finally {
  rmSync(dataDir, { recursive: true, force: true })
}
