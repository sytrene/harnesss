/** Personal workspace preferences in the Harness General settings section. */
import { useEffect, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './CurrentVersionRow.module.css'

type Rail = 'expanded' | 'icons' | 'hidden'
interface WebApp { readonly id: string, readonly name: string, readonly url: string }
interface WorkspaceSettings { readonly rail: Rail, readonly sites: readonly WebApp[] }
interface WorkspaceBridge {
  state(): Promise<WorkspaceSettings | null>
  setRail(mode: Rail): Promise<WorkspaceSettings | null>
  add(name: string, url: string): Promise<WorkspaceSettings | null>
  remove(id: string): Promise<WorkspaceSettings | null>
}

/** Manage the personal rail and the list of isolated Web Apps. */
export function StandaloneWorkspaceRow() {
  const bridge = (globalThis as typeof globalThis & { personalWorkspaceSettings?: WorkspaceBridge }).personalWorkspaceSettings
  const [state, setState] = useState<WorkspaceSettings | null>(null)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [remove, setRemove] = useState<WebApp | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let current = true
    void bridge?.state().then(value => { if (current) setState(value) })
      .catch(() => { if (current) setFailed(true) })
    return () => { current = false }
  }, [bridge])
  if (bridge === undefined || state === null) return null

  const zh = document.documentElement.lang.startsWith('zh')
  const text = (en: string, cn: string): string => zh ? cn : en
  const change = (run: () => Promise<WorkspaceSettings | null>, done?: () => void): void => {
    setBusy(true)
    setFailed(false)
    void run().then(value => { setState(value); done?.() })
      .catch(() => { setFailed(true) }).finally(() => { setBusy(false) })
  }
  const cancel = (): void => { setRemove(null) }

  return (
    <div className={css.row}>
      <label>
        {text('Application navigation', '应用导航')}{' '}
        <select value={state.rail} disabled={busy} onChange={event => {
          const mode = event.target.value as Rail
          change(() => bridge.setRail(mode))
        }}>
          <option value="expanded">{text('Show labels', '显示名称')}</option>
          <option value="icons">{text('Show icons', '仅显示图标')}</option>
          <option value="hidden">{text('Hide', '隐藏')}</option>
        </select>
      </label>
      <p>{text('Web apps', '网页应用')}</p>
      <ul>
        {state.sites.map(site => (
          <li key={site.id}>
            {site.name}{' '}
            {site.id.startsWith('custom-') && <Button variant="outline" disabled={busy} onClick={() => { setRemove(site) }}>
              {text('Remove', '移除')}
            </Button>}
          </li>
        ))}
      </ul>
      <form onSubmit={event => {
        event.preventDefault()
        change(() => bridge.add(name, url), () => { setName(''); setUrl('') })
      }}>
        <label>{text('Name', '名称')}{' '}
          <input required maxLength={48} value={name} onChange={event => { setName(event.target.value) }} />
        </label>{' '}
        <label>{text('HTTPS address', 'HTTPS 网址')}{' '}
          <input type="url" required value={url} onChange={event => { setUrl(event.target.value) }} />
        </label>{' '}
        <Button variant="outline" type="submit" disabled={busy}>{text('Add website', '添加网站')}</Button>
      </form>
      {failed && <p role="alert">{text('Could not save Web Apps settings. Use a name and a public HTTPS address.', '无法保存网页应用设置。请填写名称和公开的 HTTPS 网址。')}</p>}
      {remove !== null && <Modal open tone="warning" title={text('Remove Web App?', '移除网页应用？')}
        description={text(`Remove ${remove.name} and clear its saved sign-in data?`, `移除 ${remove.name} 并清除其保存的登录数据？`)}
        closeLabel={text('Cancel', '取消')} onClose={cancel} footer={<>
          <Button variant="outline" data-modal-autofocus disabled={busy} onClick={cancel}>{text('Cancel', '取消')}</Button>
          <Button variant="primary" disabled={busy} onClick={() => { change(() => bridge.remove(remove.id), cancel) }}>
            {text('Remove', '移除')}
          </Button>
        </>} />}
    </div>
  )
}
