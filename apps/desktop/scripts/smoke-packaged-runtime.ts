/** Validate the assembled application, including native Office conversion outside ASAR. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { promisify } from 'node:util'
import { desktopExecutableName, desktopProductName, standaloneDesktop } from '../src/standalone-desktop.ts'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { desktopArtifactOutput, resolveDesktopBuildTarget, resolveDesktopTargetBuildPaths } from './desktop-build-paths.mjs'
import { readDesktopRuntime, verifyDesktopRuntime } from '../src/runtime-tree.ts'
import { verifyWindowsCode } from './windows-runtime-signature.mjs'
import { smokePreparedRuntime } from './smoke-prepared-runtime.ts'
import { resolveDesktopPackageTarget } from './package-target.ts'

const paths = resolveDesktopTargetBuildPaths()
const { values } = parseArgs({ options: { unsigned: { type: 'boolean', default: false }, 'skip-notarization': { type: 'boolean', default: false } }, allowPositionals: false })
const target = resolveDesktopBuildTarget()
const windows = target === 'win-x64'
const standalone = process.env.DSH_DESKTOP_STANDALONE === '1'
const artifacts = desktopArtifactOutput(paths, {
  unsigned: values.unsigned, standalone, skipNotarization: values['skip-notarization'],
}).directory
const application = windows ? join(artifacts, 'win-unpacked')
  : join(artifacts, target === 'mac-arm64' ? 'mac-arm64' : 'mac', 'DeepSeek Harness.app', 'Contents')
const resources = join(application, windows ? 'resources' : 'Resources')
const executable = join(application, windows ? '' : 'MacOS', desktopExecutableName(desktopProductName(standalone), windows ? 'win32' : 'darwin'))
const descriptor = await verifyDesktopRuntime(paths.dsh, readDesktopRuntime(paths.dsh).release.version,
  resolveDesktopPackageTarget(target))
if (standalone) {
  const { stdout } = await promisify(execFile)(executable, ['-e',
    "process.stdout.write(require('node:fs').readFileSync(process.argv[1], 'utf8'))",
    join(resources, 'app.asar', 'package.json'),
  ], { timeout: 15_000, windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
  const manifest = JSON.parse(stdout)
  assert.equal(manifest.name, standaloneDesktop.packageName)
  assert.equal(manifest.dshDesktopAppId, standaloneDesktop.appId)
  assert.equal(manifest.dshDesktopStandalone, true)
  assert.equal(Object.hasOwn(manifest, 'dshMandatoryUpdatePolicy'), false)
  assert.equal(existsSync(join(resources, 'app-update.yml')), false)
  assert.equal(readFileSync(join(resources, 'standalone-profile.yml'), 'utf8'),
    readFileSync(new URL('../resources/standalone-profile.yml', import.meta.url), 'utf8'))
  console.log('desktop runtime: standalone identity, bundled profile and absent update metadata verified')
}
if (windows && !values.unsigned) await verifyWindowsCode(application)
await smokePreparedRuntime(join(resources, 'app.asar', 'dsh'), executable, join(resources, 'runtime'), descriptor)
