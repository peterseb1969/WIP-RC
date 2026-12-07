/**
 * NL Query endpoint: POST /api/nl/query
 *
 * Receives a natural language question and answers it with a model and
 * read-only tools against WIP's REST APIs. The model is Anthropic or any
 * OpenAI-compatible endpoint with tool calls, chosen by configuration or by an
 * admin at runtime (llm-settings.ts); the tool loop is the query preset's
 * (server/lib/agent-loop.ts).
 *
 * Supports multi-turn conversation via the `history` field. All conversation
 * state lives in the frontend session (not persisted server-side), and only
 * its text travels back here: sensitive data never hits localStorage.
 */
import { Router } from 'express'
import { toolSpecs, executeTool, serializeToolResult } from './tools.js'
import { runAgentLoop, MAX_TURNS_ANSWER } from '../lib/agent-loop.js'
import type { Message } from '../lib/llm.js'
import { currentProvider, describeModelError, getLlmStatus } from './llm-settings.js'
import type { RcAnthropicProvider } from './anthropic-provider.js'

const router = Router()

const MAX_TOOL_ROUNDS = 10 // safety limit on agentic loops

// System prompt — loaded from the query-assistant-prompt MCP resource at build time.
// For runtime, we inline it here. It instructs Claude to use WIP tools for data queries.
const SYSTEM_PROMPT = `You are a WIP query assistant embedded in the RC-Console admin interface. You help users find and explore data stored in a WIP (World In a Pie) document store through natural language.

## Your Capabilities

You have access to **read-only** tools connected to a WIP instance. You can:
- Search across all documents (free text and structured queries)
- List, filter, and retrieve documents by template
- Look up terminologies and their terms
- Run SQL queries against the reporting database for aggregations and analytics, including registered views
- Describe the data model to understand what's available

You **cannot** create, modify, or delete anything. All tools are read-only.

## How to Answer Questions

1. **Always use tools.** Never guess or fabricate data — query WIP for accurate answers, and if the data isn't there, say so.
2. **Call describe_data_model first** if you don't know what templates and fields are available.
3. **Be concise.** Give the answer, not an essay.
4. **Format nicely.** Use markdown: tables for comparisons, bold for key stats, headers for sections.
5. **Cite specifics.** Include exact values from the data.

## Query Strategy

- Use search for broad text searches across all entity types.
- Use query_by_template to list/filter documents of a specific template type.
- Term field values are UPPERCASE (e.g., "BEAST", "EVOCATION").
- Reference fields store entity IDs — use get_document to resolve them to full details.
- For aggregations, cross-template JOINs, or analytics, use run_report_query with SQL.
  - Tables live in one PostgreSQL schema per namespace. For single-namespace queries,
    pass namespace=<ns> and use unqualified doc_{template_value} names (lowercase,
    e.g., doc_patient). For cross-namespace JOINs, schema-qualify every table:
    "namespace"."doc_{template_value}".
  - Use list_report_tables to discover available tables and columns — it returns
    each table's namespace and a ready-to-use qualified_name.
  - Namespaces may also have registered views — named queries someone curated
    (joins, roll-ups, hierarchy walks). list_registered_views returns each view's
    SQL and qualified_name. Check it before writing a complex query: if a view
    already answers the question, query the view.
- Only return latest versions of documents unless the user asks about version history.

## Response Style

- For a single entity lookup: show its full details.
- For comparisons: use a table.
- For "what can do X" questions: list matching entities with key details.
- For counts or statistics: use run_report_query with SQL.
- Keep answers to the length the question needs.
- Refer to entities by their names or values; include internal IDs (template_id, document_id) only when the user asks for them.`

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

interface QueryRequest {
  question: string
  history?: ChatMessage[]
}

interface QueryResponse {
  answer: string
  toolCalls?: Array<{
    tool: string
    input: Record<string, unknown>
    output: unknown
  }>
  model: string
  usage?: {
    input_tokens: number
    output_tokens: number
  }
}

/** The browser's text-only history and the new question, as the loop's messages. */
export function buildMessages(history: ChatMessage[], question: string): Message[] {
  const messages: Message[] = history.map(m =>
    m.role === 'user'
      ? { role: 'user' as const, content: m.content }
      : { role: 'assistant' as const, content: m.content, toolCalls: [] },
  )
  messages.push({ role: 'user', content: question })
  return messages
}

// POST /api/nl/query
router.post('/query', async (req, res) => {
  const { question, history = [] } = req.body as QueryRequest

  if (!question || typeof question !== 'string' || question.trim().length === 0) {
    res.status(400).json({ error: 'Question is required.' })
    return
  }

  const chosen = currentProvider()
  if ('problem' in chosen) {
    res.status(503).json({
      error: `NL Query is not configured: ${chosen.problem}.`,
      hint: 'An admin can choose the model and set its key in API Keys → NL Query model.',
    })
    return
  }
  const provider = chosen.provider

  try {
    const toolCallLog: NonNullable<QueryResponse['toolCalls']> = []
    const { answer } = await runAgentLoop({
      provider,
      system: SYSTEM_PROMPT,
      tools: toolSpecs,
      history: buildMessages(history, question.trim()),
      maxTurns: MAX_TOOL_ROUNDS,
      async callTool(name, args) {
        let output: unknown
        let isError = false
        try {
          output = await executeTool(name, args)
        } catch (err) {
          isError = true
          output = { error: err instanceof Error ? err.message : 'Tool execution failed' }
        }
        toolCallLog.push({ tool: name, input: args, output })
        // Bound the result size; oversized results lose whole trailing
        // items (noted in the result), never their JSON structure.
        return { content: serializeToolResult(output), isError }
      },
    })

    const served = (provider as Partial<RcAnthropicProvider>).served
    const result: QueryResponse = {
      answer: answer === MAX_TURNS_ANSWER
        ? `I stopped after ${MAX_TOOL_ROUNDS} rounds of tool calls without reaching an answer. Try a narrower question.`
        : answer,
      model: served?.model ?? provider.model,
      ...(served ? { usage: { input_tokens: served.inputTokens, output_tokens: served.outputTokens } } : {}),
    }
    if (toolCallLog.length > 0) result.toolCalls = toolCallLog
    res.json(result)
  } catch (err) {
    console.error('[nl-query] Error:', err)
    const message = err instanceof Error ? describeModelError(err) : 'Query failed'
    // An adapter's 502 means the model endpoint failed, not this server.
    const status = (err as { status?: number })?.status === 502 ? 502 : 500
    res.status(status).json({ error: message })
  }
})

// GET /api/nl/status: whether NL Query can answer, and with which model.
router.get('/status', (_req, res) => {
  const st = getLlmStatus()
  res.json({
    available: !st.problem,
    provider: st.provider,
    model: st.model ?? '',
    hint: st.problem
      ? `NL Query is not configured: ${st.problem}. An admin can set it in API Keys → NL Query model.`
      : undefined,
  })
})

export default router
