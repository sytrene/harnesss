/** Identity shared by the Windows packager, Electron shell and runtime probes. */
export const standaloneDesktop = Object.freeze({
  appId: 'com.sytrene.personal-ai-desktop',
  packageName: 'personal-ai-desktop',
  productName: 'Personal AI Desktop',
  protocol: 'personal-ai-desktop',
  homeDirectory: '.personal-ai-desktop',
})

/** Product name of the ordinary, non-standalone Desktop build. */
export const DEFAULT_DESKTOP_PRODUCT_NAME = 'DeepSeek Harness'

/**
 * Resolve the published application name for one packaged identity.
 * @param standalone - Whether the unsigned Windows standalone identity is packaged.
 * @returns The electron-builder product name.
 */
export function desktopProductName(standalone: boolean): string {
  return standalone ? standaloneDesktop.productName : DEFAULT_DESKTOP_PRODUCT_NAME
}

/**
 * Resolve the application executable filename installed beside its resources.
 * @param productName - Published application name chosen by the packaging identity.
 * @param platform - Target Desktop operating system.
 * @returns The executable filename; only Windows carries a file extension.
 */
export function desktopExecutableName(productName: string, platform: 'darwin' | 'win32'): string {
  return platform === 'win32' ? `${productName}.exe` : productName
}
