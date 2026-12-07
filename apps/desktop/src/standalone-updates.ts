/** Optional, user-initiated installer handoff for the independent Windows edition. */
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { gt, valid } from 'semver'
import type { StandaloneUpdateState } from '@deepseek-ai/dsh-client-ui-settings-general/types'

const REPOSITORY = 'https://github.com/sytrene/harnesss'
export const PERSONAL_RELEASES = `${REPOSITORY}/releases`
const RELEASE_API = 'https://api.github.com/repos/sytrene/harnesss/releases/latest'
const MAX_INSTALLER = 1024 * 1024 * 1024

interface PublishedUpdate {
  readonly version: string
  readonly notes: string
  readonly installer: string
  readonly installerUrl: string
  readonly checksumUrl: string
  readonly size: number
}

type Transport = typeof fetch

/** Accept only matching assets from a published release of the Personal AI Desktop project. */
export function personalRelease(value: unknown): PublishedUpdate | undefined {
  if (value === null || typeof value !== 'object') return
  const { tag_name: tag, draft, prerelease, body, assets } = value as Record<string, unknown>
  if (typeof tag !== 'string' || !tag.startsWith('personal-v') || draft !== false || prerelease !== false
      || !Array.isArray(assets)) return
  const version = valid(tag.slice('personal-v'.length))
  if (version === null || tag !== `personal-v${version}`) return
  const installer = `personal-ai-desktop-${version}-win-x64-standalone-unsigned.exe`
  const asset = (name: string): { url: string, size: number } | undefined => {
    const url = `${PERSONAL_RELEASES}/download/${tag}/${name}`
    const row = (assets as unknown[]).find(entry => entry !== null && typeof entry === 'object'
      && 'name' in entry && entry.name === name && 'browser_download_url' in entry && entry.browser_download_url === url)
    if (row === undefined || !('size' in (row as object))) return
    const { size } = row as { size: unknown }
    return typeof size === 'number' && Number.isSafeInteger(size) && size > 0 ? { url, size } : undefined
  }
  const exe = asset(installer)
  const checksum = asset('SHA256SUMS.txt')
  if (exe === undefined || exe.size > MAX_INSTALLER || checksum === undefined || checksum.size > 4096) return
  return { version, notes: typeof body === 'string' ? body.slice(0, 24_000) : '', installer,
    installerUrl: exe.url, checksumUrl: checksum.url, size: exe.size }
}

/** Parse exactly one SHA-256 entry for the installer selected from the same release. */
export function personalChecksum(body: string, installer: string): string {
  const parts = /^([a-fA-F0-9]{64}) {2}([^\r\n]+)\r?\n?$/u.exec(body)
  if (parts?.[2] !== installer) throw new Error('Invalid installer checksum file.')
  return parts[1]!.toLowerCase()
}

async function* bytes(response: Response): AsyncGenerator<Uint8Array> {
  if (response.body === null) throw new Error('Missing release response body.')
  const reader = response.body.getReader()
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) return
      yield next.value
    }
  } finally { await reader.cancel().catch(() => undefined) }
}

async function smallText(response: Response, maximum: number): Promise<string> {
  let size = 0
  const chunks: Uint8Array[] = []
  for await (const chunk of bytes(response)) {
    size += chunk.byteLength
    if (size > maximum) throw new Error('Release response is too large.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size).toString('utf8')
}

async function downloadResponse(fetcher: Transport, url: string, signal: AbortSignal): Promise<Response> {
  for (let hop = 0; hop < 4; hop++) {
    const destination = new URL(url)
    if (destination.protocol !== 'https:' || destination.port || destination.username || destination.password
        || !['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(destination.hostname)) {
      throw new Error('Unexpected release asset destination.')
    }
    const response = await fetcher(url, { signal, redirect: 'manual' })
    if (response.ok) return response
    const location = response.headers.get('location')
    await response.body?.cancel().catch(() => undefined)
    if (response.status < 300 || response.status >= 400 || location === null) throw new Error('Release asset unavailable.')
    url = new URL(location, destination).href
  }
  throw new Error('Too many release asset redirects.')
}

/** Own the release selection, verified download path and progress in the Electron main process. */
export class StandaloneUpdates {
  private readonly cancel = new AbortController()
  private selected: PublishedUpdate | undefined
  private downloaded: { path: string, checksum: string } | undefined

  state: StandaloneUpdateState

  constructor(private readonly version: string, private readonly temp: string,
    private readonly publish: (state: StandaloneUpdateState) => void, private readonly transport: Transport = fetch) {
    this.state = { phase: 'idle', currentVersion: version }
  }

  private change(phase: StandaloneUpdateState['phase'], extra: Partial<StandaloneUpdateState> = {}): void {
    this.state = { phase, currentVersion: this.version, ...this.selected === undefined ? {} : {
      latestVersion: this.selected.version, notes: this.selected.notes,
    }, ...extra }
    this.publish(this.state)
  }

  async check(): Promise<void> {
    if (['checking', 'downloading', 'ready'].includes(this.state.phase)) return
    this.change('checking')
    this.selected = undefined
    try {
      const response = await this.transport(RELEASE_API, { redirect: 'error', signal: AbortSignal.any([
        this.cancel.signal, AbortSignal.timeout(15_000),
      ]), headers: { accept: 'application/vnd.github+json' } })
      if (response.status === 404) { this.change('unavailable'); return }
      if (!response.ok) throw new Error('Release check failed.')
      const candidate = personalRelease(JSON.parse(await smallText(response, 512 * 1024)) as unknown)
      if (candidate === undefined) { this.change('unavailable'); return }
      this.selected = candidate
      this.change(valid(this.version) !== null && gt(candidate.version, this.version) ? 'available' : 'current')
    } catch {
      this.change('check-failed')
    }
  }

  async download(): Promise<void> {
    const selected = this.selected
    if (selected === undefined || (this.state.phase !== 'available' && this.state.phase !== 'download-failed')) return
    this.change('downloading', { progress: 0 })
    let directory: string | undefined
    try {
      const signal = AbortSignal.any([this.cancel.signal, AbortSignal.timeout(10 * 60_000)])
      const checksum = await downloadResponse(this.transport, selected.checksumUrl, signal)
      const expected = personalChecksum(await smallText(checksum, 4096), selected.installer)
      const response = await downloadResponse(this.transport, selected.installerUrl, signal)
      directory = await mkdtemp(join(this.temp, 'personal-desktop-update-'))
      const path = join(directory, selected.installer)
      const hash = createHash('sha256')
      let length = 0
      let lastProgress = 0
      const verify = new Transform({
        transform: (chunk: Buffer, _encoding, done) => {
          length += chunk.length
          if (length > selected.size) { done(new Error('Unexpected installer length.')); return }
          hash.update(chunk)
          const progress = Math.floor(length * 100 / selected.size)
          if (progress > lastProgress) {
            lastProgress = progress
            this.change('downloading', { progress })
          }
          done(null, chunk)
        },
      })
      await pipeline(Readable.from(bytes(response)), verify, createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal })
      if (length !== selected.size || hash.digest('hex') !== expected) throw new Error('Installer verification failed.')
      if (process.platform === 'win32') {
        // Preserve Windows internet-origin checks for an installer downloaded outside an OS browser.
        await writeFile(`${path}:Zone.Identifier`,
          `[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=${selected.installerUrl}\r\n`, { flag: 'wx' })
      }
      this.downloaded = { path, checksum: expected }
      this.change('ready')
    } catch {
      if (directory !== undefined) await rm(directory, { recursive: true, force: true }).catch(() => undefined)
      this.change('download-failed')
    }
  }

  /** The caller shows its confirmation before opening this verified installer. */
  async installerPath(): Promise<string | undefined> {
    if (this.downloaded === undefined) return undefined
    const { path, checksum } = this.downloaded
    const hash = createHash('sha256')
    try {
      for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
      if (hash.digest('hex') === checksum) return path
    } catch { /* A missing or unreadable installer must be downloaded again. */ }
    this.downloaded = undefined
    this.change('download-failed')
    return undefined
  }

  stop(): void { this.cancel.abort() }
}
