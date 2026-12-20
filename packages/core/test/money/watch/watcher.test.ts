// The watched folders, end to end: a running core with short intervals, files written into a
// temporary folder, and the API to see what happened.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { appendFile, rename, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import {
  BankProfileListSchema,
  CsvPreviewResultSchema,
  ImportResultSchema,
  ImportRunPageSchema,
  ImportSettingsSchema,
  ROUTES,
  routePath,
  TransactionPageSchema,
  WatchStatusSchema,
  type CoreEvent,
  type ImportResult,
  type WatchStatus,
} from '@aide/shared'
import { describe, expect, it } from 'vitest'
import type { CoreOptions } from '../../../src/index.js'
import { link, randomKey } from '../../helpers.js'
import { apiCore, openEvents, sixMonthsOfx, tempDir } from '../api/helpers.js'
import { unknownCsv } from '../import/helpers.js'

const TIMING = { settleMs: 120, rescanMs: 400, debounceMs: 10, busyRetryMs: 10 }
// Every wait is on the condition the assertion needs; these bounds only stop a broken test. They
// are generous because a loaded CI machine can be slow to start a core, never to make a pass.
const WAIT_MS = 15_000
const TEST_MS = 60_000
const fixture = (...parts: string[]) => readFileSync(join(import.meta.dirname, '..', '..', 'fixtures', ...parts))

async function waitFor<T>(what: string, fn: () => Promise<T | undefined> | T | undefined, timeoutMs = WAIT_MS): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await fn()
    if (value !== undefined && value !== false) return value
    if (Date.now() > deadline) expect.fail(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function watchedCore(options: Partial<CoreOptions> = {}) {
  const folder = options.importFolder ?? join(tempDir(), 'Import')
  const logs: string[] = []
  const core = await apiCore({ importFolder: folder, watch: TIMING, log: (line) => logs.push(line), ...options })
  const runs = async () => (await core.get(`${ROUTES.imports}?limit=1000`, ImportRunPageSchema)).items
  const status = () => core.get(ROUTES.watch, WatchStatusSchema)
  const transactions = async () => (await core.get(ROUTES.transactions, TransactionPageSchema)).total
  const listing = (sub = '') => (existsSync(join(folder, sub)) ? readdirSync(join(folder, sub)).sort() : [])
  return { ...core, folder, logs, runs, status, transactions, listing }
}

const CSV_ROWS = [
  { date: '2026-11-02', label: 'CB BOULANGERIE FICTIVE', amount: '-4,20' },
  { date: '2026-11-05', label: 'VIR EMPLOYEUR EXEMPLE', amount: '2150,00' },
]

describe('the import folder', { timeout: TEST_MS }, () => {
  it('creates the folder, imports a dropped file and moves it to Imported/', async () => {
    const core = await watchedCore()
    await waitFor('the folder', () => existsSync(core.folder))
    expect((await core.status()).folders).toEqual([{ role: 'import', path: core.folder, state: 'watching', error: null, ignored: 0 }])
    const events = await openEvents(core.port, core.token)
    writeFileSync(join(core.folder, 'releve.ofx'), sixMonthsOfx())
    await waitFor('the move', () => core.listing(IMPORTED_SUB).includes('releve.ofx'))
    expect(core.listing()).toEqual(['Imported'])
    expect(await core.transactions()).toBe(30)
    const finished = await events.until((e) => e.type === 'import.finished')
    expect(finished).toMatchObject({ import: { source: 'watched-folder', filename: 'releve.ofx', status: 'imported', newCount: 30 } })
    expect((await core.runs())[0]).toMatchObject({ source: 'watched-folder', filename: 'releve.ofx' })
    events.ws.close()
  })

  it('picks up files already there at start', async () => {
    const folder = join(tempDir(), 'Import')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'waiting.ofx'), sixMonthsOfx())
    const core = await watchedCore({ importFolder: folder })
    await waitFor('the import', async () => (await core.transactions()) === 30)
    await waitFor('the move', () => core.listing(IMPORTED_SUB).includes('waiting.ofx'))
  })

  it('does not read a file while it is still being written', async () => {
    // The pause between the two writes (60 ms) must stay well under settleMs: a 1 s settle leaves
    // a margin of over 900 ms for a slow machine, the only wall-clock margin in this file.
    const core = await watchedCore({ watch: { ...TIMING, settleMs: 1000 } })
    await waitFor('the folder', () => existsSync(core.folder))
    const bytes = sixMonthsOfx()
    const half = Math.floor(bytes.length / 2)
    const file = join(core.folder, 'slow.ofx')
    await writeFile(file, bytes.subarray(0, half))
    await sleep(60)
    await appendFile(file, bytes.subarray(half))
    await waitFor('the move', () => core.listing(IMPORTED_SUB).includes('slow.ofx'))
    const runs = await core.runs()
    expect(runs.map((r) => [r.status, r.newCount])).toEqual([['succeeded', 30]])
  })

  it('ignores temporary names until the browser renames the file', async () => {
    const core = await watchedCore()
    await waitFor('the folder', () => existsSync(core.folder))
    const temp = join(core.folder, 'releve.ofx.crdownload')
    writeFileSync(temp, sixMonthsOfx())
    writeFileSync(join(core.folder, '.hidden.ofx'), sixMonthsOfx())
    writeFileSync(join(core.folder, 'empty.ofx'), '')
    await sleep(TIMING.settleMs * 3)
    expect(await core.runs()).toEqual([])
    await rename(temp, join(core.folder, 'releve.ofx'))
    await waitFor('the move', () => core.listing(IMPORTED_SUB).includes('releve.ofx'))
    expect(core.listing()).toEqual(['.hidden.ofx', 'Imported', 'empty.ofx'])
    // The empty placeholder is read once it has content.
    writeFileSync(join(core.folder, 'empty.ofx'), sixMonthsOfx({ acctId: '555' }))
    await waitFor('the second move', () => core.listing(IMPORTED_SUB).includes('empty.ofx'))
  })

  it('moves a broken statement to Failed/ with the reason beside it, and nothing of its content', async () => {
    const core = await watchedCore()
    await waitFor('the folder', () => existsSync(core.folder))
    writeFileSync(join(core.folder, 'broken.ofx'), 'SECRET-WORD this is not a statement\n')
    // The final state the assertions need: both files, the reason written before the file is moved.
    await waitFor('the move', () => core.listing(FAILED_SUB).includes('broken.ofx'))
    expect(core.listing(FAILED_SUB)).toEqual(['broken.ofx', 'broken.ofx.reason.txt'])
    const reason = readFileSync(join(core.folder, FAILED_SUB, 'broken.ofx.reason.txt'), 'utf8')
    expect(reason).toMatch(/Code: [a-z-]+/)
    expect(reason).not.toContain('SECRET-WORD')
    expect((await core.runs())[0]).toMatchObject({ status: 'failed' })
    expect(core.logs.join('\n')).not.toContain('SECRET-WORD')
    expect(core.logs.join('\n')).not.toContain('broken.ofx')
  })

  it('leaves every file that is not a statement exactly where it is, and counts it', async () => {
    const core = await watchedCore()
    await waitFor('the folder', () => existsSync(core.folder))
    const others: Record<string, string | Uint8Array> = {
      'facture.pdf': '%PDF-1.4 invented\n',
      'photo.jpg': new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
      'lettre.docx': new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]),
      'notes.txt': 'a shopping list, nothing more\n',
      'contacts.csv': 'name,age\nalice,3\nbob,4\n',
      'config.xml': '<?xml version="1.0"?><settings><a>1</a></settings>\n',
    }
    for (const [name, content] of Object.entries(others)) writeFileSync(join(core.folder, name), content)
    writeFileSync(join(core.folder, 'releve.ofx'), sixMonthsOfx())
    await waitFor('the statement moved', () => core.listing(IMPORTED_SUB).includes('releve.ofx'))
    await waitFor('every file looked at', async () => (await core.status()).folders[0]?.ignored === 6)
    await sleep(TIMING.rescanMs + TIMING.settleMs)
    expect(core.listing()).toEqual(['Imported', ...Object.keys(others)].sort())
    expect(core.listing(FAILED_SUB)).toEqual([])
    expect((await core.runs()).map((r) => r.filename)).toEqual(['releve.ofx'])
    for (const [name, content] of Object.entries(others)) expect(readFileSync(join(core.folder, name))).toEqual(Buffer.from(content))
  })

  it('imports the same file dropped twice once, and keeps both copies without overwriting', async () => {
    const core = await watchedCore()
    await waitFor('the folder', () => existsSync(core.folder))
    writeFileSync(join(core.folder, 'releve.ofx'), sixMonthsOfx())
    await waitFor('the first move', () => core.listing(IMPORTED_SUB).includes('releve.ofx'))
    writeFileSync(join(core.folder, 'releve.ofx'), sixMonthsOfx())
    await waitFor('the second move', () => core.listing(IMPORTED_SUB).includes('releve (2).ofx'))
    expect(core.listing(IMPORTED_SUB)).toEqual(['releve (2).ofx', 'releve.ofx'])
    expect(await core.transactions()).toBe(30)
    expect((await core.runs()).map((r) => r.newCount)).toEqual([0, 30])
  })

  it('leaves a CSV that needs a profile in place, then imports it once the profile is confirmed', async () => {
    const core = await watchedCore()
    await waitFor('the folder', () => existsSync(core.folder))
    const events = await openEvents(core.port, core.token)
    writeFileSync(join(core.folder, 'export.csv'), unknownCsv(CSV_ROWS))
    const waiting = await waitFor('the waiting file', async () => (await core.status()).waiting[0])
    expect(waiting).toMatchObject({ role: 'import', name: 'export.csv', result: { status: 'needs-profile' } })
    // Announced by the watcher's status, with the id to answer it with; not as a finished import.
    const announced = await events.until((e) => e.type === 'watch.changed' && e.watch.waiting.length === 1)
    expect(announced).toMatchObject({ watch: { waiting: [{ id: waiting.id }] } })
    expect(events.types()).not.toContain('import.finished')

    // Not read again on every rescan.
    await sleep(TIMING.rescanMs * 2)
    expect((await core.runs()).length).toBe(1)
    expect(core.listing()).toEqual(['export.csv'])

    const result = waiting.result as Extract<ImportResult, { status: 'needs-profile' }>
    const answer = await core.call('POST', routePath(ROUTES.watchWaitingImport, { id: waiting.id }), { profile: { profile: result.inference.profile, name: 'Ma banque' }, currency: 'EUR' })
    const imported = await core.json(answer, 200, ImportResultSchema)
    expect(imported.status).toBe('imported')
    expect(core.listing(IMPORTED_SUB)).toEqual(['export.csv'])
    expect((await core.status()).waiting).toEqual([])
    expect(await core.transactions()).toBe(2)
    expect(await errorStatus(core.call('POST', routePath(ROUTES.watchWaitingImport, { id: waiting.id }), {}))).toBe(404)
    events.ws.close()
  })

  it('previews a waiting CSV with an edited profile without importing, moving or recording anything', async () => {
    const core = await watchedCore()
    await waitFor('the folder', () => existsSync(core.folder))
    writeFileSync(join(core.folder, 'export.csv'), unknownCsv(CSV_ROWS))
    const waiting = await waitFor('the waiting file', async () => (await core.status()).waiting[0])
    const proposal = (waiting.result as Extract<ImportResult, { status: 'needs-profile' }>).inference.profile
    const before = await core.status()
    const runsBefore = await core.runs()

    const profile = { ...proposal, amount: { kind: 'signed' as const, column: 'Valeur', expenses: 'positive' as const } }
    const preview = routePath(ROUTES.watchWaitingPreview, { id: waiting.id })
    const read = await core.json(await core.call('POST', preview, { profile, currency: 'EUR' }), 200, CsvPreviewResultSchema)
    expect(read).toMatchObject({ status: 'preview', preview: { currency: 'EUR', readableRows: 2, inMinor: 420, outMinor: -215000 } })

    // Still waiting, in place, with the one needs-profile run the watcher wrote; nothing else.
    expect(core.listing()).toEqual(['export.csv'])
    expect(await core.status()).toEqual(before)
    expect(await core.runs()).toEqual(runsBefore)
    expect(await core.transactions()).toBe(0)
    expect((await core.get(`${ROUTES.bankProfiles}?origin=user`, BankProfileListSchema)).items).toEqual([])

    expect(await errorStatus(core.call('POST', preview, { profile: { ...profile, columns: {} } }))).toBe(400)
    // The file changed since it was read: refused, and looked at again as a new file.
    writeFileSync(join(core.folder, 'export.csv'), unknownCsv([...CSV_ROWS, { date: '2026-11-20', label: 'PRLV LOYER RESIDENCE', amount: '-750,00' }]))
    expect(await errorStatus(core.call('POST', preview, { profile }))).toBe(409)
    expect(await errorStatus(core.call('POST', preview, { profile }))).toBe(404)
  })

  it('imports a waiting file by itself when the same bytes are confirmed through an upload, and others of its layout too', async () => {
    const core = await watchedCore()
    await waitFor('the folder', () => existsSync(core.folder))
    const file = unknownCsv(CSV_ROWS)
    const other = unknownCsv([...CSV_ROWS, { date: '2026-11-20', label: 'PRLV LOYER RESIDENCE', amount: '-750,00' }])
    writeFileSync(join(core.folder, 'export.csv'), file)
    writeFileSync(join(core.folder, 'export-2.csv'), other)
    await waitFor('two waiting files', async () => (await core.status()).waiting.length === 2)

    const first = await core.json(await core.upload(file, { filename: 'export.csv' }), 200, ImportResultSchema)
    expect(first.status).toBe('needs-profile')
    const proposal = (first as Extract<ImportResult, { status: 'needs-profile' }>).inference.profile
    const confirmed = await core.json(await core.upload(file, { answers: { profile: { profile: proposal }, currency: 'EUR' } }), 200, ImportResultSchema)
    expect(confirmed.status).toBe('imported')

    await waitFor('both moved', () => core.listing(IMPORTED_SUB).length === 2)
    expect(core.listing()).toEqual(['Imported'])
    expect((await core.status()).waiting).toEqual([])
    expect(await core.transactions()).toBe(3)
  })

  it('leaves a QIF file that needs its currency in place until it is answered', async () => {
    const core = await watchedCore()
    await waitFor('the folder', () => existsSync(core.folder))
    writeFileSync(join(core.folder, 'compte.qif'), fixture('qif', 'fr-day-first-1252.qif'))
    const waiting = await waitFor('the waiting file', async () => (await core.status()).waiting[0])
    expect(waiting.result).toMatchObject({ status: 'needs-input', format: 'qif' })
    expect(await core.runs()).toEqual([])
    const res = await core.call('POST', routePath(ROUTES.watchWaitingImport, { id: waiting.id }), { currency: 'EUR', newAccount: { name: 'Compte QIF' } })
    expect((await core.json(res, 200, ImportResultSchema)).status).toBe('imported')
    expect(core.listing(IMPORTED_SUB)).toEqual(['compte.qif'])
  })

  it('lists waiting files again after a restart without writing a run or announcing an import', async () => {
    const dataDir = tempDir()
    const dbKey = randomKey()
    const folder = join(tempDir(), 'Import')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'export.csv'), unknownCsv(CSV_ROWS))
    writeFileSync(join(folder, 'compte.qif'), fixture('qif', 'fr-day-first-1252.qif'))
    const first = await watchedCore({ dataDir, dbKey, importFolder: folder })
    await waitFor('two waiting files', async () => (await first.status()).waiting.length === 2)
    const runsBefore = await first.runs()
    expect(runsBefore.map((r) => r.status)).toEqual(['needs-profile'])
    await first.close()

    const second = await watchedCore({ dataDir, dbKey, importFolder: folder, watch: { ...TIMING, settleMs: 300 } })
    const events = await openEvents(second.port, second.token)
    const waiting = await waitFor('two waiting files again', async () => {
      const w = (await second.status()).waiting
      return w.length === 2 ? w : undefined
    })
    expect(waiting.map((w) => w.result.status).sort()).toEqual(['needs-input', 'needs-profile'])
    await sleep(TIMING.rescanMs)
    await events.flush(second)
    expect((await second.runs()).map((r) => r.id)).toEqual(runsBefore.map((r) => r.id))
    expect(events.types().filter((t) => t !== 'hello' && t !== 'watch.changed')).toEqual([])
    events.ws.close()

    // A profile saved since: the file is imported this time, not just listed.
    const proposal = (waiting.find((w) => w.result.status === 'needs-profile')!.result as Extract<ImportResult, { status: 'needs-profile' }>).inference.profile
    const other = unknownCsv([{ date: '2026-10-02', label: 'CB AUTRE', amount: '-1,00' }])
    await second.upload(other, { answers: { profile: { profile: proposal }, currency: 'EUR' } })
    await waitFor('the csv imported', () => second.listing(IMPORTED_SUB).includes('export.csv'))
  })

  it('recreates the folder when it is deleted while watched', async () => {
    const core = await watchedCore()
    await waitFor('the folder', () => existsSync(core.folder))
    rmSync(core.folder, { recursive: true, force: true })
    await waitFor('the folder again', () => existsSync(core.folder))
    writeFileSync(join(core.folder, 'releve.ofx'), sixMonthsOfx())
    await waitFor('the move', () => core.listing(IMPORTED_SUB).includes('releve.ofx'))
    expect((await core.status()).state).toBe('watching')
  })

  it('never follows a symbolic link', async () => {
    const core = await watchedCore()
    await waitFor('the folder', () => existsSync(core.folder))
    const outside = join(tempDir(), 'outside.ofx')
    writeFileSync(outside, sixMonthsOfx())
    if (!link(outside, join(core.folder, 'link.ofx'), 'file')) return
    await sleep(TIMING.settleMs * 3)
    expect(await core.runs()).toEqual([])
    expect(core.listing()).toEqual(['link.ofx'])
    expect(existsSync(outside)).toBe(true)
  })

  it('moves to a new folder when the setting changes', async () => {
    const core = await watchedCore()
    await waitFor('the folder', () => existsSync(core.folder))
    const next = join(tempDir(), 'Nouveau')
    const settings = await core.send('PATCH', ROUTES.importSettings, { folder: next }, ImportSettingsSchema)
    expect(settings.folder).toBe(next)
    await waitFor('the new folder watched', async () => (await core.status()).folders[0]?.path === next)
    writeFileSync(join(next, 'releve.ofx'), sixMonthsOfx())
    await waitFor('the move', () => existsSync(join(next, IMPORTED_SUB, 'releve.ofx')))
    writeFileSync(join(core.folder, 'ancien.ofx'), sixMonthsOfx({ acctId: '42' }))
    await sleep(TIMING.settleMs * 3)
    expect(core.listing()).toContain('ancien.ofx')

    const off = await core.send('PATCH', ROUTES.importSettings, { watch: false }, ImportSettingsSchema)
    expect(off.watch).toBe(false)
    expect((await core.status()).state).toBe('off')
  })

  it('stops cleanly in the middle of a batch', async () => {
    const core = await watchedCore()
    await waitFor('the folder', () => existsSync(core.folder))
    const events = await openEvents(core.port, core.token)
    for (let i = 0; i < 6; i++) writeFileSync(join(core.folder, `releve-${i}.ofx`), sixMonthsOfx({ acctId: `70${i}` }))
    await events.until((e) => e.type === 'import.finished')
    await core.close()
    await sleep(TIMING.settleMs * 2)
    expect(core.logs.filter((l) => /failed|could not/.test(l))).toEqual([])
  })
})

describe('the second folder', { timeout: TEST_MS }, () => {
  it('imports statements in place, ignores everything else, and does not import them again after a restart', async () => {
    const dataDir = tempDir()
    const dbKey = randomKey()
    const downloads = tempDir()
    const importFolder = join(tempDir(), 'Import')
    writeFileSync(join(downloads, 'releve.ofx'), sixMonthsOfx())
    writeFileSync(join(downloads, 'random.csv'), 'name,age\nalice,3\nbob,4\n')
    writeFileSync(join(downloads, 'notes.txt'), 'hello\n')
    writeFileSync(join(downloads, 'photo.jpg'), new Uint8Array([0xff, 0xd8, 0xff, 0x00]))
    writeFileSync(join(downloads, 'unknown-bank.csv'), unknownCsv(CSV_ROWS))
    const before = readdirSync(downloads).sort()

    const start = async () => {
      const core = await apiCore({ dataDir, dbKey, importFolder, watch: TIMING })
      await core.send('PATCH', ROUTES.importSettings, { extraFolder: downloads }, ImportSettingsSchema)
      return core
    }
    const first = await start()
    await waitFor('the import', async () => (await first.get(ROUTES.transactions, TransactionPageSchema)).total === 30)
    await sleep(TIMING.settleMs * 3)
    const runs = (await first.get(ROUTES.imports, ImportRunPageSchema)).items
    expect(runs.map((r) => [r.source, r.filename, r.status])).toEqual([['watched-folder', 'releve.ofx', 'succeeded']])
    expect(readdirSync(downloads).sort()).toEqual(before)
    const status: WatchStatus = await first.get(ROUTES.watch, WatchStatusSchema)
    expect(status.folders.map((f) => [f.role, f.state])).toEqual([['import', 'watching'], ['extra', 'watching']])
    expect(status.waiting).toEqual([])
    await first.close()

    const second = await apiCore({ dataDir, dbKey, importFolder, watch: TIMING })
    await sleep(TIMING.settleMs * 4)
    expect((await second.get(ROUTES.imports, ImportRunPageSchema)).total).toBe(1)
    expect(readdirSync(downloads).sort()).toEqual(before)
  })

  it('reports the folder missing, and watches it again when it comes back', async () => {
    const core = await watchedCore()
    const downloads = tempDir()
    await core.send('PATCH', ROUTES.importSettings, { extraFolder: downloads }, ImportSettingsSchema)
    // Listen before the folder goes, or the error event can be sent before anyone hears it.
    const events = await openEvents(core.port, core.token)
    rmSync(downloads, { recursive: true, force: true })
    await waitFor('the error', async () => (await core.status()).folders[1]?.state === 'missing')
    expect(await core.status()).toMatchObject({ state: 'error', folders: [{ state: 'watching' }, { role: 'extra', state: 'missing', error: 'folder-missing' }] })
    await events.until((e: CoreEvent) => e.type === 'watch.changed' && e.watch.state === 'error')
    mkdirSync(downloads)
    writeFileSync(join(downloads, 'releve.qfx'), sixMonthsOfx())
    await waitFor('the import', async () => (await core.transactions()) === 30)
    expect((await core.status()).state).toBe('watching')
    events.ws.close()
  })
})

describe('import settings', { timeout: TEST_MS }, () => {
  it('starts on the default folder with watching on', async () => {
    const core = await watchedCore()
    expect(await core.get(ROUTES.importSettings, ImportSettingsSchema)).toEqual({
      folder: core.folder,
      folderIsDefault: true,
      watch: true,
      extraFolder: null,
      downloadsFolder: null,
    })
  })

  it('offers the Downloads folder, and "Also watch Downloads" applies at once, without a restart', async () => {
    const downloads = tempDir()
    const core = await watchedCore({ downloadsFolder: downloads })
    const before = await core.get(ROUTES.importSettings, ImportSettingsSchema)
    expect(before).toMatchObject({ extraFolder: null, downloadsFolder: downloads })
    const events = await openEvents(core.port, core.token)
    const on = await core.send('PATCH', ROUTES.importSettings, { extraFolder: before.downloadsFolder }, ImportSettingsSchema)
    expect(on.extraFolder).toBe(on.downloadsFolder)
    await events.until((e: CoreEvent) => e.type === 'import-settings.changed' && e.importSettings.extraFolder === downloads)
    await waitFor('the second folder', async () => (await core.status()).folders.some((f) => f.role === 'extra' && f.path === downloads && f.state === 'watching'))
    writeFileSync(join(downloads, 'releve.qfx'), sixMonthsOfx())
    await waitFor('the import from Downloads', async () => (await core.transactions()) === 30)
    const off = await core.send('PATCH', ROUTES.importSettings, { extraFolder: null }, ImportSettingsSchema)
    expect(off.extraFolder).toBeNull()
    await waitFor('the second folder gone', async () => (await core.status()).folders.length === 1)
    events.ws.close()
  })

  it('offers no Downloads folder when it does not exist', async () => {
    const core = await watchedCore({ downloadsFolder: join(tempDir(), 'no-such-folder') })
    expect((await core.get(ROUTES.importSettings, ImportSettingsSchema)).downloadsFolder).toBeNull()
  })

  it.each([
    ['a relative path', { folder: 'Import' }],
    ['a filesystem root', { folder: '/' }],
    ['a second folder that does not exist', { extraFolder: '/definitely/not/here' }],
    ['an unknown field', { folders: '/tmp/x' }],
    ['nothing', {}],
    ['a non-boolean watch', { watch: 'yes' }],
  ])('refuses %s', async (_label, body) => {
    const core = await watchedCore()
    const res = await core.call('PATCH', ROUTES.importSettings, body)
    expect(res.status).toBe(400)
    expect(await core.get(ROUTES.importSettings, ImportSettingsSchema)).toMatchObject({ folderIsDefault: true, extraFolder: null })
  })

  it("refuses the data folder, a folder inside it, a file, and the import folder as the second one; the message has no path", async () => {
    const dataDir = tempDir()
    const core = await watchedCore({ dataDir })
    const file = join(tempDir(), 'a-file')
    writeFileSync(file, 'x')
    // Other spellings of the data folder: a link to it, a trailing separator, "..", and on Windows
    // and macOS another case. (The temporary folder itself is an alias on macOS and Windows CI.)
    const alias = join(tempDir(), 'alias')
    link(dataDir, alias, 'dir')
    const spellings = [join(alias, 'inside'), `${dataDir}${sep}`, join(dataDir, 'x', '..', 'inside')]
    if (process.platform === 'win32' || process.platform === 'darwin') spellings.push(join(dataDir, 'inside').toUpperCase())
    const bodies = [{ folder: dataDir }, { folder: join(dataDir, 'inside') }, { folder: file }, { extraFolder: core.folder }, ...spellings.map((folder) => ({ folder }))]
    for (const body of bodies) {
      const res = await core.call('PATCH', ROUTES.importSettings, body)
      const text = await res.text()
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect(text).not.toContain(dataDir)
    }
    expect(existsSync(join(dataDir, 'inside'))).toBe(false)
  })

  it('creates a chosen import folder, and goes back to the default with null', async () => {
    const core = await watchedCore()
    const chosen = join(tempDir(), 'a', 'b')
    expect(await core.send('PATCH', ROUTES.importSettings, { folder: chosen }, ImportSettingsSchema)).toMatchObject({ folder: chosen, folderIsDefault: false })
    expect(existsSync(chosen)).toBe(true)
    expect(await core.send('PATCH', ROUTES.importSettings, { folder: null }, ImportSettingsSchema)).toMatchObject({ folder: core.folder, folderIsDefault: true })
  })
})

const IMPORTED_SUB = 'Imported'
const FAILED_SUB = 'Failed'

async function errorStatus(res: Promise<Response>): Promise<number> {
  const r = await res
  await r.text()
  return r.status
}
