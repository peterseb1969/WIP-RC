/**
 * RC's Anthropic adapter for the NL query agent, behind the query preset's
 * Provider interface (server/lib/llm.ts), so the preset's tool loop and
 * OpenAI-compatible adapter run unchanged beside it.
 *
 * RC keeps its own adapter rather than the preset's because the preset's drops
 * what RC's answers depend on:
 * - adaptive thinking with a set effort (NL_QUERY_EFFORT), and room for it:
 *   thinking counts toward max_tokens, so RC asks for 16000, not 4096;
 * - the server-side refusal fallback, on the models that accept it;
 * - the stop reason: a refusal, a cut-off answer or an overlong conversation
 *   becomes a note for the user (finalAnswerFrom) instead of an empty or
 *   silently truncated answer;
 * - thinking blocks: within a tool-use turn the API requires the assistant's
 *   thinking blocks back complete and unmodified, and the preset's neutral
 *   messages carry no place for them. This adapter keeps each tool-using
 *   turn's content as the API returned it and sends that back verbatim.
 * It also records which model answered and the tokens used, which the NL
 * Query page shows.
 *
 * The SDK client is passed in (only type imports here), so the tests need no
 * network.
 */
import type Anthropic from '@anthropic-ai/sdk'
import type { Completion, Message, Provider, ToolCall } from '../lib/llm.js'

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']

/** Thinking counts toward max_tokens, so leave room for it as well as the answer. */
export const MAX_TOKENS = 16000

// Models that accept the server-side refusal fallback in its "default" form:
// a request a safety classifier declines is re-run on a fallback model chosen
// by the refusal category, inside the same call. Other models get no
// fallback, since the parameter is rejected there.
export const FALLBACK_MODELS = new Set(['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-1'])
const FALLBACK_BETA = 'server-side-fallback-2026-07-01'

/** The parts of a final (non-tool-use) response that shape the answer. */
type FinalResponse = Pick<Anthropic.Beta.BetaMessage, 'content' | 'stop_reason'> & {
  stop_details?: { category?: string | null } | null
}

/**
 * The user-facing answer from a response that called no tools: its text
 * blocks, with a note when the model declined or ran out of room. A refusal
 * is a normal response (HTTP 200) whose content may be empty, so it is
 * checked before the text is used.
 */
export function finalAnswerFrom(response: FinalResponse): string {
  const text = response.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
    .map(b => b.text)
    .join('')
  switch (response.stop_reason) {
    case 'refusal': {
      const category = response.stop_details?.category
      return `The model declined to answer this question${category ? ` (safety category: ${category})` : ''}. Try rephrasing it.`
    }
    case 'max_tokens':
      return `${text}\n\n_The answer was cut off because it reached the length limit. Ask for a narrower answer._`
    case 'model_context_window_exceeded':
      return `${text}\n\n_The conversation is too long for the model. Start a new conversation._`
    default:
      return text
  }
}

/** Only the call the adapter makes (the SDK's create() is overloaded on streaming). */
export interface AnthropicBetaClient {
  beta: { messages: { create(params: any): Promise<any> } }
}

/** What the answering model and the token counts were, across one question's turns. */
export interface Served {
  model: string | null
  inputTokens: number
  outputTokens: number
}

export interface RcAnthropicProvider extends Provider {
  served: Served
}

export function rcAnthropicProvider(
  client: AnthropicBetaClient,
  model: string,
  opts: { effort: Effort; maxTokens?: number },
): RcAnthropicProvider {
  // Each tool-using turn's content exactly as the API returned it (thinking
  // blocks included), keyed by the turn's first tool call id. One provider
  // serves one question, so the map lives as long as that question's loop.
  const rawTurns = new Map<string, unknown[]>()
  const served: Served = { model: null, inputTokens: 0, outputTokens: 0 }

  function toMessages(messages: Message[]): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = []
    for (const m of messages) {
      if (m.role === 'user') {
        out.push({ role: 'user', content: m.content })
      } else if (m.role === 'assistant') {
        const raw = m.toolCalls[0] ? rawTurns.get(m.toolCalls[0].id) : undefined
        if (raw) {
          out.push({ role: 'assistant', content: raw })
        } else if (m.toolCalls.length === 0) {
          out.push({ role: 'assistant', content: m.content })
        } else {
          const content: Record<string, unknown>[] = []
          if (m.content) content.push({ type: 'text', text: m.content })
          for (const c of m.toolCalls) {
            content.push({ type: 'tool_use', id: c.id, name: c.name, input: c.args ?? {} })
          }
          out.push({ role: 'assistant', content })
        }
      } else {
        // Consecutive tool results travel together in one user turn.
        const block = {
          type: 'tool_result', tool_use_id: m.toolCallId, content: m.content,
          ...(m.isError ? { is_error: true } : {}),
        }
        const last = out[out.length - 1]
        if (last && last.role === 'user' && Array.isArray(last.content)) {
          (last.content as unknown[]).push(block)
        } else {
          out.push({ role: 'user', content: [block] })
        }
      }
    }
    return out
  }

  return {
    name: 'anthropic',
    model,
    served,
    async complete(req): Promise<Completion> {
      const useFallback = FALLBACK_MODELS.has(model)
      const response = await client.beta.messages.create({
        model,
        max_tokens: req.maxTokens ?? opts.maxTokens ?? MAX_TOKENS,
        output_config: { effort: opts.effort },
        ...(useFallback ? { betas: [FALLBACK_BETA] } : {}),
        // Prompt caching on the blocks that do not change between turns: the
        // system prompt, and the tool list through its last entry.
        system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
        tools: req.tools.map((t, i, all) => ({
          name: t.name,
          description: t.description,
          input_schema: t.parameters,
          ...(i === all.length - 1 ? { cache_control: { type: 'ephemeral' } } : {}),
        })),
        messages: toMessages(req.messages),
        ...(useFallback ? { fallbacks: 'default' as const } : {}),
      })
      if (typeof response?.model === 'string') served.model = response.model
      served.inputTokens += response?.usage?.input_tokens ?? 0
      served.outputTokens += response?.usage?.output_tokens ?? 0

      const blocks: any[] = response?.content ?? []
      if (response?.stop_reason === 'tool_use') {
        const toolCalls: ToolCall[] = blocks
          .filter(b => b.type === 'tool_use')
          .map(b => ({
            id: b.id,
            name: b.name,
            args: b.input && typeof b.input === 'object' && !Array.isArray(b.input) ? b.input : null,
          }))
        if (toolCalls[0]) rawTurns.set(toolCalls[0].id, blocks)
        const text = blocks.filter(b => b.type === 'text').map(b => b.text).join('')
        return { text, toolCalls }
      }
      return { text: finalAnswerFrom(response as FinalResponse), toolCalls: [] }
    },
  }
}
