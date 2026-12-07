import type { IntegrityCheckResult } from '@wip/client'

/**
 * What the Integrity page says about one run of reporting-sync's aggregated
 * integrity check.
 *
 * The check asks two stores. Template-store fills the template counts and the
 * orphaned terminology references; document-store fills the document counts and
 * the orphaned term and template references. A store that did not answer
 * contributes zeros, and the platform names it in `services_unavailable`, so a
 * zero from it is "not checked", never "none found". Likewise a store in
 * `services_incomplete` or `services_truncated` answered without covering
 * everything. The page may call the run clean only when the platform's own
 * status is `healthy`.
 */

export type IntegrityTone = 'healthy' | 'warning' | 'error'

export interface IntegrityVerdict {
  tone: IntegrityTone
  headline: string
  /** One sentence per way the run covered less than a full check. */
  coverageNotes: string[]
  /** Nothing was checked at all: no store answered. */
  nothingChecked: boolean
  templatesChecked: boolean
  documentsChecked: boolean
  /** The line under the summary when the run lists no issues, or null for none. */
  noIssuesLine: { tone: 'healthy' | 'muted'; text: string } | null
}

const TEMPLATE_STORE = 'template-store'
const DOCUMENT_STORE = 'document-store'

const list = (names: string[]) => names.join(', ')

export function integrityVerdict(result: IntegrityCheckResult): IntegrityVerdict {
  const checked = result.services_checked ?? []
  const unavailable = result.services_unavailable ?? []
  const incomplete = result.services_incomplete ?? []
  const truncated = result.services_truncated ?? []
  const disabled = result.checks_disabled ?? []
  const issues = result.issues ?? []

  const nothingChecked = checked.length === 0
  const hasErrors = issues.some((i) => i.severity === 'error')
  const hasWarnings = issues.some((i) => i.severity === 'warning')

  const coverageNotes: string[] = []
  if (nothingChecked) {
    coverageNotes.push(
      unavailable.length > 0
        ? `No service answered (${list(unavailable)}), so nothing was checked. The counts below are not results.`
        : 'No service answered, so nothing was checked. The counts below are not results.',
    )
  } else if (unavailable.length > 0) {
    coverageNotes.push(
      `Not checked: ${list(unavailable)} did not answer. ${unavailable.length === 1 ? 'Its' : 'Their'} counts below are not results.`,
    )
  }
  if (incomplete.length > 0) {
    coverageNotes.push(
      `${list(incomplete)} answered but could not run every check: a service ${incomplete.length === 1 ? 'it asks' : 'they ask'} did not answer.`,
    )
  }
  if (truncated.length > 0) {
    coverageNotes.push(`${list(truncated)} checked only part of the data: the scan limit cut it short.`)
  }
  if (disabled.length > 0) {
    coverageNotes.push(`Switched off for this run: ${list(disabled)}.`)
  }

  // The tone is the worse of what was found and how much was covered. The
  // platform's status puts an unavailable service ahead of any issue found
  // (`partial`), so it cannot be mapped to a colour on its own.
  const covered = result.status === 'healthy'
  const tone: IntegrityTone =
    nothingChecked || hasErrors ? 'error' :
    hasWarnings || !covered ? 'warning' :
    'healthy'

  const headline =
    nothingChecked ? 'Not checked' :
    result.status === 'healthy' ? 'Healthy' :
    result.status === 'partial' ? 'Partial' :
    result.status === 'incomplete' ? 'Incomplete' :
    result.status === 'error' ? 'Errors found' :
    result.status === 'warning' ? 'Warnings found' :
    result.status

  let noIssuesLine: IntegrityVerdict['noIssuesLine'] = null
  if (issues.length === 0 && !nothingChecked) {
    noIssuesLine = covered
      ? { tone: 'healthy', text: 'No integrity issues found.' }
      : { tone: 'muted', text: 'No issues found in what was checked, but the check did not cover everything (see above).' }
  }

  return {
    tone,
    headline,
    coverageNotes,
    nothingChecked,
    templatesChecked: checked.includes(TEMPLATE_STORE),
    documentsChecked: checked.includes(DOCUMENT_STORE),
    noIssuesLine,
  }
}
