// Drives the built app end to end with Playwright's Electron support.
// Uses the real core and interface when they are built, otherwise the fixtures.
// AIDE_E2E_FAKE_CORE=1 forces the fake core; AIDE_UI_DIR points at another built interface.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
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
// Offered as the second folder to watch; never the developer's own Downloads.
const downloadsDir = join(dataDir, 'Downloads')
const homeAideBefore = existsSync(join(homedir(), 'Aide'))
// A second data folder, empty, for the first-launch step: no account, no settings, no key.
const firstRunDir = mkdtempSync(join(tmpdir(), 'aide-e2e-first-'))
const PASSPHRASE = 'correct horse battery'

async function launch(extraEnv = {}) {
  const env = { ...process.env, ...overrides, AIDE_DATA_DIR: dataDir, AIDE_IMPORT_DIR: importDir, AIDE_DOWNLOADS_DIR: downloadsDir, AIDE_DEBUG: '1', ...extraEnv }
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

  const bridge = await page.evaluate(() => Object.fromEntries(Object.entries(window.aide).filter(([, v]) => typeof v !== 'function')))
  assert.deepEqual(Object.keys(bridge).sort(), ['apiBase', 'appVersion', 'platform', 'token'])
  const methods = await page.evaluate(() => Object.keys(window.aide).filter((k) => typeof window.aide[k] === 'function'))
  // Each action takes no path or command from the page: opening the import folder, and the update's
  // status, its subscription and "Update and restart".
  assert.deepEqual(methods.sort(), ['installUpdate', 'onUpdateStatus', 'openImportFolder', 'updateStatus'], 'the bridge offers only its four narrow actions')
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
  // The stage's first "done when" (spec §17, stage 2): from an empty app to a forecast using only a
  // statement file. A fresh data folder; the empty state on Money and Today, not sample data; one
  // OFX statement with a balance dropped on the window; a forecast on Money and on Today.
  if (useRealCore && uiDir === realUi) {
    await step('first launch: empty state, one OFX statement, a forecast on Money and Today', async () => {
      const app = await launch({
        AIDE_DATA_DIR: firstRunDir,
        AIDE_IMPORT_DIR: join(firstRunDir, 'Import'),
        AIDE_DOWNLOADS_DIR: join(firstRunDir, 'Downloads'),
        AIDE_PASSPHRASE: PASSPHRASE,
      })
      const page = await mainWindow(app)
      await page.waitForSelector('.view', { timeout: 30_000 })
      await page.waitForSelector('.today-start', { timeout: 30_000 })
      await page.getByRole('button', { name: 'Money' }).first().click()
      await page.getByRole('heading', { name: 'Import your first statement' }).waitFor({ timeout: 30_000 })
      assert.equal(await page.locator('.sample-pill').count(), 0, 'no sample data on first launch')

      const bytes = [...Buffer.from(inventedOfx(), 'latin1')]
      await page.evaluate((data) => {
        const dt = new DataTransfer()
        dt.items.add(new File([new Uint8Array(data)], 'releve-fictif.ofx', { type: 'application/x-ofx' }))
        window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true }))
        window.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }))
        window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
      }, bytes)
      await page.waitForSelector('.import-done', { timeout: 30_000 })
      await page.locator('.import-done button.primary').click()
      await page.waitForSelector('.ui-modal', { state: 'detached', timeout: 5_000 })

      await page.waitForSelector('.forecast-card .forecast-chart svg', { timeout: 30_000 })
      assert.match(await page.locator('.money').innerText(), /Current account ••• 4417/, 'the account has its default label')
      assert.equal(await page.locator('.sample-pill').count(), 0, 'live data is not labelled sample')
      await page.getByRole('button', { name: 'Today' }).first().click()
      await page.waitForSelector('.today-balance .forecast-chart svg', { timeout: 30_000 })
      await closeApp(app)
    })
  }

  // The import flow on the real core and interface (design: stage-2/Import.dc.html): a CSV in a
  // layout no shipped profile reads is dropped on the window, its columns confirmed, the currency
  // given, and its transactions appear on Money. Invented data.
  if (useRealCore && uiDir === realUi) {
    await step('import: drop a CSV that needs a profile, confirm it, see the transactions', async () => {
      const app = await launch(keystoreKind === 'passphrase' ? { AIDE_PASSPHRASE: PASSPHRASE } : {})
      const page = await mainWindow(app)
      await page.waitForSelector('.view', { timeout: 30_000 })
      await page.getByRole('button', { name: 'Money' }).first().click()
      // An app with no account shows the first-launch screen, one with accounts the Money header;
      // the drop works on either.
      await page.waitForSelector('.empty-money, .money-head-actions button')

      const csv = [
        'Date opération;Libellé;Débit;Crédit;Référence',
        '02/11/2026;PRLV SEPA STREAMFLIX EU;13,49;;NX88201',
        '03/11/2026;CB MONOPRIX 0311 PARIS;52,10;;CB0311A',
        '04/11/2026;VIR ATELIER NORD SALAIRE;;2 640,00;VR55120',
        '05/11/2026;PRLV SEPA AEGIS ASSURANCE;46,20;;AG10771',
        '',
      ].join('\r\n')
      const bytes = [...Buffer.from(csv, 'latin1')]
      await page.evaluate((data) => {
        const dt = new DataTransfer()
        dt.items.add(new File([new Uint8Array(data)], 'releve-novembre.csv', { type: 'text/csv' }))
        window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true }))
        window.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }))
        window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
      }, bytes)

      await page.waitForSelector('.column-check', { timeout: 30_000 })
      assert.match(await page.locator('.ui-dialog').innerText(), /Check how to read this file/)
      assert.equal(await page.locator('.column-check .import-role').count(), 5, 'a role picker per column')
      await page.locator('.column-check .import-actions button.primary').click()
      // The file names no currency: the core asks for one (the display currency is offered).
      await page.waitForSelector('.import-input', { timeout: 30_000 })
      await page.locator('.import-input button[type=submit]').click()
      await page.waitForSelector('.import-done', { timeout: 30_000 })
      assert.equal(await page.locator('.import-count-value').first().innerText(), '4', 'four new transactions')
      await page.locator('.import-done button.primary').click()
      await page.waitForFunction(() => document.querySelector('.money')?.textContent?.includes('STREAMFLIX'), null, { timeout: 30_000 })
      await page.waitForSelector('.ui-modal', { state: 'detached', timeout: 5_000 }) // the dialog closes

      // "Open the import folder" opens the core's import folder, whatever the page asks.
      await app.evaluate(({ shell }) => {
        globalThis.__openedPaths = []
        shell.openPath = async (path) => {
          globalThis.__openedPaths.push(path)
          return ''
        }
      })
      assert.equal(await page.evaluate(() => window.aide.openImportFolder('/etc')), true)
      assert.deepEqual((await app.evaluate(() => globalThis.__openedPaths)).map((p) => realpathSync(p)), [realpathSync(importDir)])
      await closeApp(app)
    })
  }

  await step('the import folder is the temporary one, not ~/Aide/Import', async () => {
    if (useRealCore) assert.ok(existsSync(importDir), 'the core created the import folder it was given')
    if (!homeAideBefore) assert.ok(!existsSync(join(homedir(), 'Aide')), 'nothing was created in the home folder')
  })
  console.log('e2e passed')
} finally {
  rmSync(dataDir, { recursive: true, force: true })
  rmSync(firstRunDir, { recursive: true, force: true })
}

/**
 * An invented OFX statement with a balance: about three months of a current account ending
 * yesterday, so a forecast follows from it whatever the day the test runs.
 */
function inventedOfx(now = new Date()) {
  const day = (offset) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)
    return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  }
  const rows = []
  for (let m = 3; m >= 1; m--) {
    const base = -30 * m
    rows.push([base + 1, '-1150.00', 'PRLV LOYER FONCIA FICTIVE'])
    rows.push([base + 3, '-13.49', 'PRLV STREAMFLIX FICTIF'])
    rows.push([base + 12, '-19.99', 'PRLV TELEPHONE FICTIF'])
    rows.push([base + 25, '2640.00', 'VIR SALAIRE ATELIER NORD FICTIF'])
    for (const w of [2, 9, 16, 23]) rows.push([base + w, `-${(48 + w).toFixed(2)}`, 'CB SUPERMARCHE FICTIF'])
  }
  rows.push([-2, '-1150.00', 'PRLV LOYER FONCIA FICTIVE'])
  rows.push([-1, '-38.72', 'CB SUPERMARCHE FICTIF'])
  const trns = rows
    .filter(([o]) => o < 0)
    .sort((a, b) => a[0] - b[0])
    .map(([o, amt, name], i) => `<STMTTRN>\n<TRNTYPE>${amt.startsWith('-') ? 'DEBIT' : 'CREDIT'}\n<DTPOSTED>${day(o)}\n<TRNAMT>${amt}\n<FITID>FICT${day(o)}${String(i).padStart(3, '0')}\n<NAME>${name}\n</STMTTRN>`)
    .join('\n')
  return `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX>
<SIGNONMSGSRSV1>
<SONRS>
<STATUS>
<CODE>0
<SEVERITY>INFO
</STATUS>
<DTSERVER>${day(0)}083000
<LANGUAGE>FRA
<FI>
<ORG>Banque Fictive
<FID>99999
</FI>
</SONRS>
</SIGNONMSGSRSV1>
<BANKMSGSRSV1>
<STMTTRNRS>
<TRNUID>${day(0)}083000
<STATUS>
<CODE>0
<SEVERITY>INFO
</STATUS>
<STMTRS>
<CURDEF>EUR
<BANKACCTFROM>
<BANKID>99999
<BRANCHID>00001
<ACCTID>00000994417
<ACCTTYPE>CHECKING
</BANKACCTFROM>
<BANKTRANLIST>
<DTSTART>${day(-90)}
<DTEND>${day(-1)}
${trns}
</BANKTRANLIST>
<LEDGERBAL>
<BALAMT>2941.18
<DTASOF>${day(-1)}
</LEDGERBAL>
</STMTRS>
</STMTTRNRS>
</BANKMSGSRSV1>
</OFX>
`
}

