/** Package terminal launch scripts that reuse the installed Electron runtime. */

import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_DESKTOP_PRODUCT_NAME, desktopExecutableName } from '../src/standalone-desktop.ts'

/** Placeholder replaced by the packaged application filename in the launcher templates. */
const EXECUTABLE_PLACEHOLDER = '__DESKTOP_EXECUTABLE__'

/**
 * Render the platform launcher for the packaged application filename.
 * @param destination - Physical runtime/cli directory prepared for the application.
 * @param platform - Target Desktop operating system.
 * @param productName - electron-builder product name of the packaged identity.
 */
export function prepareDesktopCli(destination: string, platform: 'darwin' | 'win32',
  productName: string = DEFAULT_DESKTOP_PRODUCT_NAME): void {
  const name = platform === 'win32' ? 'dsh.cmd' : 'dsh'
  const command = join(destination, 'bin', name)
  mkdirSync(join(destination, 'bin'), { recursive: true })
  const template = readFileSync(join(import.meta.dirname, '..', 'cli', name), 'utf8')
  writeFileSync(command, template.replaceAll(EXECUTABLE_PLACEHOLDER, desktopExecutableName(productName, platform)))
  if (platform === 'darwin') chmodSync(command, 0o755)
}
