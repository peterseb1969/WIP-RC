import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { LlmStatus } from '@/components/settings/LlmSettingsCard'

// The NL Query model card: shows what is in use, starts a switch of provider
// with an empty endpoint and model (the current ones belong to the other
// provider), never sends an empty key, and says whether a change was kept.

vi.mock('@/lib/wip', () => ({ apiUrl: (p: string) => p, basePath: '' }))

import LlmSettingsCard from '@/components/settings/LlmSettingsCard'

const anthropic: LlmStatus = {
  provider: 'anthropic', baseUrl: null, model: 'claude-sonnet-5-5',
  sources: { provider: 'default', baseUrl: 'default', model: 'env', key: 'env' },
  key: { configured: true, last4: 'abcd' }, problem: null,
  persistence: { settings: true, key: true },
}

const fetchMock = vi.fn()
beforeEach(() => { vi.stubGlobal('fetch', fetchMock) })
afterEach(() => { vi.unstubAllGlobals(); fetchMock.mockReset() })

const reply = (status: number, body: unknown) => fetchMock.mockResolvedValueOnce({ ok: status < 400, status, json: async () => body })

describe('LlmSettingsCard', () => {
  it('switches to an OpenAI-compatible endpoint and says the change is kept', async () => {
    reply(200, anthropic)
    render(<LlmSettingsCard />)
    expect(await screen.findByText(/Anthropic · claude-sonnet-5-5/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: 'OpenAI-compatible endpoint' }))
    const model = screen.getByLabelText('Model')
    expect(model).toHaveValue('')
    await userEvent.type(screen.getByLabelText(/Endpoint/), 'http://local:8092/v1')
    await userEvent.type(model, 'qwen')

    reply(200, { ...anthropic, provider: 'openai-compatible', baseUrl: 'http://local:8092/v1', model: 'qwen', persisted: ['settings'], notPersisted: [] })
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(await screen.findByRole('status')).toHaveTextContent('kept across restarts')
    const [url, init] = fetchMock.mock.calls[1]!
    expect(url).toBe('/api/config/llm')
    expect(JSON.parse(init.body)).toEqual({ provider: 'openai-compatible', baseUrl: 'http://local:8092/v1', model: 'qwen' })
  })

  it('shows the refusal when the model does not answer the probe', async () => {
    reply(200, anthropic)
    render(<LlmSettingsCard />)
    await screen.findByText(/Anthropic · claude-sonnet-5-5/)
    reply(400, { error: 'The model did not answer: 404 model not found' })
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('404 model not found')
  })
})
