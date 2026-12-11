import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import {
  clashes,
  describeConfig,
  feedProblems,
  loadBuilderConfig,
  readDefines,
  readListing,
  readUpdateConfig,
  shellPackage,
} from '../scripts/check-installer-identity.mjs'
import { UPDATE_TEST, updateTestConfig } from '../scripts/update-test-build.mjs'

// scripts/check-installer-identity.mjs fails an update-test build that shares anything with the
// real Aide: an install folder, an executable, a registry key, a shortcut, a data folder, an
// updater cache or a feed. The logs and listings below have the shape of electron-builder's debug
// output and of 7-Zip's listings (as in the owner's Metis project, where they were read from real
// runs), with Aide's values.

const shellDir = fileURLToPath(new URL('..', import.meta.url))
const script = join(shellDir, 'scripts', 'check-installer-identity.mjs')
const dir = mkdtempSync(join(tmpdir(), 'aide-identity-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const base = loadBuilderConfig(join(shellDir, 'electron-builder.yml'))
const pkg = shellPackage()
const real = describeConfig(base, pkg)
const test = describeConfig(updateTestConfig(base, '0.1.1', '/out'), pkg)

describe('the electron-builder configs', () => {
  it('reads the real feed as GitHub releases of Puffinnois/aide', () => {
    expect(base.publish).toMatchObject({ provider: 'github', owner: 'Puffinnois', repo: 'aide' })
    expect(real.feed).toBe('github:Puffinnois/aide')
  })

  it('passes the update-test config, which shares nothing with the real one', () => {
    expect(clashes(real, test)).toEqual([])
    expect(feedProblems(real.feed, test.feed)).toEqual([])
    expect(test).toMatchObject({
      appId: 'com.yhabie.aide-updatetest',
      installFolder: '%LOCALAPPDATA%\\Programs\\UpdateTestBuild',
      dataFolder: '%APPDATA%\\Aide Update Test',
      importFolder: '%USERPROFILE%\\Aide Update Test\\Import',
      updaterCache: '%LOCALAPPDATA%\\aide-update-test-updater',
      feed: 'generic:http://127.0.0.1:8765/',
    })
  })

  it('fails a test config that keeps the real executable name (the Metis mistake)', () => {
    const config = updateTestConfig(base, '0.1.1', '/out')
    const kept = describeConfig({ ...config, win: { ...config.win, executableName: 'Aide' } }, pkg)
    expect(clashes(real, kept)).toEqual(expect.arrayContaining(['executableName: both Aide', 'installFolder: both %LOCALAPPDATA%\\Programs\\Aide']))
  })

  it('fails a test config whose packed package.json keeps the real product name (the data folder)', () => {
    const { productName: _productName, ...extraMetadata } = updateTestConfig(base, '0.1.1', '/out').extraMetadata
    const kept = describeConfig({ ...updateTestConfig(base, '0.1.1', '/out'), extraMetadata }, pkg)
    expect(clashes(real, kept)).toEqual(expect.arrayContaining(['dataFolder: both %APPDATA%\\Aide', 'importFolder: both %USERPROFILE%\\Aide\\Import']))
  })

  it('fails a test config that keeps the real package name (the updater cache)', () => {
    const config = updateTestConfig(base, '0.1.1', '/out')
    const kept = describeConfig({ ...config, extraMetadata: { ...config.extraMetadata, name: 'aide' } }, pkg)
    expect(clashes(real, kept)).toContain('updaterCache: both %LOCALAPPDATA%\\aide-updater')
  })

  it('fails an executable name that holds the real one', () => {
    const config = updateTestConfig(base, '0.1.1', '/out')
    const close = describeConfig({ ...config, win: { ...config.win, executableName: 'AideUpdateTest' } }, pkg)
    expect(clashes(real, close)).toContain('executableName: Aide and AideUpdateTest contain each other')
  })

  it('fails a missing value', () => {
    const { appId: _appId, ...rest } = updateTestConfig(base, '0.1.1', '/out')
    expect(clashes(real, describeConfig(rest, pkg))).toContain('appId: missing')
  })

  it('fails a real build on another feed, and a test build on GitHub or a remote address', () => {
    expect(feedProblems('generic:http://127.0.0.1:8765/', test.feed)).toEqual(['real feed: generic:http://127.0.0.1:8765/ is not github:Puffinnois/aide'])
    expect(feedProblems(real.feed, 'github:Puffinnois/aide')).toHaveLength(1)
    expect(feedProblems(real.feed, 'generic:https://example.com/feed/')).toHaveLength(1)
    expect(feedProblems(real.feed, 'generic:http://localhost:8765/')).toEqual([])
  })

  it('takes plain versions only, since a pre-release suffix renames latest.yml', () => {
    expect(() => updateTestConfig(base, '0.1.1-updatetest', '/out')).toThrow(/x\.y\.z/)
    expect(updateTestConfig(base, '0.1.2', '/out').extraMetadata).toMatchObject({ version: '0.1.2', name: UPDATE_TEST.packageName })
  })
})

// ---------- built installers, through the command line ----------

function makensis(defines: Record<string, string>, uninstaller: boolean): string {
  const d = Object.entries(defines).map(([k, v]) => `-D${k}=${v}`)
  if (uninstaller) d.splice(9, 0, '-DBUILD_UNINSTALLER')
  return `  • spawning        command=C:\\Cache\\nsis-3.0.4.1\\Bin\\makensis.exe -WX -INPUTCHARSET UTF8 ${d.join(' ')} -XSetCompressor zlib -`
}

function buildLog(id: string, guid: string, product: string, file: string, pkgName: string): string {
  const defines = {
    APP_ID: id,
    APP_GUID: guid,
    UNINSTALL_APP_KEY: guid,
    PRODUCT_NAME: product,
    PRODUCT_FILENAME: file,
    APP_FILENAME: file,
    APP_DESCRIPTION: 'A personal secretary that runs on your own computer',
    VERSION: '0.1.1',
    APP_PACKAGE_NAME: pkgName,
    APP_INSTALLER_STORE_FILE: `${pkgName}-updater\\installer.exe`,
    SHORTCUT_NAME: product,
    UNINSTALL_DISPLAY_NAME: product,
  }
  return [`  • building        target=nsis file=release\\${file}-Setup-0.1.1.exe archs=x64`, makensis(defines, true), makensis(defines, false), ''].join('\n')
}

function listing(file: string): string {
  return [
    '   Date      Time    Attr         Size   Compressed  Name',
    '------------------- ----- ------------ ------------  ------------------------',
    '                    .....                      6931  $PLUGINSDIR\\System.dll',
    '2026-12-11 19:13:00 .....    111501543    111501543  $PLUGINSDIR\\app-64.7z',
    `2026-12-11 19:13:02 .....                    154951  $R0\\Uninstall ${file}.exe`,
    '   Date      Time    Attr         Size   Compressed  Name',
    `2026-12-11 19:12:40 ....A    201577984               ${file}.exe`,
    '2026-12-11 19:12:40 ....A       118272               resources\\elevate.exe',
    '',
  ].join('\n')
}

/** A minimal asar archive holding one package.json, laid out as Electron reads it. */
function asar(name: string, packed: object): string {
  const data = Buffer.from(JSON.stringify(packed))
  const json = Buffer.from(JSON.stringify({ files: { 'package.json': { size: data.length, offset: '0' } } }))
  const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4)])
  const head = Buffer.alloc(16)
  head.writeUInt32LE(4, 0)
  head.writeUInt32LE(8 + padded.length, 4)
  head.writeUInt32LE(4 + padded.length, 8)
  head.writeUInt32LE(json.length, 12)
  const file = join(dir, name)
  writeFileSync(file, Buffer.concat([head, padded, data]))
  return file
}

function file(name: string, content: string): string {
  const path = join(dir, name)
  writeFileSync(path, content)
  return path
}

const REAL_GUID = '0b8c5b2e-1f53-5b8e-9a0e-5f3c1d2a4b6c'
const TEST_GUID = '7d1e2f3a-4b5c-5d6e-8f70-81a2b3c4d5e6'
const realLog = file('real.log', buildLog('com.yhabie.aide', REAL_GUID, 'Aide', 'Aide', 'aide'))
const testLog = file('test.log', buildLog('com.yhabie.aide-updatetest', TEST_GUID, 'Aide Update Test', 'UpdateTestBuild', 'aide-update-test'))
const realFeed = file('real-feed.yml', 'owner: Puffinnois\nrepo: aide\nprovider: github\nreleaseType: draft\nupdaterCacheDirName: aide-updater\n')
const testFeed = file('test-feed.yml', "provider: generic\nurl: 'http://127.0.0.1:8765/'\nupdaterCacheDirName: aide-update-test-updater\n")

function run(...args: string[]) {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
  return { code: r.status, out: r.stdout, err: r.stderr }
}

const fullBuild = (testLogFile: string, testAsarPkg: object, testFeedFile: string) => [
  '--real-log', realLog, '--test-log', testLogFile,
  '--real-listing', file('real-listing.txt', listing('Aide')), '--test-listing', file('test-listing.txt', listing('UpdateTestBuild')),
  '--real-asar', asar('real.asar', { name: 'aide', productName: 'Aide' }), '--test-asar', asar('test.asar', testAsarPkg),
  '--real-feed', realFeed, '--test-feed', testFeedFile,
]

describe('check-installer-identity on built installers', () => {
  it('reads the defines of the installer, not the uninstaller, values with spaces included', () => {
    const defines = readDefines(buildLog('com.yhabie.aide-updatetest', TEST_GUID, 'Aide Update Test', 'UpdateTestBuild', 'aide-update-test'))
    expect(defines.SHORTCUT_NAME).toBe('Aide Update Test')
    expect(defines.BUILD_UNINSTALLER).toBeUndefined()
    expect(readListing(listing('UpdateTestBuild'))).toEqual({ uninstaller: 'Uninstall UpdateTestBuild.exe', executables: ['UpdateTestBuild.exe'] })
    expect(readUpdateConfig("provider: generic\nurl: 'http://127.0.0.1:8765/'\n")).toEqual({ provider: 'generic', url: 'http://127.0.0.1:8765/' })
  })

  it('passes a test build that shares nothing, and prints both identities', () => {
    const r = run(...fullBuild(testLog, { name: 'aide-update-test', productName: 'Aide Update Test' }, testFeed))
    expect(r.err).toBe('')
    expect(r.code).toBe(0)
    expect(r.out).toContain('real: %LOCALAPPDATA%\\Programs\\Aide\n')
    expect(r.out).toContain('test: %LOCALAPPDATA%\\Programs\\UpdateTestBuild\n')
    expect(r.out).toContain('test: Uninstall UpdateTestBuild.exe\n')
    expect(r.out).toContain('test: %APPDATA%\\Aide Update Test\n')
    expect(r.out).toContain('test: %LOCALAPPDATA%\\aide-update-test-updater\n')
    expect(r.out).toContain('real: github:Puffinnois/aide\n')
  })

  it('fails a test build that kept the real executable name', () => {
    const shared = file('shared.log', buildLog('com.yhabie.aide-updatetest', TEST_GUID, 'Aide Update Test', 'Aide', 'aide-update-test'))
    const r = run('--real-log', realLog, '--test-log', shared)
    expect(r.code).toBe(1)
    expect(r.err).toContain('APP_FILENAME: both Aide')
    expect(r.err).toContain('installFolder: both %LOCALAPPDATA%\\Programs\\Aide')
    expect(r.err).toContain('uninstallerName: both Uninstall Aide.exe')
  })

  it('fails when the data folders are the same, or the test build reads GitHub', () => {
    const r = run(...fullBuild(testLog, { name: 'aide-update-test', productName: 'Aide' }, realFeed))
    expect(r.code).toBe(1)
    expect(r.err).toContain('dataFolder: both %APPDATA%\\Aide')
    expect(r.err).toContain('feed: both github:Puffinnois/aide')
    expect(r.err).toContain('test feed: github:Puffinnois/aide is not a generic feed on this computer')
  })

  it('fails when a value is missing, such as a log without makensis', () => {
    const r = run('--real-log', realLog, '--test-log', file('empty.log', 'no installer was built\n'))
    expect(r.code).toBe(1)
    expect(r.err).toContain('APP_FILENAME: missing')
  })

  it('checks the configs from the command line, as the build script does', () => {
    const config = file('test-config.json', JSON.stringify(updateTestConfig(base, '0.1.2', '/out')))
    const r = run('--real-config', join(shellDir, 'electron-builder.yml'), '--test-config', config)
    expect(r.err).toBe('')
    expect(r.code).toBe(0)
    const shared = file('shared-config.json', JSON.stringify({ ...updateTestConfig(base, '0.1.2', '/out'), publish: base.publish }))
    const bad = run('--real-config', join(shellDir, 'electron-builder.yml'), '--test-config', shared)
    expect(bad.code).toBe(1)
    expect(bad.err).toContain('feed: both github:Puffinnois/aide')
  })
})
