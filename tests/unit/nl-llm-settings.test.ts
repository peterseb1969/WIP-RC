/**
 * NL Query's model settings: RC's own variables still decide the Anthropic
 * model, a change applies only after the model answers the probe, and an
 * applied change is written to the files the deployment declares (the key at
 * 0600), so it survives a restart. The SDKs are mocked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, statSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'

const anthropicCreate = vi.hoisted(() => vi.fn())
const openaiCreate = vi.hoisted(() => vi.fn())
const openaiCtor = vi.hoisted(() => vi.fn())

vi.mock('@anthropic-ai/sdk', () => ({
  default: class { beta = { messages: { create: anthropicCreate } } },
}))
vi.mock('openai', () => ({
  default: class {
    chat = { completions: { create: openaiCreate } }
    constructor(opts: unknown) { openaiCtor(opts) }
  },
}))

const VARS = ['NL_QUERY_MODEL', 'CLAUDE_MODEL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_API_KEY_FILE',
  'LLM_PROVIDER', 'LLM_BASE_URL', 'LLM_MODEL', 'LLM_API_KEY', 'LLM_API_KEY_FILE', 'LLM_SETTINGS_FILE']

let dir = ''
const saved: Record<string, string | undefined> = {}

async function load() {
  vi.resetModules()
  return import('../../server/nl/llm-settings')
}

beforeEach(() => {
  for (const v of VARS) { saved[v] = process.env[v]; delete process.env[v] }
  dir = mkdtempSync(path.join(tmpdir(), 'rc-llm-'))
  anthropicCreate.mockReset()
  openaiCreate.mockReset()
  openaiCtor.mockReset()
})
afterEach(() => {
  for (const v of VARS) { if (saved[v] === undefined) delete process.env[v]; else process.env[v] = saved[v] }
  rmSync(dir, { recursive: true, force: true })
})

describe('NL Query model settings', () => {
  it('answers with Anthropic and RC\'s default model, or NL_QUERY_MODEL', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-1234'
    let s = await load()
    expect(s.getLlmStatus()).toMatchObject({ provider: 'anthropic', model: 'claude-sonnet-5-5', problem: null, key: { configured: true, last4: '1234' } })
    process.env.NL_QUERY_MODEL = 'claude-opus-5-5'
    s = await load()
    expect(s.getLlmStatus().model).toBe('claude-opus-5-5')
  })

  it('reports the problem when no Anthropic key is set', async () => {
    const s = await load()
    expect(s.getLlmStatus().problem).toBe('no Anthropic key is set')
    expect('problem' in s.currentProvider()).toBe(true)
  })

  it('applies nothing when the model does not answer the probe', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-1234'
    process.env.LLM_SETTINGS_FILE = path.join(dir, 'llm-settings.json')
    openaiCreate.mockRejectedValue(Object.assign(new Error('connection refused'), { status: 500 }))
    const s = await load()
    const r = await s.applyLlmChange({ provider: 'openai-compatible', baseUrl: 'http://local:8092/v1', model: 'qwen' })
    expect(r).toEqual({ ok: false, error: 'The model did not answer: connection refused' })
    expect(s.getLlmStatus().provider).toBe('anthropic')
    expect(() => statSync(process.env.LLM_SETTINGS_FILE!)).toThrow()
  })

  it('names the cause when the endpoint cannot be reached, and points at the CA for a certificate', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-1234'
    const tls = Object.assign(new Error('unable to verify the first certificate'), { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' })
    const fetchFailed = Object.assign(new TypeError('fetch failed'), { cause: tls })
    openaiCreate.mockRejectedValue(Object.assign(new Error('Connection error.'), { cause: fetchFailed }))
    const s = await load()
    const r = await s.applyLlmChange({ provider: 'openai-compatible', baseUrl: 'https://llm.internal/v1', model: 'qwen' })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toBe(
      'The model did not answer: Connection error. ← fetch failed ← UNABLE_TO_VERIFY_LEAF_SIGNATURE: unable to verify the first certificate. '
      + "The endpoint's certificate is not trusted by this server: give it the CA (NODE_EXTRA_CA_CERTS).",
    )
  })

  it('describes an ordinary error by its message alone', async () => {
    const s = await load()
    expect(s.describeModelError(Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:8092'), { code: 'ECONNREFUSED' })))
      .toBe('connect ECONNREFUSED 10.0.0.1:8092')
    expect(s.describeModelError(new Error('404 model not found'))).toBe('404 model not found')
  })

  it('applies a probed change and keeps it in the declared files', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-1234'
    process.env.LLM_SETTINGS_FILE = path.join(dir, 'llm-settings.json')
    process.env.LLM_API_KEY_FILE = path.join(dir, 'llm-key')
    openaiCreate.mockResolvedValue({ choices: [{ message: { content: 'OK' } }] })
    const s = await load()
    const r = await s.applyLlmChange({ provider: 'openai-compatible', baseUrl: 'http://local:8092/v1', model: 'qwen', key: 'local-secret' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.persisted).toEqual(['settings', 'key'])
    expect(r.status).toMatchObject({ provider: 'openai-compatible', model: 'qwen', baseUrl: 'http://local:8092/v1', key: { last4: 'cret' } })
    expect(JSON.parse(readFileSync(process.env.LLM_SETTINGS_FILE, 'utf-8'))).toEqual({ provider: 'openai-compatible', baseUrl: 'http://local:8092/v1', model: 'qwen' })
    expect(readFileSync(process.env.LLM_API_KEY_FILE, 'utf-8')).toBe('local-secret')
    expect(statSync(process.env.LLM_API_KEY_FILE).mode & 0o777).toBe(0o600)
    expect(openaiCtor).toHaveBeenCalledWith({ baseURL: 'http://local:8092/v1', apiKey: 'local-secret' })

    // A restart reads the choice back from the files.
    const restarted = await load()
    expect(restarted.getLlmStatus()).toMatchObject({ provider: 'openai-compatible', model: 'qwen', sources: { provider: 'file', key: 'file' } })
  })

  it('says so when a declared file cannot be written, and the change still holds', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-1234'
    process.env.LLM_SETTINGS_FILE = path.join(dir, 'missing-dir', 'llm-settings.json')
    anthropicCreate.mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'OK' }] })
    const s = await load()
    const r = await s.applyLlmChange({ model: 'claude-haiku-5-5' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.persisted).toEqual([])
    expect(r.notPersisted[0]).toMatch(/^settings \(/)
    expect(s.getLlmStatus().model).toBe('claude-haiku-5-5')
  })
})
