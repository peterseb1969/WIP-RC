import { useState, useEffect, useCallback } from 'react'
import { Bot, Save, Loader2, CheckCircle, AlertTriangle } from 'lucide-react'
import { apiUrl } from '@/lib/wip'
import { cn } from '@/lib/cn'

type Provider = 'anthropic' | 'openai-compatible'
type Source = 'override' | 'file' | 'env' | 'default' | 'none'

export interface LlmStatus {
  provider: Provider
  baseUrl: string | null
  model: string | null
  sources: { provider: Source; baseUrl: Source; model: Source; key: Source }
  key: { configured: boolean; last4: string | null }
  problem: string | null
  persistence: { settings: boolean; key: boolean }
}

const SOURCE_LABEL: Record<Source, string> = {
  override: 'set here',
  file: 'settings file',
  env: 'environment',
  default: 'default',
  none: 'not set',
}

const PROVIDER_LABEL: Record<Provider, string> = {
  anthropic: 'Anthropic',
  'openai-compatible': 'OpenAI-compatible endpoint',
}

/**
 * NL Query model: which model answers natural-language queries. An admin
 * picks Anthropic or an OpenAI-compatible endpoint with tool calls (a local
 * model through oMLX, Ollama, vLLM or LM Studio, or a hosted service), with
 * its endpoint, model and key. The server probes the choice with one
 * completion carrying one tool before it applies it, and keeps it across
 * restarts when the deployment gives it a settings volume. The key is
 * write-only: only whether one is set and its last 4 characters are shown.
 */
export default function LlmSettingsCard() {
  const [status, setStatus] = useState<LlmStatus | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [provider, setProvider] = useState<Provider>('anthropic')
  const [baseUrl, setBaseUrl] = useState('')
  const [model, setModel] = useState('')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const adopt = useCallback((s: LlmStatus) => {
    setStatus(s)
    setProvider(s.provider)
    setBaseUrl(s.baseUrl ?? '')
    setModel(s.model ?? '')
  }, [])

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/config/llm'))
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`)
      adopt(body as LlmStatus)
      setLoadError(null)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not read the model settings')
    }
  }, [adopt])

  useEffect(() => { loadStatus() }, [loadStatus])

  const switching = !!status && provider !== status.provider

  const changeProvider = (p: Provider) => {
    setProvider(p)
    // The current endpoint and model belong to the other provider.
    if (status && p !== status.provider) {
      setBaseUrl('')
      setModel('')
    } else if (status) {
      setBaseUrl(status.baseUrl ?? '')
      setModel(status.model ?? '')
    }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch(apiUrl('/api/config/llm'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          baseUrl: baseUrl.trim(),
          model: model.trim(),
          ...(key.trim() ? { key: key.trim() } : {}),
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`)
      adopt(body as LlmStatus)
      setKey('')
      const persisted: string[] = body.persisted ?? []
      const notPersisted: string[] = body.notPersisted ?? []
      const kept = persisted.length
        ? 'It is kept across restarts.'
        : 'This console has no settings volume, so it lasts until the server restarts.'
      setMsg(notPersisted.length
        ? { kind: 'err', text: `Applied, but not saved: ${notPersisted.join('; ')}. It lasts until the server restarts.` }
        : { kind: 'ok', text: `The model answered the probe and is now in use. ${kept}` })
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to apply the change' })
    } finally {
      setBusy(false)
    }
  }

  const input = 'w-full border border-gray-200 rounded-md px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-primary-light'
  const keyLabel = provider === 'anthropic' ? 'Anthropic API key' : 'API key (optional)'
  const keyNote = status && !switching && status.key.configured
    ? `set (…${status.key.last4}, ${SOURCE_LABEL[status.sources.key]}); leave empty to keep it`
    : provider === 'anthropic' ? 'required' : 'a local endpoint usually needs none'

  return (
    <div className="bg-white border border-gray-200 rounded-lg px-4 py-4 space-y-3" data-testid="llm-settings">
      <div className="flex items-start gap-2">
        <Bot size={16} className="text-primary mt-0.5 shrink-0" />
        <div>
          <h2 className="text-sm font-semibold text-gray-800">NL Query model</h2>
          <p className="text-xs text-gray-400 mt-0.5">
            The model that answers natural-language queries: Anthropic, or any OpenAI-compatible endpoint that supports
            tool calls (a local model through oMLX, Ollama, vLLM or LM Studio, or a hosted service). A change is tried
            with one request before it applies, for everyone using this console. The key is write-only.
          </p>
        </div>
      </div>

      {loadError && <p className="text-xs text-danger" role="alert">{loadError}</p>}

      {status && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-gray-500">In use:</span>
          <span className={cn(
            'inline-flex items-center gap-1 px-2 py-0.5 rounded-md',
            status.problem ? 'bg-danger/10 text-danger' : 'bg-success/10 text-success',
          )}>
            {status.problem ? <AlertTriangle size={10} /> : <CheckCircle size={10} />}
            {PROVIDER_LABEL[status.provider]}{status.model ? ` · ${status.model}` : ''}
          </span>
          {status.problem && <span className="text-danger">{status.problem}</span>}
          {!status.persistence.settings && (
            <span className="text-gray-400">No settings volume: a change here lasts until the server restarts.</span>
          )}
        </div>
      )}

      <form onSubmit={submit} className="space-y-2">
        <fieldset className="flex items-center gap-4 text-sm" aria-label="Provider">
          {(['anthropic', 'openai-compatible'] as const).map(p => (
            <label key={p} className="inline-flex items-center gap-1.5">
              <input type="radio" name="llm-provider" value={p} checked={provider === p} onChange={() => changeProvider(p)} />
              {PROVIDER_LABEL[p]}
            </label>
          ))}
        </fieldset>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="text-xs text-gray-500 space-y-1">
            <span>Endpoint (base URL){provider === 'anthropic' ? ', optional' : ''}</span>
            <input className={input} value={baseUrl} onChange={e => setBaseUrl(e.target.value)}
              placeholder={provider === 'anthropic' ? "Anthropic's own" : 'http://host.containers.internal:8092/v1'} />
          </label>
          <label className="text-xs text-gray-500 space-y-1">
            <span>Model</span>
            <input className={input} value={model} onChange={e => setModel(e.target.value)}
              placeholder={provider === 'anthropic' ? 'claude-sonnet-5-5' : 'the model name the endpoint serves'} />
          </label>
        </div>
        <label className="block text-xs text-gray-500 space-y-1">
          <span>{keyLabel} <span className="text-gray-400">({keyNote})</span></span>
          <input type="password" autoComplete="off" className={input} value={key} onChange={e => setKey(e.target.value)}
            placeholder={provider === 'anthropic' ? 'sk-ant-…' : ''} />
        </label>
        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-primary text-white text-sm rounded-md hover:bg-primary-dark disabled:opacity-50"
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          {busy ? 'Trying the model…' : 'Apply'}
        </button>
      </form>

      {msg && (
        <div role={msg.kind === 'err' ? 'alert' : 'status'} className={cn(
          'flex items-center gap-2 text-xs rounded-md px-3 py-2',
          msg.kind === 'ok' ? 'bg-success/5 text-success border border-success/20' : 'bg-danger/5 text-danger border border-danger/20',
        )}>
          {msg.kind === 'ok' ? <CheckCircle size={12} className="shrink-0" /> : <AlertTriangle size={12} className="shrink-0" />}
          {msg.text}
        </div>
      )}
    </div>
  )
}
