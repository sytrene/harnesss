import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { PERSONAL_RELEASES, StandaloneUpdates, personalRelease } from '../src/standalone-updates.ts'

const version = '0.2.3-alpha.4.20261207.5.1'
const name = `personal-ai-desktop-${version}-win-x64-standalone-unsigned.exe`
const release = `${PERSONAL_RELEASES}/download/personal-v${version}`
const payload = 'example installer bytes'
const checksum = createHash('sha256').update(payload).digest('hex')

function metadata() {
  return {
    tag_name: `personal-v${version}`, draft: false, prerelease: false, body: 'New version',
    assets: [
      { name, browser_download_url: `${release}/${name}`, size: payload.length },
      { name: 'SHA256SUMS.txt', browser_download_url: `${release}/SHA256SUMS.txt`, size: 150 },
    ],
  }
}

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})
async function controller(fetcher: typeof fetch) {
  const directory = await mkdtemp(join(tmpdir(), 'update-test-'))
  directories.push(directory)
  const publish = vi.fn()
  return { updater: new StandaloneUpdates('0.2.3-alpha.4.20261207.4.1', directory, publish, fetcher), publish }
}

it('uses only matching assets from the independent stable release', () => {
  expect(personalRelease(metadata())).toMatchObject({ version, installer: name })
  expect(personalRelease({ ...metadata(), draft: true })).toBeUndefined()
  expect(personalRelease({ ...metadata(), tag_name: 'v' + version })).toBeUndefined()
  const other = metadata()
  other.assets[0]!.browser_download_url = 'https://example.org/latest.exe'
  expect(personalRelease(other)).toBeUndefined()
})

it('reports progress, verifies the asset, and refuses handoff if the file has since changed', async () => {
  const fixture = vi.fn(async (url: URL | RequestInfo) => {
    if (String(url).includes('api.github.com')) return Response.json(metadata())
    if (String(url).endsWith('SHA256SUMS.txt')) return new Response(`${checksum}  ${name}\r\n`)
    return new Response(payload)
  })
  const { updater, publish } = await controller(fixture)
  await updater.check()
  expect(updater.state).toMatchObject({ phase: 'available', latestVersion: version, notes: 'New version' })
  await updater.download()
  expect(publish).toHaveBeenCalledWith(expect.objectContaining({ phase: 'downloading', progress: 100 }))
  const result = await updater.installerPath()
  expect(result).toBeDefined()
  expect(await readFile(result!, 'utf8')).toBe(payload)
  await writeFile(result!, 'modified')
  expect(await updater.installerPath()).toBeUndefined()
  expect(updater.state.phase).toBe('download-failed')
})

it('lets the user retry a checksum mismatch and rejects arbitrary redirect destinations', async () => {
  let failure = 'hash'
  const fixture = vi.fn(async (url: URL | RequestInfo) => {
    if (String(url).includes('api.github.com')) return Response.json(metadata())
    if (String(url).endsWith('SHA256SUMS.txt')) {
      return new Response(`${failure === 'hash' ? '0'.repeat(64) : checksum}  ${name}\n`)
    }
    if (failure === 'redirect') return Response.redirect('https://example.org/latest.exe')
    return new Response(payload)
  })
  const { updater } = await controller(fixture)
  await updater.check()
  await updater.download()
  expect(updater.state.phase).toBe('download-failed')
  failure = 'redirect'
  await updater.download()
  expect(updater.state.phase).toBe('download-failed')
  expect(fixture).not.toHaveBeenCalledWith('https://example.org/latest.exe', expect.anything())
  failure = ''
  await updater.download()
  expect(updater.state.phase).toBe('ready')
})
