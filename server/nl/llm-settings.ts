/**
 * Which model answers NL Query: provider, endpoint, model and key.
 *
 * Resolution is the query preset's (server/lib/llm-config.ts): a value set at
 * runtime by an admin, then the settings file (LLM_SETTINGS_FILE), then the
 * environment, then a default. RC's own variables keep working:
 * NL_QUERY_MODEL names the Anthropic model (default claude-sonnet-5-5), and
 * NL_QUERY_EFFORT sets its thinking effort. ANTHROPIC_API_KEY_FILE, then
 * ANTHROPIC_API_KEY, give the Anthropic key; LLM_PROVIDER, LLM_BASE_URL,
 * LLM_MODEL and LLM_API_KEY(_FILE) choose an OpenAI-compatible endpoint.
 *
 * A change is probed (one completion carrying one tool) before it applies.
 * When the deployment declares the files (a writable volume in
 * apps/react-console/wip-app.yaml), the provider, endpoint and model are
 * written to LLM_SETTINGS_FILE and a new key to the provider's key file
 * (0600), so the choice survives a restart; without them it lasts until the
 * process restarts.
 *
 * The key is a secret: it is never logged, never written anywhere but the key
 * file, and never returned (status carries configured and the last 4 only).
 */
import { readFileSync, writeFileSync, chmodSync } from 'fs'
import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import { PROVIDERS, PROBE_TOOL, openAICompatibleProvider } from '../lib/llm.js'
import type { Provider, ProviderName } from '../lib/llm.js'
import { candidateSettings, keyFileVar, resolveLlm, settingsProblem } from '../lib/llm-config.js'
import type { LlmSettings } from '../lib/llm-config.js'
import { EFFORTS, rcAnthropicProvider } from './anthropic-provider.js'
import type { Effort } from './anthropic-provider.js'

/**
 * An error from a model call, with what caused it. The SDKs report a failed
 * connection as just "Connection error."; the reason (a certificate the
 * process does not trust, a refused connection, a name that does not resolve)
 * is in the error's cause chain, and it is what the admin needs to fix it.
 */
export function describeModelError(err: unknown): string {
  const parts: string[] = []
  let e: unknown = err
  for (let depth = 0; e && depth < 5; depth++) {
    const x = e as { message?: unknown; code?: unknown; cause?: unknown }
    const text = typeof x.code === 'string' && x.code
      ? (typeof x.message === 'string' && x.message ? (x.message.includes(x.code) ? x.message : `${x.code}: ${x.message}`) : x.code)
      : typeof x.message === 'string' ? x.message : String(e)
    if (text && !parts.some(p => p.includes(text))) parts.push(text)
    e = x.cause
  }
  const out = parts.join(' ← ') || 'the model endpoint did not answer'
  return /CERT|SIGNATURE|SELF_SIGNED|certificate/i.test(out)
    ? `${out}. The endpoint's certificate is not trusted by this server: give it the CA (NODE_EXTRA_CA_CERTS).`
    : out
}

/**
 * The query preset's probe (one completion carrying one tool), reporting the
 * cause of a failure rather than only the SDK's summary of it.
 */
export async function probe(provider: Provider): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await provider.complete({
      system: 'Reply with the single word OK.',
      messages: [{ role: 'user', content: 'ping' }],
      tools: [PROBE_TOOL],
      maxTokens: 16,
    })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: describeModelError(err) }
  }
}

/** RC's default Anthropic model; NL_QUERY_MODEL overrides it. */
export const DEFAULT_NL_MODEL = 'claude-sonnet-5-5'

/**
 * Thinking depth on Anthropic. `low` suits an interactive lookup assistant: it
 * skips thinking on simple questions and keeps answers quick. NL_QUERY_EFFORT
 * overrides it (e.g. `medium` for heavier analytical use).
 */
export const NL_QUERY_EFFORT: Effort = EFFORTS.includes(process.env.NL_QUERY_EFFORT as Effort)
  ? (process.env.NL_QUERY_EFFORT as Effort)
  : 'low'

type Env = Record<string, string | undefined>

/**
 * The environment as the preset's resolver reads it: its Anthropic model
 * variable is CLAUDE_MODEL, so RC's NL_QUERY_MODEL (or RC's default) is
 * passed under that name.
 */
export function resolverEnv(env: Env): Env {
  return { ...env, CLAUDE_MODEL: env.NL_QUERY_MODEL || env.CLAUDE_MODEL || DEFAULT_NL_MODEL }
}

let runtimeLlm: Partial<LlmSettings> | null = null
const runtimeKeys: Partial<Record<ProviderName, string>> = {}

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf-8')
  } catch {
    return null
  }
}

function resolveNow() {
  return resolveLlm(runtimeLlm, runtimeKeys, resolverEnv(process.env), readText)
}

/** A provider for one question (or one probe): its turns share one adapter. */
export function buildProvider(settings: LlmSettings, key: string): Provider {
  if (settings.provider === 'anthropic') {
    return rcAnthropicProvider(
      new Anthropic({ apiKey: key, ...(settings.baseUrl ? { baseURL: settings.baseUrl } : {}) }),
      settings.model,
      { effort: NL_QUERY_EFFORT },
    )
  }
  // A local endpoint usually takes no key, but the SDK requires one.
  return openAICompatibleProvider(
    new OpenAI({ baseURL: settings.baseUrl, apiKey: key || 'not-needed' }),
    settings.model,
  )
}

/** The provider to answer with now, or the reason there is none. */
export function currentProvider(): { provider: Provider } | { problem: string } {
  const r = resolveNow()
  if (r.problem) return { problem: r.problem }
  return { provider: buildProvider(r.settings, r.key) }
}

/** Status for the admin card. The key is masked: configured and last 4. */
export function getLlmStatus() {
  const r = resolveNow()
  return {
    provider: r.settings.provider,
    baseUrl: r.settings.baseUrl || null,
    model: r.settings.model || null,
    sources: r.sources,
    key: { configured: !!r.key, last4: r.key ? r.key.slice(-4) : null },
    problem: r.problem,
    persistence: {
      settings: !!process.env.LLM_SETTINGS_FILE,
      key: !!process.env[keyFileVar(r.settings.provider)],
    },
  }
}

export type LlmStatus = ReturnType<typeof getLlmStatus>

export interface LlmChange {
  provider?: string
  baseUrl?: string
  model?: string
  key?: string
}

/**
 * Apply an admin's change: build the candidate from the current settings and
 * the change, probe it, and only then apply it and write it to the files the
 * deployment declares. A file that cannot be written is reported; the change
 * still holds in this process.
 */
export async function applyLlmChange(change: LlmChange): Promise<
  { ok: true; status: LlmStatus; persisted: string[]; notPersisted: string[] } | { ok: false; error: string }
> {
  const env = resolverEnv(process.env)
  const candidate = candidateSettings(resolveNow().settings, change, env)
  const provider = candidate.provider
  if (!PROVIDERS.includes(provider)) {
    return { ok: false, error: `unknown provider '${provider}': use ${PROVIDERS.join(' or ')}` }
  }
  const key = change.key || resolveLlm({ provider }, runtimeKeys, env, readText).key
  const problem = settingsProblem(candidate, key)
  if (problem) return { ok: false, error: problem }

  const tried = await probe(buildProvider(candidate, key))
  if (!tried.ok) return { ok: false, error: `The model did not answer: ${tried.error}` }

  runtimeLlm = candidate
  if (change.key) runtimeKeys[provider] = change.key

  const persisted: string[] = []
  const notPersisted: string[] = []
  const settingsFile = process.env.LLM_SETTINGS_FILE
  if (settingsFile) {
    try {
      writeFileSync(settingsFile, JSON.stringify(candidate, null, 2) + '\n')
      persisted.push('settings')
    } catch (err) {
      notPersisted.push(`settings (${err instanceof Error ? err.message : String(err)})`)
    }
  }
  const keyFile = process.env[keyFileVar(provider)]
  if (change.key && keyFile) {
    try {
      writeFileSync(keyFile, change.key, { mode: 0o600 })
      // writeFileSync's mode applies only when it creates the file; chmod so a
      // rotation always lands at 0600 however the file got there.
      chmodSync(keyFile, 0o600)
      persisted.push('key')
    } catch (err) {
      notPersisted.push(`key (${err instanceof Error ? err.message : String(err)})`)
    }
  }
  return { ok: true, status: getLlmStatus(), persisted, notPersisted }
}
