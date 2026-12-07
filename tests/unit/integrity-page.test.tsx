import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { IntegrityCheckResult } from '@wip/client'
import { integrityVerdict } from '@/lib/integrity-verdict'

// A run is clean only when the platform says `healthy`. A store that did not
// answer adds zeros to the summary, and those zeros must read as "not checked"
// rather than as a clean result. The fetch is mocked; what's under test is
// what the operator sees.

vi.mock('@/lib/wip', () => ({ apiUrl: (p: string) => p, basePath: '' }))

import IntegrityPage from '@/pages/IntegrityPage'

const zeroSummary = {
  total_templates: 0, total_documents: 0, documents_checked: 0,
  templates_with_issues: 0, documents_with_issues: 0,
  orphaned_terminology_refs: 0, orphaned_template_refs: 0, orphaned_term_refs: 0, inactive_refs: 0,
}

function result(over: Partial<IntegrityCheckResult>): IntegrityCheckResult {
  return {
    status: 'healthy',
    checked_at: '2026-12-07T08:00:00Z',
    services_checked: ['template-store', 'document-store'],
    services_unavailable: [],
    services_incomplete: [],
    services_truncated: [],
    checks_disabled: [],
    summary: { ...zeroSummary, total_templates: 12, total_documents: 300, documents_checked: 300 },
    issues: [],
    ...over,
  }
}

const errorIssue = {
  type: 'orphaned_term_ref', severity: 'error', source: 'document-store',
  entity_id: 'doc-1', entity_value: null, field_path: 'tag', reference: 'term-9', message: 'Term not found',
}

describe('integrityVerdict', () => {
  it('calls a healthy run clean', () => {
    const v = integrityVerdict(result({}))
    expect(v.tone).toBe('healthy')
    expect(v.noIssuesLine).toEqual({ tone: 'healthy', text: 'No integrity issues found.' })
    expect(v.coverageNotes).toEqual([])
  })

  it('never calls a partial run clean, and marks the missing store not checked', () => {
    const v = integrityVerdict(result({
      status: 'partial',
      services_checked: ['template-store'],
      services_unavailable: ['document-store'],
    }))
    expect(v.tone).toBe('warning')
    expect(v.headline).toBe('Partial')
    expect(v.templatesChecked).toBe(true)
    expect(v.documentsChecked).toBe(false)
    expect(v.noIssuesLine?.tone).toBe('muted')
    expect(v.coverageNotes[0]).toMatch(/document-store did not answer/)
  })

  it('keeps the error tone when a partial run still found errors', () => {
    const v = integrityVerdict(result({
      status: 'partial',
      services_checked: ['document-store'],
      services_unavailable: ['template-store'],
      issues: [errorIssue],
    }))
    expect(v.tone).toBe('error')
    expect(v.noIssuesLine).toBeNull()
  })

  it('says nothing was checked when no store answered', () => {
    const v = integrityVerdict(result({
      status: 'error',
      services_checked: [],
      services_unavailable: ['template-store', 'document-store'],
      summary: zeroSummary,
    }))
    expect(v.tone).toBe('error')
    expect(v.headline).toBe('Not checked')
    expect(v.nothingChecked).toBe(true)
    expect(v.noIssuesLine).toBeNull()
    expect(v.coverageNotes[0]).toMatch(/nothing was checked/)
  })

  it('treats an incomplete or truncated run as not clean', () => {
    const inc = integrityVerdict(result({ status: 'incomplete', services_incomplete: ['document-store'] }))
    expect(inc.tone).toBe('warning')
    expect(inc.noIssuesLine?.tone).toBe('muted')
    expect(inc.coverageNotes[0]).toMatch(/could not run every check/)
    const tr = integrityVerdict(result({ status: 'incomplete', services_truncated: ['document-store'] }))
    expect(tr.coverageNotes[0]).toMatch(/scan limit/)
  })

  it('reads an older server without the optional lists', () => {
    const old = result({})
    delete (old as Partial<IntegrityCheckResult>).services_truncated
    delete (old as Partial<IntegrityCheckResult>).checks_disabled
    expect(integrityVerdict(old).tone).toBe('healthy')
  })
})

describe('IntegrityPage', () => {
  const fetchMock = vi.fn()
  beforeEach(() => { vi.stubGlobal('fetch', fetchMock) })
  afterEach(() => { vi.unstubAllGlobals(); fetchMock.mockReset() })

  const answer = (body: IntegrityCheckResult) =>
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => body })

  it('shows no green all-clear when a store did not answer', async () => {
    answer(result({
      status: 'partial',
      services_checked: ['template-store'],
      services_unavailable: ['document-store'],
    }))
    render(<IntegrityPage />)
    await userEvent.click(screen.getByRole('button', { name: 'Run Check' }))
    expect(await screen.findByText('Partial')).toBeInTheDocument()
    expect(screen.queryByText('No integrity issues found.')).not.toBeInTheDocument()
    expect(screen.getByText(/did not cover everything/)).toBeInTheDocument()
    expect(screen.getAllByText('not checked')).toHaveLength(2)
  })

  it('shows the all-clear on a healthy run', async () => {
    answer(result({}))
    render(<IntegrityPage />)
    await userEvent.click(screen.getByRole('button', { name: 'Run Check' }))
    expect(await screen.findByText('No integrity issues found.')).toBeInTheDocument()
    expect(screen.queryByText('not checked')).not.toBeInTheDocument()
  })
})
