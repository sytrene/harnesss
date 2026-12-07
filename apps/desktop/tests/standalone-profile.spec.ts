import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { dump, load } from 'js-yaml'
import { migrateStandaloneProfile } from '../src/standalone-profile.ts'

const seed = fileURLToPath(new URL('../resources/standalone-profile.yml', import.meta.url))
const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})
async function fixture(value: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'profile-migration-test-'))
  directories.push(directory)
  const path = join(directory, 'cordis.patch.yml')
  await writeFile(path, value)
  return path
}

it('updates the exact Venice seed and leaves custom providers, model selection and plugin config intact', async () => {
  const old = [{
    id: 'llm-pi-ai',
    config: { providers: {
      venice: {
        displayName: 'Venice AI', api: 'openai-completions',
        baseURL: 'https://api.venice.ai/api/v1', apiKeyEnv: 'VENICE_API_KEY',
        models: [{ id: 'qwen3-6-27b', name: 'Qwen 3.6 27B', input: ['text', 'image'], contextWindow: 256000, maxTokens: 65536 }],
      },
      custom: { baseURL: 'https://example.net/v1', apiKeyEnv: 'MY_CUSTOM_KEY' },
    } },
  }, { id: 'agent-default-model', config: { provider: 'custom', model: 'my-model' } },
  { id: 'personal-plugin', config: { enabled: true } }]
  const original = dump(old)
  const path = await fixture(original)
  await migrateStandaloneProfile(path, seed)
  const result = await readFile(path, 'utf8')
  const actual = load(result) as object[]
  expect(actual).toContainEqual(old[1])
  expect(actual).toContainEqual(old[2])
  expect(actual[0]).toMatchObject({ config: { builtInProviders: ['venice'], providers: {
    custom: old[0]?.config.providers?.custom, venice: { models: [{ id: 'qwen3-6-27b', defaultReasoningEffort: 'low' }] },
  } } })
  expect(actual).toContainEqual({ id: 'llm-deepseek', disabled: true })
  expect(await readFile(`${path}.before-personal-profile-upgrade`, 'utf8')).toBe(original)

  await migrateStandaloneProfile(path, seed)
  expect(await readFile(path, 'utf8')).toBe(result)
})

it('leaves user-edited Venice settings and declared DeepSeek routes intact', async () => {
  const venice = { baseURL: 'https://example.net/v1', models: [{ id: 'custom-model' }] }
  const deepSeek = { id: 'llm-deepseek', config: { apiKeyEnv: 'CUSTOM_DEEPSEEK' } }
  const path = await fixture(dump([deepSeek, { id: 'llm-pi-ai', config: { providers: { venice } } }]))
  await migrateStandaloneProfile(path, seed)
  const result = load(await readFile(path, 'utf8')) as object[]
  expect(result[0]).toEqual(deepSeek)
  expect(result[1]).toMatchObject({ config: { providers: { venice } } })
})

it('leaves Cordis expression documents untouched', async () => {
  const original = '- id: custom\n  config:\n    test: !!js unresolved()\n'
  const path = await fixture(original)
  await migrateStandaloneProfile(path, seed)
  expect(await readFile(path, 'utf8')).toBe(original)
})
