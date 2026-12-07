/** Validated workspace storage, separate from provider and browser storage. */
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { DEFAULT_SITES, HARNESS, type WorkspaceRail, type WorkspaceSite } from './workspace-model.ts'

const CUSTOM_ID = /^custom-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u
const MAX_CUSTOM_SITES = 48

/** Public network destinations for isolated sites. Disallow ambiguous bare addresses and local hosts. */
export function workspaceNetworkUrl(value: unknown, webSocket = false): URL | undefined {
  if (typeof value !== 'string' || value.length > 8192 || !URL.canParse(value)) return undefined
  const url = new URL(value)
  if (url.protocol !== 'https:' && !(webSocket && url.protocol === 'wss:')) return undefined
  const host = url.hostname.replace(/\.$/u, '')
  if (url.username || url.password || !host.includes('.') || host.endsWith('.localhost') ||
      host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.home.arpa') || isIP(host)) return undefined
  return url
}

function customSite(name: unknown, url: unknown, id: string): WorkspaceSite {
  const trimmed = typeof name === 'string' ? name.trim() : ''
  const target = workspaceNetworkUrl(url)
  if (trimmed.length === 0 || trimmed.length > 48 || /[\p{Cc}\p{Cf}]/u.test(trimmed) || target === undefined) {
    throw new Error('Enter a name (up to 48 characters) and a public HTTPS address.')
  }
  return { id, name: trimmed, url: target.href }
}

/** Validate a persisted or renderer-supplied navigation mode. */
export function isWorkspaceRail(value: unknown): value is WorkspaceRail {
  return value === 'expanded' || value === 'icons' || value === 'hidden'
}

interface SavedWorkspace {
  readonly version: 1
  readonly active: string
  readonly rail: WorkspaceRail
  readonly custom: readonly WorkspaceSite[]
}

function decode(text: string): SavedWorkspace {
  const value: unknown = JSON.parse(text)
  if (typeof value !== 'object' || value === null || !('version' in value) || value.version !== 1 ||
      !('active' in value) || typeof value.active !== 'string' || !('custom' in value) ||
      !Array.isArray(value.custom) || value.custom.length > MAX_CUSTOM_SITES) {
    throw new Error('The Web Apps configuration is invalid.')
  }
  const custom = (value.custom as unknown[]).map(site => {
    if (typeof site !== 'object' || site === null || !('id' in site) ||
        typeof site.id !== 'string' || !CUSTOM_ID.test(site.id) || !('name' in site) || !('url' in site)) {
      throw new Error('The Web Apps configuration contains an invalid entry.')
    }
    return customSite(site.name, site.url, site.id)
  })
  if (new Set(custom.map(site => site.id)).size !== custom.length) throw new Error('Duplicate Web App identifiers.')
  const active = [...DEFAULT_SITES, ...custom].some(site => site.id === value.active) ? value.active : HARNESS
  const rail = 'rail' in value && isWorkspaceRail(value.rail) ? value.rail : 'icons'
  return { version: 1, active, custom, rail }
}

export class WorkspaceStorage {
  static async open(path: string): Promise<WorkspaceStorage> {
    let data: SavedWorkspace
    try { data = decode(await readFile(path, 'utf8')) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      data = { version: 1, active: HARNESS, custom: [], rail: 'icons' }
    }
    return new WorkspaceStorage(path, data)
  }

  private constructor(private readonly path: string, private data: SavedWorkspace) {}

  get active(): string { return this.data.active }
  get rail(): WorkspaceRail { return this.data.rail }
  get sites(): readonly WorkspaceSite[] { return [...DEFAULT_SITES, ...this.data.custom] }

  async setRail(rail: WorkspaceRail): Promise<void> {
    if (rail !== this.rail) await this.save({ ...this.data, rail })
  }

  async select(id: string): Promise<void> {
    if (id !== HARNESS && !this.sites.some(site => site.id === id)) throw new Error('Web App not found.')
    if (id !== this.active) await this.save({ ...this.data, active: id })
  }

  async add(name: unknown, url: unknown, select = true): Promise<void> {
    if (this.data.custom.length >= MAX_CUSTOM_SITES) throw new Error('The Web Apps list is full.')
    const site = customSite(name, url, `custom-${randomUUID()}`)
    await this.save({ ...this.data, custom: [...this.data.custom, site], active: select ? site.id : this.active })
  }

  async remove(id: string): Promise<void> {
    if (!this.data.custom.some(site => site.id === id)) throw new Error('Only custom Web Apps can be removed.')
    await this.save({
      ...this.data,
      active: this.active === id ? HARNESS : this.active,
      custom: this.data.custom.filter(site => site.id !== id),
    })
  }

  private async save(next: SavedWorkspace): Promise<void> {
    await writeFileAtomic(this.path, JSON.stringify(next, undefined, 2) + '\n', { mode: 0o600 })
    this.data = next
  }
}
