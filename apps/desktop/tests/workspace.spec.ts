import { EventEmitter } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { BrowserWindow, HandlerDetails, WindowOpenHandlerResponse } from 'electron'
import { HARNESS } from '../src/workspace-model.ts'
import { WorkspaceStorage, workspaceNetworkUrl } from '../src/workspace-storage.ts'
import { WorkspaceViews } from '../src/workspace-views.ts'

const fake = vi.hoisted(() => ({
  newViews: vi.fn(),
  openExternal: vi.fn(async (_url: string) => undefined),
  partitions: new Map<string, EventEmitter>(),
}))

vi.mock('electron', () => ({
  shell: { openExternal: fake.openExternal },
  WebContentsView: class {
    readonly webContents = Object.assign(new EventEmitter(), {
      getURL: vi.fn(() => 'https://example.com/callback?code=private'),
      isDestroyed: vi.fn(() => false),
      isLoadingMainFrame: vi.fn(() => false),
      loadURL: vi.fn(async (_url: string) => undefined),
      close: vi.fn(),
      setWindowOpenHandler: vi.fn<(_handler: (details: HandlerDetails) => WindowOpenHandlerResponse) => void>(),
      navigationHistory: { canGoBack: () => false, canGoForward: () => false },
    })
    readonly setVisible = vi.fn()
    readonly setBounds = vi.fn()
    constructor(options: unknown) { fake.newViews(this, options) }
  },
  session: {
    fromPartition(partition: string) {
      const previous = fake.partitions.get(partition)
      if (previous !== undefined) return previous
      const next = Object.assign(new EventEmitter(), {
        setPermissionRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn(),
        setDevicePermissionHandler: vi.fn(),
        setDisplayMediaRequestHandler: vi.fn(),
        webRequest: { onBeforeRequest: vi.fn() },
        clearStorageData: vi.fn(async () => undefined),
        clearCache: vi.fn(async () => undefined),
        clearAuthCache: vi.fn(async () => undefined),
      })
      fake.partitions.set(partition, next)
      return next
    },
  },
}))

const directories: string[] = []
async function configPath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'personal-workspace-'))
  directories.push(directory)
  return join(directory, 'sites.json')
}

afterEach(async () => {
  fake.newViews.mockClear()
  fake.openExternal.mockClear()
  fake.partitions.clear()
  await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

it.each([
  'http://example.com', 'https://user:secret@example.com', 'file:///C:/Windows/System32',
  'dsh-app://app/', 'javascript:alert(1)', 'https://localhost', 'https://example.localhost',
  'https://127.0.0.1', 'https://0x7f000001', 'https://[::1]', 'https://10.10.0.8',
])('rejects unsafe or local destinations (%s)', (url) => {
  expect(workspaceNetworkUrl(url)).toBeUndefined()
})

it('keeps defaults and restores a selected custom app with its original partition ID', async () => {
  const path = await configPath()
  const saved = await WorkspaceStorage.open(path)
  expect(saved.active).toBe(HARNESS)
  expect(saved.sites.map(site => [site.id, site.url])).toEqual([
    ['venice', 'https://venice.ai/chat'],
    ['shannon', 'https://shannon-ai.com/zh/chat'],
    ['redquill', 'https://www.redquill.net/'],
  ])
  await saved.add(' Test ', 'https://example.org/books')
  const id = saved.active
  const restored = await WorkspaceStorage.open(path)
  expect(restored.active).toBe(id)
  expect(restored.sites.at(-1)).toEqual({ id, name: 'Test', url: 'https://example.org/books' })
  await expect(restored.remove('venice')).rejects.toThrow('Only custom')
  await restored.remove(id)
  expect((await WorkspaceStorage.open(path)).active).toBe(HARNESS)
})

it('migrates the existing workspace and persists all application navigation modes independently of selection', async () => {
  const path = await configPath()
  await writeFile(path, JSON.stringify({ version: 1, active: 'venice', custom: [] }))
  const workspace = await WorkspaceStorage.open(path)
  expect(workspace.rail).toBe('icons')
  for (const rail of ['expanded', 'hidden', 'icons'] as const) {
    await workspace.setRail(rail)
    const restored = await WorkspaceStorage.open(path)
    expect(restored.rail).toBe(rail)
    expect(restored.active).toBe('venice')
  }
})

it('keeps views alive, isolates sessions and reuses the Harness settings command', async () => {
  const owner = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    getContentSize: () => [1280, 800],
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
    webContents: Object.assign(new EventEmitter(), {
      getZoomFactor: () => 1.25,
      isDestroyed: () => false,
      send: vi.fn(),
    }),
  })
  const settings = vi.fn()
  const views = await WorkspaceViews.open(owner as unknown as BrowserWindow, await configPath(), settings)
  await views.request({ kind: 'layout', bounds: { x: 200, y: 80, width: 1600, height: 1200 } })
  await views.request({ kind: 'select', id: 'venice' })
  const [venice, options] = fake.newViews.mock.calls[0]!
  expect(options.webPreferences).toMatchObject({
    nodeIntegration: false, sandbox: true, contextIsolation: true, webSecurity: true, webviewTag: false,
  })
  expect(options.webPreferences).not.toHaveProperty('preload')
  expect(venice.setBounds).toHaveBeenCalledWith({ x: 250, y: 100, width: 1030, height: 700 })
  await views.request({ kind: 'rail', mode: 'hidden' })
  await views.request({ kind: 'layout', bounds: { x: 0, y: 80, width: 1600, height: 1200 } })
  expect(venice.setBounds).toHaveBeenLastCalledWith({ x: 0, y: 100, width: 1280, height: 700 })
  const popup = venice.webContents.setWindowOpenHandler.mock.calls[0][0]
  expect(popup({ url: 'https://accounts.example.com/' }).overrideBrowserWindowOptions.webPreferences.session)
    .toBe(options.webPreferences.session)
  expect(popup({ url: 'dsh-app://app/' })).toEqual({ action: 'deny' })
  await views.request({ kind: 'external' })
  expect(fake.openExternal).toHaveBeenCalledExactlyOnceWith('https://venice.ai/chat')
  const google = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=example&state=test'
  const authorization = popup({ url: google })
  expect(authorization.action).toBe('allow')
  if (authorization.action !== 'allow') throw new Error('Google authorization must open in the site session.')
  // Clerk verifies the OAuth callback against the client cookie, so the popup must share the site session.
  expect(authorization.overrideBrowserWindowOptions?.webPreferences?.session).toBe(options.webPreferences.session)
  expect(fake.openExternal).toHaveBeenCalledTimes(1)
  const googleNavigation = { isMainFrame: true, url: google, preventDefault: vi.fn() }
  venice.webContents.emit('will-frame-navigate', googleNavigation)
  expect(googleNavigation.preventDefault).not.toHaveBeenCalled()
  const lookalike = 'https://accounts.google.com.example.org/o/oauth2/v2/auth'
  expect(popup({ url: lookalike }).action).toBe('allow')
  expect(fake.openExternal).toHaveBeenCalledTimes(1)
  const download = Object.assign(new EventEmitter(), { setSaveDialogOptions: vi.fn() })
  const request = { preventDefault: vi.fn() }
  const veniceSession = fake.partitions.get('persist:personal-app-venice')!
  veniceSession.emit('will-download', request, download, venice.webContents)
  expect(request.preventDefault).not.toHaveBeenCalled()
  expect(download.setSaveDialogOptions).toHaveBeenCalledWith({ title: 'Save download' })
  download.emit('done', {}, 'completed')
  expect((await views.request({ kind: 'state' })).page?.notice).toBe('download-completed')
  await views.request({ kind: 'select', id: 'shannon' })
  expect(venice.setVisible).toHaveBeenLastCalledWith(false)
  veniceSession.emit('will-download', request, download, venice.webContents)
  expect(request.preventDefault).toHaveBeenCalledOnce()
  expect(popup({ url: 'https://accounts.example.com/' })).toEqual({ action: 'deny' })
  expect([...fake.partitions.keys()]).toEqual(['persist:personal-app-venice', 'persist:personal-app-shannon'])
  await views.request({ kind: 'select', id: 'venice' })
  expect(fake.newViews).toHaveBeenCalledTimes(2)
  expect(venice.webContents.loadURL).toHaveBeenCalledExactlyOnceWith('https://venice.ai/chat')
  expect((await views.request({ kind: 'state' })).page?.url).toBe('https://example.com')
  const custom = await views.request({ kind: 'add', name: 'Docs', url: 'https://example.net/' })
  const customSession = fake.partitions.get(`persist:personal-app-${custom.active}`) as EventEmitter & { clearStorageData: () => Promise<void> }
  await views.request({ kind: 'remove', id: custom.active })
  expect(customSession.clearStorageData).toHaveBeenCalledOnce()
  expect(owner.contentView.removeChildView).toHaveBeenCalledTimes(1)
  await views.settings()
  expect(settings).toHaveBeenCalledOnce()
  expect((await views.request({ kind: 'state' })).active).toBe(HARNESS)
  owner.emit('closed')
  expect(venice.webContents.close).toHaveBeenCalledOnce()
})
