#!/usr/bin/env node
// Builds an update-test version of the app: the same code as Aide, under an identity of its own
// (app id, product name, executable, install folder, shortcuts, data folder, import folder,
// updater cache), reading its updates from a feed on this computer instead of GitHub. Two of them,
// an older and a newer, are how the in-app update is checked on Windows without touching a real
// install (docs/reference/windows-install-check.md).
//
//   npm run dist:update-test -- <version> [--dir]      (from the repository root; builds first)
//   node scripts/update-test-build.mjs <version> [--dir] [electron-builder arguments...]
//
// The version is a plain x.y.z: a pre-release suffix would make electron-builder write the feed
// as <suffix>.yml instead of latest.yml. --dir builds an unpacked app only (any platform);
// otherwise a Windows installer. The output goes to release/update-test/<version>, beside the
// generated config, which is checked against electron-builder.yml before anything is built.
//
// Only this script makes a build that reads a local feed. electron-builder.yml, which every real
// build uses (npm run dist:win, the release workflow), keeps the GitHub feed.
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { clashes, describeConfig, feedProblems, loadBuilderConfig, shellPackage } from './check-installer-identity.mjs'

const shellDir = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * The test identity. The executable name decides the install folder, the executable and the
 * uninstaller, so it changes with the rest, and must not contain "Aide": the real installer takes
 * any chosen folder whose path holds that name as its own.
 */
export const UPDATE_TEST = {
  appId: 'com.yhabie.aide-updatetest',
  productName: 'Aide Update Test',
  executableName: 'UpdateTestBuild',
  packageName: 'aide-update-test',
  feedUrl: 'http://127.0.0.1:8765/',
}

/** electron-builder.yml with the test identity and the local feed, for one version. */
export function updateTestConfig(base, version, output) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`The version must be x.y.z, not ${version}`)
  return {
    ...base,
    appId: UPDATE_TEST.appId,
    productName: UPDATE_TEST.productName,
    // The packed package.json: its productName names the data folder and the import folder, its
    // name the updater cache (%LOCALAPPDATA%\aide-update-test-updater).
    extraMetadata: {
      ...base.extraMetadata,
      name: UPDATE_TEST.packageName,
      productName: UPDATE_TEST.productName,
      appUserModelId: UPDATE_TEST.appId,
      version,
    },
    directories: { ...base.directories, output },
    win: { ...base.win, executableName: UPDATE_TEST.executableName },
    nsis: {
      ...base.nsis,
      artifactName: `${UPDATE_TEST.executableName}-Setup-\${version}.\${ext}`,
      shortcutName: UPDATE_TEST.productName,
      uninstallDisplayName: UPDATE_TEST.productName,
    },
    linux: { ...base.linux, executableName: UPDATE_TEST.executableName.toLowerCase() },
    // electron-updater's generic provider: latest.yml and the installer from a plain web server.
    publish: { provider: 'generic', url: UPDATE_TEST.feedUrl },
  }
}

function main() {
  const [version, ...rest] = process.argv.slice(2)
  if (!version) {
    console.error('usage: update-test-build.mjs <x.y.z> [--dir] [electron-builder arguments...]')
    process.exit(2)
  }
  const dir = rest.includes('--dir')
  const extra = rest.filter((a) => a !== '--dir')
  const base = loadBuilderConfig(join(shellDir, 'electron-builder.yml'))
  const outRoot = join(shellDir, 'release', 'update-test')
  const output = join(outRoot, version)
  const config = updateTestConfig(base, version, output)

  const pkg = shellPackage()
  const found = [...clashes(describeConfig(base, pkg), describeConfig(config, pkg))]
  found.push(...feedProblems(describeConfig(base, pkg).feed, describeConfig(config, pkg).feed))
  if (found.length > 0) {
    console.error(`The update-test config is not separate from the real one:\n  ${found.join('\n  ')}`)
    process.exit(1)
  }

  mkdirSync(outRoot, { recursive: true })
  const configFile = join(outRoot, `electron-builder-${version}.json`)
  writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`)
  console.log(`update-test build ${version}: ${configFile} -> ${output}`)

  const child = spawn(
    process.execPath,
    [join(shellDir, 'scripts', 'electron-builder.mjs'), dir ? '--dir' : '--win', '--publish', 'never', '--config', configFile, ...extra],
    { cwd: shellDir, stdio: 'inherit' },
  )
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main()
