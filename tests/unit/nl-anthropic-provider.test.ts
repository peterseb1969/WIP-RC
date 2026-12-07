/**
 * RC's Anthropic adapter under the query preset's tool loop: what it sends,
 * and that a tool-using turn goes back to the API exactly as it came, thinking
 * blocks included (the API requires them unmodified within a tool-use turn).
 */
import { describe, it, expect, vi } from 'vitest'
import { rcAnthropicProvider, MAX_TOKENS } from '../../server/nl/anthropic-provider'
import { runAgentLoop } from '../../server/lib/agent-loop'
import { buildMessages } from '../../server/nl/query'

const thinking = { type: 'thinking', thinking: '', signature: 'sig-1' }
const toolUse = { type: 'tool_use', id: 'tu-1', name: 'search', input: { query: 'x' } }

function client(...responses: unknown[]) {
  const create = vi.fn()
  for (const r of responses) create.mockResolvedValueOnce(r)
  return { create, client: { beta: { messages: { create } } } }
}

const tools = [{ name: 'search', description: 'Search', parameters: { type: 'object', properties: {} } }]

describe('rcAnthropicProvider', () => {
  it('sends the effort, room for thinking, and the fallback on a model that takes it', async () => {
    const { create, client: c } = client({ model: 'claude-sonnet-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'hi' }] })
    const p = rcAnthropicProvider(c, 'claude-sonnet-5-5', { effort: 'low' })
    await p.complete({ system: 'S', messages: [{ role: 'user', content: 'q' }], tools })
    const params = create.mock.calls[0]![0]
    expect(params.max_tokens).toBe(MAX_TOKENS)
    expect(params.output_config).toEqual({ effort: 'low' })
    expect(params.fallbacks).toBe('default')
    expect(params.betas).toEqual(['server-side-fallback-2026-07-01'])
    expect(params.tools[0]).toMatchObject({ name: 'search', input_schema: tools[0]!.parameters, cache_control: { type: 'ephemeral' } })
  })

  it('sends no fallback to a model that does not take it', async () => {
    const { create, client: c } = client({ stop_reason: 'end_turn', content: [] })
    await rcAnthropicProvider(c, 'claude-haiku-5-5', { effort: 'low' })
      .complete({ system: 'S', messages: [{ role: 'user', content: 'q' }], tools })
    const params = create.mock.calls[0]![0]
    expect(params.fallbacks).toBeUndefined()
    expect(params.betas).toBeUndefined()
  })

  it('sends a tool turn back unchanged, thinking blocks included, with its tool result', async () => {
    const { create, client: c } = client(
      { model: 'claude-sonnet-5-5', stop_reason: 'tool_use', content: [thinking, toolUse], usage: { input_tokens: 10, output_tokens: 5 } },
      { model: 'claude-sonnet-5-5', stop_reason: 'end_turn', content: [thinking, { type: 'text', text: 'Found 3.' }], usage: { input_tokens: 20, output_tokens: 7 } },
    )
    const provider = rcAnthropicProvider(c, 'claude-sonnet-5-5', { effort: 'low' })
    const callTool = vi.fn().mockResolvedValue({ content: '{"total":3}', isError: false })
    const { answer } = await runAgentLoop({
      provider, system: 'S', tools, maxTurns: 5, callTool,
      history: buildMessages([{ role: 'user', content: 'earlier' }, { role: 'assistant', content: 'before' }], 'how many?'),
    })
    expect(answer).toBe('Found 3.')
    expect(callTool).toHaveBeenCalledWith('search', { query: 'x' })
    const second = create.mock.calls[1]![0].messages
    expect(second).toEqual([
      { role: 'user', content: 'earlier' },
      { role: 'assistant', content: 'before' },
      { role: 'user', content: 'how many?' },
      { role: 'assistant', content: [thinking, toolUse] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu-1', content: '{"total":3}' }] },
    ])
    expect(provider.served).toEqual({ model: 'claude-sonnet-5-5', inputTokens: 30, outputTokens: 12 })
  })

  it('marks a failed tool result as an error', async () => {
    const { create, client: c } = client(
      { stop_reason: 'tool_use', content: [toolUse] },
      { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Sorry.' }] },
    )
    await runAgentLoop({
      provider: rcAnthropicProvider(c, 'm', { effort: 'low' }), system: 'S', tools, maxTurns: 5,
      history: [{ role: 'user', content: 'q' }],
      callTool: async () => ({ content: '{"error":"boom"}', isError: true }),
    })
    const last = create.mock.calls[1]![0].messages.at(-1)
    expect(last.content[0]).toMatchObject({ type: 'tool_result', is_error: true })
  })

  it('turns a refusal into a note instead of an empty answer, and reports the model that answered', async () => {
    const { client: c } = client({
      model: 'claude-opus-5-5', stop_reason: 'refusal', stop_details: { category: 'cyber' }, content: [],
    })
    const provider = rcAnthropicProvider(c, 'claude-sonnet-5-5', { effort: 'low' })
    const out = await provider.complete({ system: 'S', messages: [{ role: 'user', content: 'q' }], tools })
    expect(out.toolCalls).toEqual([])
    expect(out.text).toMatch(/declined to answer.*cyber/)
    expect(provider.served.model).toBe('claude-opus-5-5')
  })
})
