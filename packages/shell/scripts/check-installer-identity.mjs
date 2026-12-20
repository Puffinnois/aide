#!/usr/bin/env node
// Checks that an update-test build of the Windows installer shares nothing with the real Aide, so
// it can never replace or read a real install (spec §20, stage 2 plan task 8). Modelled on the
// same check in the owner's Metis project, whose first update-test builds changed the app id, the
// product name and the package name but kept win.executableName, from which electron-builder takes
// the install folder, the executable and the uninstaller: they installed over the real Metis.
//
// Two levels, either or both:
//
//   node scripts/check-installer-identity.mjs \
//     --real-config electron-builder.yml --test-config <update-test config .json>   # before building
//     --real-log real.log --test-log test.log            # electron-builder output, DEBUG=electron-builder
//     --real-listing real.txt --test-listing test.txt    # `7z l` of the installer, then of its app-64.7z
//     --real-asar real.asar --test-asar test.asar        # win-unpacked/resources/app.asar
//     --real-feed real.yml --test-feed test.yml          # win-unpacked/resources/app-update.yml
//
// Prints each build's identity and exits 1 when any value is missing or the same in both, or when
// a feed is not where it must be: GitHub releases of Puffinnois/aide for the real build, a local
// address for the test build.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

/** Where the real app updates from (electron-builder.yml, publish). */
export const REAL_FEED = { provider: 'github', owner: 'Puffinnois', repo: 'aide' }

/** The makensis defines that decide a path, a registry key, a process name or a shortcut. */
export const IDENTITY_DEFINES = [
  'APP_ID',
  'APP_GUID',
  'UNINSTALL_APP_KEY',
  'PRODUCT_NAME',
  'PRODUCT_FILENAME',
  'APP_FILENAME',
  'APP_PACKAGE_NAME',
  'APP_INSTALLER_STORE_FILE',
  'SHORTCUT_NAME',
  'UNINSTALL_DISPLAY_NAME',
]

/**
 * electron-builder.yml, or a JSON config, as an object. js-yaml comes with electron-updater (a
 * dependency of the shell) and electron-builder; it is resolved from electron-updater, which
 * declares it, rather than from wherever npm happened to hoist it.
 */
export function loadBuilderConfig(path) {
  const require = createRequire(createRequire(import.meta.url).resolve('electron-updater'))
  const yaml = require('js-yaml')
  return yaml.load(readFileSync(path, 'utf8'))
}

/** The shell's package.json, which electron-builder packs and Electron names the app after. */
export function shellPackage() {
  return JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'))
}

/** A publish block or an app-update.yml as one comparable string. */
function feedOf(publish) {
  const p = Array.isArray(publish) ? publish[0] : publish
  if (!p || typeof p !== 'object' || !p.provider) return null
  if (p.provider === 'github') return `github:${p.owner}/${p.repo}`
  if (p.provider === 'generic') return `generic:${p.url}`
  return `${p.provider}:?`
}

/**
 * What a build would install and where, read from its electron-builder config and the package.json
 * it packs. The data folder and the default import folder come from the packed package.json's
 * productName (Electron's app name; main.ts, coreEnv), the updater cache from its name.
 */
export function describeConfig(config, pkg) {
  // As electron-builder packs it: package.json, then extraMetadata's defined values over it.
  const meta = { ...pkg }
  for (const [key, value] of Object.entries(config.extraMetadata ?? {})) if (value !== undefined) meta[key] = value
  const productName = config.productName ?? meta.productName ?? null
  const exe = config.win?.executableName ?? productName
  const appName = meta.productName ?? meta.name ?? null
  return {
    appId: config.appId ?? null,
    appUserModelId: meta.appUserModelId ?? null,
    productName,
    executableName: exe,
    installFolder: exe && `%LOCALAPPDATA%\\Programs\\${exe}`,
    artifactName: config.nsis?.artifactName ?? null,
    shortcutName: config.nsis?.shortcutName ?? productName,
    uninstallDisplayName: config.nsis?.uninstallDisplayName ?? productName,
    packageName: meta.name ?? null,
    dataFolder: appName && `%APPDATA%\\${appName}`,
    importFolder: appName && `%USERPROFILE%\\${appName}\\Import`,
    updaterCache: meta.name ? `%LOCALAPPDATA%\\${String(meta.name).toLowerCase()}-updater` : null,
    feed: feedOf(config.publish),
  }
}

/**
 * The `-DNAME=value` arguments of the last makensis command in an electron-builder debug log.
 * Values can hold spaces ("Aide Update Test"), so each runs up to the next ` -` and a letter.
 * @param {string} log
 * @returns {Record<string, string>}
 */
export function readDefines(log) {
  const lines = log.split(/\r?\n/).filter((l) => /makensis(\.exe)?\s/.test(l) && l.includes(' -D'))
  /** @type {Record<string, string>} */
  const defines = {}
  if (lines.length === 0) return defines
  // The installer's own command comes after the uninstaller's, which adds BUILD_UNINSTALLER.
  const line = lines.filter((l) => !l.includes('-DBUILD_UNINSTALLER')).pop() ?? lines.pop() ?? ''
  for (const part of line.split(/ (?=-[A-Za-z])/)) {
    const m = part.match(/^-D([A-Z_0-9]+)(?:=(.*))?$/)
    if (m) defines[m[1]] = (m[2] ?? '').trim()
  }
  return defines
}

/** The uninstaller and the top-level executables named in a `7z l` listing. */
export function readListing(listing) {
  const names = listing
    .split(/\r?\n/)
    // The name is the last column, after two or more spaces; it may hold single spaces.
    .map((l) => l.match(/ {2,}((?:[^ ]| (?! ))+\.exe)\s*$/i)?.[1])
    .filter(Boolean)
  return {
    uninstaller: names.map((n) => n.match(/^\$R0\\(.+)$/)?.[1]).find(Boolean) ?? null,
    executables: names.filter((n) => !n.includes('\\')).sort(),
  }
}

/** One file's content from an asar archive: an 8-byte size prefix, a JSON header, then the files. */
export function readAsarFile(buffer, path) {
  const headerSize = buffer.readUInt32LE(4)
  const jsonSize = buffer.readUInt32LE(12)
  const header = JSON.parse(buffer.toString('utf8', 16, 16 + jsonSize))
  let entry = header
  for (const part of path.split('/')) entry = entry.files?.[part]
  if (!entry || entry.offset === undefined) return null
  const start = 8 + headerSize + Number(entry.offset)
  return buffer.toString('utf8', start, start + entry.size)
}

/** app-update.yml: flat `key: value` lines, as electron-builder writes it. */
export function readUpdateConfig(text) {
  const out = {}
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z]+):\s*(.*?)\s*$/)
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  return out
}

/** What a built installer installs and where, as electron-builder's NSIS templates use the defines. */
export function describeBuild(defines, listing, pkg, updateConfig) {
  const d = (k) => defines[k] ?? null
  return {
    ...Object.fromEntries(IDENTITY_DEFINES.map((k) => [k, d(k)])),
    installFolder: d('APP_FILENAME') && `%LOCALAPPDATA%\\Programs\\${d('APP_FILENAME')}`,
    executable: d('PRODUCT_FILENAME') && `${d('PRODUCT_FILENAME')}.exe`,
    uninstallerName: d('PRODUCT_FILENAME') && `Uninstall ${d('PRODUCT_FILENAME')}.exe`,
    installKey: d('APP_GUID') && `HKCU\\Software\\${d('APP_GUID')}`,
    uninstallKey: d('UNINSTALL_APP_KEY') && `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${d('UNINSTALL_APP_KEY')}`,
    updaterCache: d('APP_INSTALLER_STORE_FILE') && `%LOCALAPPDATA%\\${d('APP_INSTALLER_STORE_FILE').split('\\')[0]}`,
    ...(listing && {
      listedUninstaller: listing.uninstaller,
      listedExecutables: listing.executables.join(', '),
    }),
    ...(pkg && {
      dataFolder: `%APPDATA%\\${pkg.productName ?? pkg.name}`,
      importFolder: `%USERPROFILE%\\${pkg.productName ?? pkg.name}\\Import`,
      packageName: pkg.name ?? null,
    }),
    ...(updateConfig && {
      feed: feedOf(updateConfig),
      feedUpdaterCache: updateConfig.updaterCacheDirName ? `%LOCALAPPDATA%\\${updateConfig.updaterCacheDirName}` : null,
    }),
  }
}

/** Every identity value that is missing in either build or the same in both. */
export function clashes(real, test) {
  const found = []
  for (const key of Object.keys(real)) {
    const a = real[key]
    const b = test[key]
    if (a == null || b == null || a === '' || b === '') found.push(`${key}: missing`)
    else if (String(a).toLowerCase() === String(b).toLowerCase()) found.push(`${key}: both ${a}`)
  }
  // Neither folder name may hold the other: an installer whose chosen folder lacks its APP_FILENAME
  // appends it, and takes a folder that holds it as its own (instFilesPre in electron-builder's
  // assistedInstaller.nsh), so the real installer would accept "...\AideUpdateTest".
  const folderKey = 'APP_FILENAME' in real ? 'APP_FILENAME' : 'executableName'
  const ra = String(real[folderKey] ?? '').toLowerCase()
  const ta = String(test[folderKey] ?? '').toLowerCase()
  if (ra && ta && ra !== ta && (ra.includes(ta) || ta.includes(ra))) {
    found.push(`${folderKey}: ${real[folderKey]} and ${test[folderKey]} contain each other`)
  }
  return found
}

/** The real build must read GitHub releases of Puffinnois/aide; the test build a loopback address. */
export function feedProblems(realFeed, testFeed) {
  const found = []
  const expected = `${REAL_FEED.provider}:${REAL_FEED.owner}/${REAL_FEED.repo}`
  if (realFeed !== expected) found.push(`real feed: ${realFeed} is not ${expected}`)
  const url = testFeed?.startsWith('generic:') ? URL.parse(testFeed.slice('generic:'.length)) : null
  if (!url || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    found.push(`test feed: ${testFeed} is not a generic feed on this computer`)
  }
  return found
}

function args(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 2) out[argv[i].replace(/^--/, '')] = argv[i + 1]
  return out
}

function print(title, real, test) {
  console.log(`\n${title}`)
  for (const key of Object.keys(real)) {
    console.log(`${key.padEnd(26)} real: ${real[key]}`)
    console.log(`${''.padEnd(26)} test: ${test[key]}`)
  }
}

function main() {
  const a = args(process.argv.slice(2))
  const byConfig = a['real-config'] && a['test-config']
  const byBuild = a['real-log'] && a['test-log']
  if (!byConfig && !byBuild) {
    console.error('usage: check-installer-identity.mjs --real-config <file> --test-config <file> and/or --real-log <file> --test-log <file> [...]')
    process.exit(2)
  }
  const found = []
  if (byConfig) {
    const pkg = shellPackage()
    const real = describeConfig(loadBuilderConfig(a['real-config']), pkg)
    const test = describeConfig(loadBuilderConfig(a['test-config']), pkg)
    print('From the electron-builder configs:', real, test)
    found.push(...clashes(real, test), ...feedProblems(real.feed, test.feed))
  }
  if (byBuild) {
    const build = (side) =>
      describeBuild(
        readDefines(readFileSync(a[`${side}-log`], 'utf8')),
        a[`${side}-listing`] ? readListing(readFileSync(a[`${side}-listing`], 'utf8')) : null,
        a[`${side}-asar`] ? JSON.parse(readAsarFile(readFileSync(a[`${side}-asar`]), 'package.json') ?? '{}') : null,
        a[`${side}-feed`] ? readUpdateConfig(readFileSync(a[`${side}-feed`], 'utf8')) : null,
      )
    const real = build('real')
    const test = build('test')
    print('From the built installers:', real, test)
    found.push(...clashes(real, test))
    if ('feed' in real) found.push(...feedProblems(real.feed, test.feed))
  }
  if (found.length > 0) {
    console.error(`\nThe test build is not separate from the real one:\n  ${found.join('\n  ')}`)
    process.exit(1)
  }
  console.log('\nThe test build shares no path, key, process name, shortcut, data folder or feed with the real one.')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main()
