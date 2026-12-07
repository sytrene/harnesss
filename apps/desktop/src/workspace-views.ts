/** Dedicated Chromium sessions and native views for the personal workspace. */
import { type BrowserWindow, WebContentsView, session, shell, type Session, type WebContents, type WebPreferences } from 'electron'
import { HARNESS, WORKSPACE_IPC, type WorkspaceRectangle, type WorkspaceSite, type WorkspaceSnapshot } from './workspace-model.ts'
import { isWorkspaceRail, WorkspaceStorage, workspaceNetworkUrl } from './workspace-storage.ts'

type Notice = NonNullable<WorkspaceSnapshot['page']>['notice']

interface SiteView {
  readonly site: WorkspaceSite
  readonly browserSession: Session
  readonly view: WebContentsView
  readonly popups: Set<BrowserWindow>
  readonly stopDownloads: () => void
  notice?: Notice
}

function webPreferences(browserSession: Session): WebPreferences {
  return {
    session: browserSession, sandbox: true, contextIsolation: true, webSecurity: true,
    allowRunningInsecureContent: false, nodeIntegration: false, nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false, webviewTag: false, plugins: false, devTools: false,
    navigateOnDragDrop: false,
  }
}

function rectangle(value: unknown): WorkspaceRectangle {
  if (typeof value !== 'object' || value === null) throw new Error('Invalid Web App viewport.')
  const { x, y, width, height } = value as WorkspaceRectangle
  if (![x, y, width, height].every(number => Number.isFinite(number) && number >= 0 && number < 100_000)) {
    throw new Error('Invalid Web App viewport.')
  }
  return { x, y, width, height }
}

const blank = 'about:blank'

function isSafePage(value: string): boolean {
  return value === blank || workspaceNetworkUrl(value) !== undefined
}

/** Google authorization is opened outside embedded user agents. The website owns its web callback. */
function googleAuthorization(value: string): URL | undefined {
  const url = workspaceNetworkUrl(value)
  if (url?.origin !== 'https://accounts.google.com') return
  if (!/^\/(?:o\/oauth2\/(?:v2\/)?auth|signin\/oauth|v3\/signin\/identifier)$/u.test(url.pathname)) return
  return url
}

export class WorkspaceViews {
  private readonly views = new Map<string, SiteView>()
  private bounds: WorkspaceRectangle | undefined
  private queue: Promise<unknown> = Promise.resolve()
  private disposed = false
  private paused = false

  static async open(owner: BrowserWindow, path: string, showSettings: () => void,
    icons?: Readonly<Record<string, string>>): Promise<WorkspaceViews> {
    const storage = await WorkspaceStorage.open(path)
    return new WorkspaceViews(owner, storage, showSettings, icons)
  }

  private constructor(private readonly owner: BrowserWindow, private readonly storage: WorkspaceStorage,
    private readonly showSettings: () => void, private readonly icons?: Readonly<Record<string, string>>) {
    if (owner.isDestroyed()) {
      this.disposed = true
      return
    }
    owner.once('closed', () => this.dispose())
    owner.webContents.once('destroyed', () => this.dispose())
    owner.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
      if (!inPlace && mainFrame) this.suspend()
    })
    owner.webContents.on('render-process-gone', () => this.suspend())
    owner.on('resize', () => this.position())
  }

  /** Process renderer commands in order so a late storage write cannot restore an old selection. */
  request(command: unknown): Promise<WorkspaceSnapshot> {
    const next = this.queue.then(() => this.dispatch(command))
    this.queue = next.catch(() => undefined)
    return next
  }

  setPaused(paused: boolean): void {
    this.paused = paused
    this.position()
  }

  suspend(): void {
    this.bounds = undefined
    this.position()
  }

  /** Switch to the existing Harness Settings through its native command. */
  async settings(): Promise<void> {
    await this.request({ kind: 'settings' })
  }

  private async dispatch(command: unknown): Promise<WorkspaceSnapshot> {
    if (this.disposed) throw new Error('The Web Apps workspace is closed.')
    if (typeof command !== 'object' || command === null || !('kind' in command)) {
      throw new Error('Unknown Web App command.')
    }
    switch (command.kind) {
      case 'state':
        break
      case 'layout':
        this.bounds = rectangle('bounds' in command ? command.bounds : undefined)
        this.position()
        break
      case 'rail':
        if (!('mode' in command) || !isWorkspaceRail(command.mode)) throw new Error('Invalid navigation mode.')
        await this.storage.setRail(command.mode)
        break
      case 'select':
        if (!('id' in command) || typeof command.id !== 'string') throw new Error('Web App not found.')
        await this.storage.select(command.id)
        this.position()
        break
      case 'add':
      case 'register':
        await this.storage.add('name' in command ? command.name : undefined, 'url' in command ? command.url : undefined,
          command.kind === 'add')
        this.position()
        break
      case 'remove': {
        if (!('id' in command) || typeof command.id !== 'string') throw new Error('Web App not found.')
        const { id } = command
        await this.storage.remove(id)
        this.closeView(id)
        this.position()
        const browserSession = session.fromPartition(`persist:personal-app-${id}`)
        await Promise.all([browserSession.clearStorageData(), browserSession.clearCache(), browserSession.clearAuthCache()])
        break
      }
      case 'settings':
        await this.storage.select(HARNESS)
        this.position()
        this.showSettings()
        break
      case 'external': {
        const site = this.storage.sites.find(entry => entry.id === this.storage.active)
        if (site === undefined) throw new Error('Select a Web App first.')
        await shell.openExternal(site.url)
        break
      }
      case 'home':
      case 'back':
      case 'forward':
      case 'reload': {
        const page = this.views.get(this.storage.active)
        if (page === undefined) throw new Error('Select a Web App first.')
        const contents = page.view.webContents
        if (contents.isDestroyed()) throw new Error('This Web App has closed.')
        delete page.notice
        if (command.kind === 'home' || (command.kind === 'reload' && contents.getURL() === '')) this.load(page)
        else if (command.kind === 'back' && contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack()
        else if (command.kind === 'forward' && contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward()
        else if (command.kind === 'reload') contents.reload()
        break
      }
      default:
        throw new Error('Unknown Web App command.')
    }
    return this.publish()
  }

  private snapshot(): WorkspaceSnapshot {
    const { active, sites, rail } = this.storage
    const common = { active, sites, rail, ...this.icons === undefined ? {} : { icons: this.icons } }
    const page = this.views.get(active)
    const contents = page?.view.webContents
    if (page === undefined || contents === undefined || contents.isDestroyed()) return common
    return {
      ...common,
      page: {
        url: workspaceNetworkUrl(contents.getURL())?.origin ?? new URL(page.site.url).origin,
        pending: contents.isLoadingMainFrame(),
        back: contents.navigationHistory.canGoBack(), forward: contents.navigationHistory.canGoForward(),
        ...(page.notice === undefined ? {} : { notice: page.notice }),
      },
    }
  }

  private publish(): WorkspaceSnapshot {
    const snapshot = this.snapshot()
    if (!this.disposed && !this.owner.webContents.isDestroyed()) this.owner.webContents.send(WORKSPACE_IPC.changed, snapshot)
    return snapshot
  }

  private position(): void {
    if (this.disposed || this.owner.isDestroyed()) return
    const bounds = this.paused ? undefined : this.bounds
    for (const page of this.views.values()) {
      if (page.site.id !== this.storage.active || bounds === undefined) page.view.setVisible(false)
    }
    if (bounds === undefined) return
    const site = this.storage.sites.find(entry => entry.id === this.storage.active)
    if (site === undefined) return
    const zoom = this.owner.webContents.getZoomFactor()
    const [contentWidth = 0, contentHeight = 0] = this.owner.getContentSize()
    const x = Math.min(Math.round(bounds.x * zoom), contentWidth)
    const y = Math.min(Math.round(bounds.y * zoom), contentHeight)
    const width = Math.min(Math.round(bounds.width * zoom), contentWidth - x)
    const height = Math.min(Math.round(bounds.height * zoom), contentHeight - y)
    const page = this.views.get(site.id) ?? this.createView(site)
    page.view.setBounds({ x, y, width, height })
    page.view.setVisible(width > 0 && height > 0)
  }

  private createView(site: WorkspaceSite): SiteView {
    const browserSession = session.fromPartition(`persist:personal-app-${site.id}`)
    browserSession.setPermissionRequestHandler((_contents, _permission, callback) => { callback(false) })
    browserSession.setPermissionCheckHandler(() => false)
    browserSession.setDevicePermissionHandler(() => false)
    browserSession.setDisplayMediaRequestHandler((_details, callback) => { callback({}) })
    browserSession.webRequest.onBeforeRequest((details, callback) => {
      const protocol = new URL(details.url).protocol
      callback({ cancel: !['about:', 'data:', 'blob:'].includes(protocol) && workspaceNetworkUrl(details.url, true) === undefined })
    })

    const view = new WebContentsView({ webPreferences: webPreferences(browserSession) })
    view.setVisible(false)
    const download = (event: Electron.Event, item: Electron.DownloadItem, contents: WebContents) => {
      const owned = contents === view.webContents || [...page.popups].some(popup => popup.webContents === contents)
      if (!owned || this.storage.active !== site.id || this.bounds === undefined || this.paused) {
        event.preventDefault()
        return
      }
      item.setSaveDialogOptions({ title: 'Save download' })
      item.once('done', (_finished, state) => {
        page.notice = state === 'completed' ? 'download-completed' : 'download-failed'
        this.publish()
      })
    }
    const page: SiteView = {
      site, browserSession, view, popups: new Set(),
      stopDownloads: () => { browserSession.removeListener('will-download', download) },
    }
    this.views.set(site.id, page)
    browserSession.on('will-download', download)
    this.protect(page, view.webContents)
    const reflectPage = (): void => { this.publish() }
    view.webContents.on('did-start-loading', reflectPage)
    view.webContents.on('did-stop-loading', reflectPage)
    view.webContents.on('did-navigate', reflectPage)
    view.webContents.on('did-navigate-in-page', reflectPage)
    view.webContents.on('did-fail-load', (_event, code, _description, _url, mainFrame) => {
      if (mainFrame && code !== -3) { page.notice = 'load-failed'; this.publish() }
    })
    view.webContents.on('render-process-gone', () => { page.notice = 'load-failed'; this.publish() })
    this.owner.contentView.addChildView(view)
    this.load(page)
    return page
  }

  private protect(page: SiteView, contents: WebContents): void {
    const redirectToSystemBrowser = (url: string, canOpen: boolean): boolean => {
      const authorization = googleAuthorization(url)
      if (authorization === undefined) return false
      if (canOpen && this.storage.active === page.site.id && !this.paused && !this.owner.isDestroyed()) {
        void shell.openExternal(authorization.href).then(() => {
          page.notice = 'external-auth'
          this.publish()
        }).catch(() => {
          page.notice = 'external-auth-failed'
          this.publish()
        })
      }
      return true
    }
    // Preserve opener, POST and partition cookies for permitted site-owned popups.
    contents.setWindowOpenHandler(({ url, postBody }) => {
      if (!isSafePage(url) || this.storage.active !== page.site.id || page.popups.size >= 8 || this.paused || this.owner.isDestroyed()) {
        return { action: 'deny' }
      }
      if (redirectToSystemBrowser(url, postBody === undefined)) return { action: 'deny' }
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: this.owner, title: page.site.name, width: 820, height: 720,
          frame: true, alwaysOnTop: false, modal: false, transparent: false,
          webPreferences: webPreferences(page.browserSession),
        },
      }
    })
    contents.on('did-create-window', popup => {
      page.popups.add(popup)
      this.protect(page, popup.webContents)
      popup.once('closed', () => { page.popups.delete(popup) })
    })
    contents.on('will-frame-navigate', event => {
      if (event.isMainFrame && (!isSafePage(event.url) || redirectToSystemBrowser(event.url, true))) event.preventDefault()
    })
    contents.on('will-redirect', (event, url, _inPlace, mainFrame) => {
      if (mainFrame && (!isSafePage(url) || redirectToSystemBrowser(url, true))) event.preventDefault()
    })
    contents.on('will-attach-webview', event => { event.preventDefault() })
  }

  private load(page: SiteView): void {
    void page.view.webContents.loadURL(page.site.url).catch((error: unknown) => {
      if (!page.view.webContents.isDestroyed() && !(error instanceof Error && 'code' in error && error.code === 'ERR_ABORTED')) {
        page.notice = 'load-failed'
        this.publish()
      }
    })
  }

  private closeView(id: string): void {
    const page = this.views.get(id)
    if (page === undefined) return
    this.views.delete(id)
    page.stopDownloads()
    for (const popup of page.popups) if (!popup.isDestroyed()) popup.destroy()
    if (!this.owner.isDestroyed()) this.owner.contentView.removeChildView(page.view)
    if (!page.view.webContents.isDestroyed()) page.view.webContents.close({ waitForBeforeUnload: false })
  }

  private dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const id of this.views.keys()) this.closeView(id)
  }
}
