/** Independent GitHub Releases channel in the existing Settings center. */
import { useEffect, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { StandaloneUpdateBridge, StandaloneUpdateState } from '../types.ts'
import css from './CurrentVersionRow.module.css'

/** Read the standalone bridge from the Desktop-owned document. */
export function StandaloneUpdateRow() {
  const bridge = (globalThis as typeof globalThis & { personalDesktopUpdates?: StandaloneUpdateBridge }).personalDesktopUpdates
  const [state, setState] = useState<StandaloneUpdateState | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (bridge === undefined) return
    let current = true
    let eventReceived = false
    const stop = bridge.subscribe(value => { eventReceived = true; setState(value) })
    void bridge.status().then(value => {
      if (current && !eventReceived) setState(value)
    }).catch(() => { if (current) setFailed(true) })
    return () => { current = false; stop() }
  }, [bridge])

  if (bridge === undefined || state === null) return null
  const zh = document.documentElement.lang.startsWith('zh')
  const text = (en: string, cn: string): string => zh ? cn : en
  const run = (action: Parameters<StandaloneUpdateBridge['action']>[0]): void => {
    setFailed(false)
    void bridge.action(action).catch(() => { setFailed(true) })
  }
  const status = {
    idle: '',
    checking: text('Checking for updates…', '正在检查更新…'),
    'check-failed': text('Update check failed. Try again.', '检查更新失败，请重试。'),
    unavailable: text('No published installer is available.', '当前没有已发布的安装包。'),
    current: text('You have the latest version.', '当前已是最新版本。'),
    available: text('An update is available.', '有可用更新。'),
    downloading: text('Downloading…', '正在下载…'),
    'download-failed': text('Download or verification failed. Try again.', '下载或校验失败，请重试。'),
    ready: text('The installer passed SHA-256 verification.', '安装包已通过 SHA-256 校验。'),
  }[state.phase]
  return (
    <div className={css.row}>
      <div>{text('Installed', '当前版本')} {state.currentVersion}</div>
      {state.latestVersion && <div>{text('Latest release', '最新版本')} {state.latestVersion}</div>}
      <div role="status">{status}</div>
      {state.phase === 'downloading' && <progress aria-label={status} max={100} value={state.progress ?? 0} />}
      {state.notes && (
        <details>
          <summary>{text('Release notes', '更新日志')}</summary>
          <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{state.notes}</div>
        </details>
      )}
      {failed && <div role="alert">{text('The update action failed.', '无法完成更新操作。')}</div>}
      {state.phase !== 'ready' && <Button variant="outline" disabled={state.phase === 'checking' || state.phase === 'downloading'}
        onClick={() => { run('check') }}>{text('Check for updates', '检查更新')}</Button>}
      {(state.phase === 'available' || state.phase === 'download-failed')
        && <Button variant="outline" onClick={() => { run('download') }}>{text('Download installer', '下载安装包')}</Button>}
      {state.phase === 'ready' && <Button variant="outline" onClick={() => { run('install') }}>{text('Install update', '安装更新')}</Button>}
      <Button variant="outline" onClick={() => { run('releases') }}>{text('Open GitHub Releases', '打开 GitHub Releases')}</Button>
    </div>
  )
}
