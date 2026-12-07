/**
 * NL Query model configuration: GET/POST /api/config/llm.
 *
 * Admin-only (requireAdmin at the mount in server/index.ts). Lets an admin
 * choose the model NL Query answers with in a running console, without a
 * redeploy: provider (anthropic or openai-compatible), endpoint, model and
 * key. The endpoint and model are not secrets and are shown. The key is a
 * secret: it is never echoed back; responses carry only configured and the
 * last 4 characters.
 */
import { Router } from 'express'
import { applyLlmChange, getLlmStatus } from './llm-settings.js'

const router = Router()

// Provider, endpoint, model and where each comes from; the key masked.
router.get('/llm', (_req, res) => {
  res.json(getLlmStatus())
})

// Change any of provider, baseUrl, model, key. The candidate is probed before
// it is applied, then written to the files the deployment declares.
router.post('/llm', async (req, res) => {
  const body = req.body ?? {}
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : undefined)
  try {
    const result = await applyLlmChange({
      provider: text(body.provider),
      baseUrl: text(body.baseUrl),
      model: text(body.model),
      key: text(body.key) || undefined,
    })
    if (!result.ok) {
      res.status(400).json({ error: result.error })
      return
    }
    res.json({ ...result.status, persisted: result.persisted, notPersisted: result.notPersisted })
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Could not apply the change' })
  }
})

export default router
