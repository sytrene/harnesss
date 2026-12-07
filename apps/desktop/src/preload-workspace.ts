/** The workspace chrome lives in the owned app document. Remote views receive no preload. */
import { ipcRenderer } from 'electron'
import { WINDOWS_TITLEBAR_HEIGHT } from './windows-layout.ts'
import { DEFAULT_SITES, HARNESS, WORKSPACE_IPC, type WorkspaceRail, type WorkspaceRequest, type WorkspaceSnapshot } from './workspace-model.ts'

const style = `
:host {
  --ink:var(--dsw-alias-label-primary,#222); --muted:var(--dsw-alias-label-secondary,#666); --rail:var(--dsw-specific-sidebar-fill,#f5f5f5); --line:var(--dsw-alias-border-l3,#ddd); --surface:var(--dsw-alias-button-elevated-fill,#fff);
  --hover:var(--dsw-alias-interactive-bg-hover,#e9edf4); --active:var(--dsw-alias-interactive-bg-hover,#e2e9fb); --accent:var(--dsw-alias-label-primary,#263d78); --alert:#a43d3d;
  position:fixed; inset:0; z-index:30; pointer-events:none;
  color:var(--ink); font:inherit;
}
:host-context(body[data-ds-dark-theme]) {
  --alert:#ffabab;
}
* { box-sizing:border-box }
[hidden] { display:none!important }
button,input { font:inherit }
button { color:inherit; background:transparent; border:0; cursor:pointer; border-radius:8px }
button:hover:not(:disabled) { background:var(--hover) }
button:disabled { opacity:.38; cursor:default }
button:focus-visible,input:focus-visible { outline:2px solid var(--accent); outline-offset:2px }
aside { pointer-events:auto; position:absolute; inset:var(--caption) auto 0 0; width:var(--rail-width);
  display:flex; flex-direction:column; gap:14px; background:var(--rail); border-right:1px solid var(--line);
  padding:8px 6px 10px; overflow:auto }
.brand { display:flex; align-items:center; gap:9px; padding:3px 6px 10px; font-size:13px; font-weight:650 }
.mark { display:inline-grid; place-items:center; width:27px; height:27px; flex:none; border-radius:8px;
  color:white; background:#273f7e; font-weight:700; font-size:13px }
nav { display:flex; flex-direction:column; gap:4px }
.nav-button { display:flex; align-items:center; gap:9px; min-height:38px; padding:6px 8px; text-align:left;
  flex:1; min-width:0; font-weight:500 }
.nav-button[aria-current="page"] { color:var(--accent); background:var(--active) }
.badge { width:23px; height:23px; flex:none; border-radius:7px; display:grid; place-items:center; font-size:11px;
  font-weight:700; color:var(--accent); background:var(--surface); border:1px solid var(--line) }
.nav-name,.brand-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
.row { display:flex; align-items:center; min-width:0; gap:3px }
.remove { width:28px; height:30px; font-size:17px; color:var(--muted); flex:none }
.utility { display:flex; flex-direction:column; gap:4px; margin-top:auto; padding-top:8px }
.utility button { min-height:34px; text-align:left; padding:5px 8px }
.utility button span:first-child { display:inline-block; width:27px; color:var(--accent); font-size:16px }
.group-label { padding:10px 8px 4px; font-size:11px; font-weight:650; color:var(--muted) }
form { display:grid; gap:9px; padding:10px 8px; border:1px solid var(--line); border-radius:10px; background:var(--surface) }
label { display:grid; gap:3px; font-size:11px; color:var(--muted) }
input { min-width:0; width:100%; color:var(--ink); border:1px solid var(--line); background:var(--surface);
  border-radius:6px; padding:6px 7px }
.form-actions { display:flex; gap:5px }
.form-actions button { min-height:28px; padding:4px 8px }
.primary { color:white; background:#34549c }
.primary:hover:not(:disabled) { color:white; background:#2b4682 }
.toolbar { pointer-events:auto; position:absolute; top:var(--caption); right:0; left:var(--rail-width);
  background:var(--surface); border-bottom:1px solid var(--line); display:flex; gap:6px;
  align-items:center; padding:0 11px; height:50px }
.tool { padding:0; min-width:31px; height:31px; font-size:17px }
.origin { flex:1; min-width:0; padding:6px 11px; background:var(--rail); border:1px solid var(--line);
  border-radius:7px; color:var(--muted); font-size:12px; user-select:text; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
.status { color:var(--muted); font-size:11px; max-width:34%; line-height:1.15 }
.viewport { position:absolute; inset:calc(var(--caption) + 50px) 0 0 var(--rail-width); background:var(--surface) }
.recovery { pointer-events:auto; position:absolute; top:var(--recovery-top); left:4px; -webkit-app-region:no-drag; z-index:1;
  width:26px; height:28px; color:var(--ink); background:var(--rail); border:1px solid var(--line) }
:host([data-rail="icons"]) :is(.brand-name,.nav-name,.group-label,.utility,.remove,.mark) { display:none }
:host([data-rail="icons"]) .nav-button { justify-content:center; padding-inline:0 }
:host([data-rail="icons"]) .brand { padding-inline:0; justify-content:center }
:host([data-rail="hidden"]) aside { display:none }
.error { margin:0; font-size:11px; color:var(--alert); overflow-wrap:anywhere }
@media(max-width:750px) { aside { padding-inline:8px } .brand { padding-left:5px } }
`

const copy = {
  en: {
    sites: 'Web apps', custom: 'Custom', add: 'Add website', name: 'Name', url: 'HTTPS address',
    prefs: 'App navigation', expanded: 'Show labels', icons: 'Show icons', hidden: 'Hide app navigation',
    harness: 'Return to Harness', cancel: 'Cancel', save: 'Add', remove: 'Remove',
    removeConfirm: 'Remove this Web App and clear its local sign-in data?',
    home: 'Website home', back: 'Back', forward: 'Forward', reload: 'Reload',
    loading: 'Loading…', failed: 'Page failed to load', saved: 'Download saved', interrupted: 'Download did not finish',
    external: 'Open website in system browser', unavailable: 'Could not open Web Apps.',
  },
  zh: {
    sites: '网页应用', custom: '自定义', add: '添加网站', name: '名称', url: 'HTTPS 网址',
    prefs: '应用导航', expanded: '显示名称', icons: '仅显示图标', hidden: '隐藏应用导航',
    harness: '返回 Harness', cancel: '取消', save: '添加', remove: '移除',
    removeConfirm: '移除此网页应用，并清除它的本地登录数据？',
    home: '网站首页', back: '返回', forward: '前进', reload: '刷新',
    loading: '加载中…', failed: '页面加载失败', saved: '下载已保存', interrupted: '下载未完成',
    external: '在系统浏览器打开网站', unavailable: '无法打开网页应用。',
  },
} as const

function label() { return document.documentElement.lang.startsWith('zh') ? copy.zh : copy.en }

function invoke(request: WorkspaceRequest): Promise<WorkspaceSnapshot | null> {
  return ipcRenderer.invoke(WORKSPACE_IPC.request, request) as Promise<WorkspaceSnapshot | null>
}

function element<K extends keyof HTMLElementTagNameMap>(
  name: K, className?: string, text?: string,
): HTMLElementTagNameMap[K] {
  const result = document.createElement(name)
  if (className !== undefined) result.className = className
  if (text !== undefined) result.textContent = text
  return result
}

function button(text: string, className = '', description = text): HTMLButtonElement {
  const result = element('button', className, text)
  result.type = 'button'
  result.title = description
  result.setAttribute('aria-label', description)
  return result
}

function mount(root: HTMLElement, initial: WorkspaceSnapshot): void {
  const host = element('div')
  host.id = 'personal-workspace'
  const shadow = host.attachShadow({ mode: 'closed' })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(style)
  shadow.adoptedStyleSheets = [sheet]
  const aside = element('aside')
  document.documentElement.dataset.personalDesktop = 'true'
  const brand = element('div', 'brand')
  brand.append(element('span', 'mark', 'P'), element('span', 'brand-name', 'Personal AI Desktop'))
  const nav = element('nav')
  const utility = element('div', 'utility')
  const add = button('＋')
  const railToggle = button('☰')
  brand.prepend(railToggle)
  const error = element('p', 'error')
  error.setAttribute('role', 'alert')
  error.hidden = true
  const form = element('form')
  form.hidden = true
  const nameLabel = element('label')
  const urlLabel = element('label')
  const name = element('input')
  name.required = true
  name.maxLength = 48
  const url = element('input')
  url.required = true
  url.type = 'url'
  url.placeholder = 'https://'
  const actions = element('div', 'form-actions')
  const save = button('', 'primary')
  save.type = 'submit'
  const cancel = button('')
  actions.append(save, cancel)
  form.append(nameLabel, urlLabel, actions)
  utility.append(error, form, add)
  aside.append(brand, nav, utility)
  const toolbar = element('div', 'toolbar')
  const recovery = button('☰', 'recovery')
  const showRail = button('☰', 'tool')
  const returnToHarness = button('⌂', 'tool')
  const back = button('‹', 'tool')
  const forward = button('›', 'tool')
  const reload = button('↻', 'tool')
  const home = button('⌂', 'tool')
  const external = button('↗', 'tool')
  const origin = element('span', 'origin')
  const status = element('span', 'status')
  status.setAttribute('role', 'status')
  toolbar.append(returnToHarness, showRail, back, forward, reload, home, origin, status, external)
  const viewport = element('div', 'viewport')
  viewport.setAttribute('aria-hidden', 'true')
  shadow.append(aside, toolbar, viewport, recovery)
  document.body.append(host)

  let snapshot = initial
  let navKey = ''
  let webRail: WorkspaceRail = 'hidden'
  const railMode = (): WorkspaceRail => snapshot.active === HARNESS ? snapshot.rail : webRail
  let frame = 0
  function setError(text: string): void {
    error.textContent = text
    error.hidden = text === ''
  }
  function send(action: WorkspaceRequest): void {
    setError('')
    void invoke(action).catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message.replace(/^Error invoking remote method '[^']+': Error: /u, '') : label().unavailable)
    })
  }
  function layout(): void {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      const variables = document.documentElement.dataset
      const caption = variables.fullscreen === 'true' ? 0
        : process.platform === 'win32' ? WINDOWS_TITLEBAR_HEIGHT : process.platform === 'darwin' ? 44 : 0
      const mode = railMode()
      const web = snapshot.active !== HARNESS
      const rail = mode === 'expanded' ? (innerWidth <= 750 ? 150 : 184) : mode === 'icons' ? 48 : 0
      host.dataset.rail = mode
      recovery.hidden = web || mode !== 'hidden'
      const names = label()
      railToggle.title = mode === 'expanded' ? names.icons : names.hidden
      railToggle.setAttribute('aria-label', railToggle.title)
      recovery.title = names.expanded
      recovery.setAttribute('aria-label', names.expanded)
      // Reserve a small control gutter only for Harness when its application rail is hidden.
      const inset = !web && mode === 'hidden' && caption === 0 ? 32 : rail
      host.style.setProperty('--recovery-top', caption === 0 ? '2px' : '3px')
      host.style.setProperty('--rail-width', `${rail}px`)
      host.style.setProperty('--caption', `${caption}px`)
      root.style.marginLeft = `${inset}px`
      root.style.width = `calc(100% - ${inset}px)`
      const { x, y, width, height } = viewport.getBoundingClientRect()
      void invoke({ kind: 'layout', bounds: { x, y, width, height } }).catch(() => undefined)
    })
  }
  function render(current: WorkspaceSnapshot): void {
    const activeChanged = current.active !== snapshot.active
    const previousRail = snapshot.rail
    if (activeChanged) webRail = 'hidden'
    snapshot = current
    const names = label()
    const key = JSON.stringify([names.sites, current.active, current.sites])
    if (key !== navKey) {
      navKey = key
      const previousFocus = (shadow.activeElement as HTMLElement | null)?.dataset.focus
      const addSite = (id: string, title: string, removable: boolean): void => {
        const row = element('div', 'row')
        const link = button('', 'nav-button', title)
        link.dataset.focus = id
        link.append(element('span', 'badge', title[0]), element('span', 'nav-name', title))
        if (id === current.active) link.setAttribute('aria-current', 'page')
        link.onclick = () => { form.hidden = true; send({ kind: 'select', id }) }
        row.append(link)
        if (removable) {
          const remove = button('×', 'remove', `${names.remove} ${title}`)
          remove.onclick = () => { if (window.confirm(names.removeConfirm)) send({ kind: 'remove', id }) }
          row.append(remove)
        }
        nav.append(row)
      }
      nav.setAttribute('aria-label', names.sites)
      nav.replaceChildren()
      addSite(HARNESS, 'Harness', false)
      nav.append(element('div', 'group-label', names.sites))
      for (const site of current.sites.filter(site => DEFAULT_SITES.some(item => item.id === site.id))) {
        addSite(site.id, site.name, false)
      }
      const custom = current.sites.filter(site => site.id.startsWith('custom-'))
      if (custom.length > 0) nav.append(element('div', 'group-label', names.custom))
      for (const site of custom) addSite(site.id, site.name, true)
      if (previousFocus !== undefined) {
        const replacement = Array.from(nav.querySelectorAll('button')).find(link => link.dataset.focus === previousFocus)
        replacement?.focus({ preventScroll: true })
      }
      const markUtility = (control: HTMLButtonElement, symbol: string, caption: string): void => {
        control.replaceChildren(element('span', '', symbol), element('span', '', caption))
        control.setAttribute('aria-label', caption)
      }
      markUtility(add, '＋', names.add)
      for (const control of [railToggle, recovery, showRail]) {
        control.title = names.prefs
        control.setAttribute('aria-label', names.prefs)
      }
      returnToHarness.title = names.harness
      returnToHarness.setAttribute('aria-label', names.harness)
      nameLabel.replaceChildren(document.createTextNode(names.name), name)
      urlLabel.replaceChildren(document.createTextNode(names.url), url)
      save.textContent = names.save
      cancel.textContent = names.cancel
      for (const [control, caption] of [[back, names.back], [forward, names.forward], [reload, names.reload], [home, names.home], [external, names.external]] as const) {
        control.title = caption
        control.setAttribute('aria-label', caption)
      }
    }
    const site = current.active !== HARNESS
    if (activeChanged || root.style.visibility === '') {
      root.style.visibility = site ? 'hidden' : 'visible'
      root.inert = site
    }
    toolbar.hidden = !site
    viewport.hidden = !site
    origin.textContent = current.page?.url ?? current.sites.find(item => item.id === current.active)?.url ?? ''
    back.disabled = !current.page?.back
    forward.disabled = !current.page?.forward
    reload.disabled = current.page === undefined
    home.disabled = current.page === undefined
    const notice = current.page?.notice
    status.textContent = current.page?.pending ? names.loading
      : notice === 'load-failed' ? names.failed : notice === 'download-completed' ? names.saved
        : notice === 'download-failed' ? names.interrupted : ''
    if (activeChanged || previousRail !== current.rail) layout()
  }

  function setRail(mode: WorkspaceRail): void {
    form.hidden = true
    if (snapshot.active === HARNESS) send({ kind: 'rail', mode })
    else {
      webRail = mode
      layout()
    }
  }

  railToggle.onclick = () => {
    const mode = railMode()
    setRail(mode === 'expanded' ? 'icons' : 'hidden')
  }
  recovery.onclick = () => { setRail('expanded') }
  showRail.onclick = () => { setRail(webRail === 'hidden' ? 'expanded' : 'hidden') }
  returnToHarness.onclick = () => { send({ kind: 'select', id: HARNESS }) }
  add.onclick = () => { form.hidden = !form.hidden; if (!form.hidden) name.focus(); setError('') }
  cancel.onclick = () => { form.hidden = true; setError(''); add.focus() }
  back.onclick = () => { send({ kind: 'back' }) }
  forward.onclick = () => { send({ kind: 'forward' }) }
  reload.onclick = () => { send({ kind: 'reload' }) }
  home.onclick = () => { send({ kind: 'home' }) }
  external.onclick = () => { send({ kind: 'external' }) }
  form.onsubmit = event => {
    event.preventDefault()
    save.disabled = true
    setError('')
    void invoke({ kind: 'add', name: name.value, url: url.value }).then(() => {
      form.reset()
      form.hidden = true
    }).catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message.replace(/^Error invoking remote method '[^']+': Error: /u, '') : label().unavailable)
    }).finally(() => { save.disabled = false })
  }
  const receive = (_event: Electron.IpcRendererEvent, current: WorkspaceSnapshot): void => { render(current) }
  ipcRenderer.on(WORKSPACE_IPC.changed, receive)
  const language = new MutationObserver(() => { render(snapshot); layout() })
  language.observe(document.documentElement, { attributes: true, attributeFilter: ['lang', 'data-fullscreen'] })
  window.addEventListener('resize', layout)
  window.addEventListener('pagehide', () => {
    language.disconnect()
    window.removeEventListener('resize', layout)
    ipcRenderer.off(WORKSPACE_IPC.changed, receive)
    cancelAnimationFrame(frame)
  }, { once: true })
  render(initial)
  layout()
}

export function installWorkspaceChrome(): void {
  const ready = (): void => {
    const root = document.getElementById('root')
    if (root === null) return
    void invoke({ kind: 'state' }).then(snapshot => {
      if (snapshot !== null && root.isConnected) mount(root, snapshot)
    }).catch((error: unknown) => { console.error('Personal AI Desktop: workspace preferences unavailable', error) })
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready, { once: true })
  else ready()
}
