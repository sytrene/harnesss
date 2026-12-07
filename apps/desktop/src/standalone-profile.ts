/** Upgrade the standalone distribution's seeded defaults inside the profile lock. */
import { readFile, writeFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { dump, load } from 'js-yaml'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'

type Row = { id?: string, config?: Record<string, unknown> } & Record<string, unknown>
const LEGACY_VENICE = {
  displayName: 'Venice AI', api: 'openai-completions',
  baseURL: 'https://api.venice.ai/api/v1', apiKeyEnv: 'VENICE_API_KEY',
  models: [{ id: 'qwen3-6-27b', name: 'Qwen 3.6 27B', input: ['text', 'image'], contextWindow: 256000, maxTokens: 65536 }],
}

function rows(text: string): Row[] | undefined {
  try {
    const list: unknown = load(text)
    if (!Array.isArray(list) || !list.every(row => row !== null && typeof row === 'object' && !Array.isArray(row))) return
    return list as Row[]
  } catch { return undefined }
}

/**
 * Keep explicit plugin and Provider selections. Only the exact old Venice seed
 * receives revised model defaults. Cordis expression documents stay untouched.
 * @param path - the profile patch in the standalone profile.
 * @param seed - current packaged distribution defaults.
 */
export async function migrateStandaloneProfile(path: string, seed: string): Promise<void> {
  const original = await readFile(path, 'utf8')
  const profile = rows(original)
  const defaults = rows(await readFile(seed, 'utf8'))
  if (profile === undefined || defaults === undefined) return
  let changed = false
  for (const row of defaults) {
    if ((row.id === 'llm-deepseek' || row.id === 'llm-deepseek-account') && !profile.some(item => item.id === row.id)) {
      profile.push(row)
      changed = true
    }
  }
  const matches = profile.filter(entry => entry.id === 'llm-pi-ai')
  const configured = matches.length === 1 ? matches[0]?.config : undefined
  const current = defaults.find(entry => entry.id === 'llm-pi-ai')?.config?.providers
  if (configured !== undefined && current !== null && typeof current === 'object' && 'venice' in current) {
    const providers = configured.providers
    if (providers !== null && typeof providers === 'object' && 'venice' in providers) {
      if (configured.builtInProviders === undefined) {
        configured.builtInProviders = ['venice']
        changed = true
      }
      if (isDeepStrictEqual(providers.venice, LEGACY_VENICE)) {
        providers.venice = current.venice
        changed = true
      }
    }
  }
  if (!changed) return
  try {
    await writeFile(`${path}.before-personal-profile-upgrade`, original, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  await writeFileAtomic(path, dump(profile, { lineWidth: -1 }), { mode: 0o600 })
}
