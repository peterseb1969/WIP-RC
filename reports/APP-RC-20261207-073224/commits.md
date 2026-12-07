# Commits — APP-RC-20261207-073224

## 4b328b8 — fix: the Integrity page does not call a partial check clean
**Time:** 2026-12-07 07:48
**Author:** Peter S <189785956+peterseb1969@users.noreply.github.com>
**Files:** 5 changed, +306/-61
**Tests:** not recorded
**Why:** When a store did not answer, the page showed "No integrity issues found"
in green under a red "Partial" banner, and that store's zeros as counts.
Only the platform's own `healthy` now reads as clean. A store's counts
show "not checked" when it did not answer, and the banner names every way
the run covered less than a full check (unavailable, incomplete,
truncated, checks switched off). The verdict lives in
src/lib/integrity-verdict.ts. The page now uses @wip/client's
IntegrityCheckResult instead of its own interface, which had drifted from
the served shape. The NL Query model backlog item now records that it was
filed in the KB.

Tests: unit 432/432 (8 new); E2E integrity + smoke 18/18 on wip.localhost
Discovered: the platform's `partial` status outranks found errors, so the page derives its colour from the issues and the coverage, not from the status alone

## 165ed2d — test: a guarded E2E applies system restores and activates an orphaned grant
**Time:** 2026-12-07 08:03
**Author:** Peter S <189785956+peterseb1969@users.noreply.github.com>
**Files:** 4 changed, +124/-12
**Tests:** not recorded
**Why:** The system-auth spec stops at dry runs because an applied restore changes
the install's auth state and a mirror is stack-wide. This spec runs only
when E2E_ALLOW_AUTH_RESTORE names the install under test. On one
namespace it takes a system backup holding a group grant, deletes and
re-creates the namespace (new namespace id, grants purged), then: an
upsert Apply writes the grant back orphaned; Activate on the API Keys page
makes it effective; a mirror Apply, held until the typed confirmation,
removes a grant made after the backup. Both flows leave the untested-live
list in KNOWN_ISSUES.

Tests: system-restore-apply 1/1 on tc02 (admin login, throwaway install); skipped on default without the gate; tc02 left with no orphans and its keys intact
Discovered: deleting a namespace purges its grants, so delete plus re-create plus restore is enough to make an orphan on a single stack

## d5e4932 — docs: tc02 runs the guarded restore spec with its own e2e user
**Time:** 2026-12-07 08:05
**Author:** Peter S <189785956+peterseb1969@users.noreply.github.com>
**Files:** 1 changed, +1/-1
**Tests:** not recorded
**Why:** Tests: not run (docs only)

## c02846c — feat: NL Query answers through Anthropic or any OpenAI-compatible model
**Time:** 2026-12-07 08:36
**Author:** Peter S <189785956+peterseb1969@users.noreply.github.com>
**Files:** 31 changed, +1829/-546
**Tests:** not recorded
**Why:** NL Query could talk only to Anthropic. It now runs on WIP's query preset
provider seam: server/lib/ holds llm.ts, llm-config.ts and agent-loop.ts
copied unchanged from the preset, with their node:test suites (npm run
test:server-lib, part of npm test). An OpenAI-compatible endpoint with
tool calls (oMLX, Ollama, vLLM, LM Studio, a hosted service) is chosen by
LLM_PROVIDER / LLM_BASE_URL / LLM_MODEL or by an admin on the API Keys
page, whose Anthropic key card becomes the NL Query model card
(GET/POST /api/config/llm behind requireAdmin; /api/nl/anthropic-key is
gone). A change is probed with one completion carrying one tool before
it applies, and written to LLM_SETTINGS_FILE and the provider's key file
(0600) when the deployment declares them, so it survives a restart.

Anthropic keeps RC's own adapter (server/nl/anthropic-provider.ts) behind
the preset's Provider interface, because the preset's drops what RC's
answers depend on: the thinking effort, 16000 max tokens (thinking counts
toward them; the preset sends 4096), the refusal fallback, the notes for
a refused, cut-off or overlong answer, the served model and usage. It
also sends each tool-using turn back exactly as the API returned it,
thinking blocks included, which the API requires within a tool-use turn.
NL_QUERY_MODEL and NL_QUERY_EFFORT keep working.

Tests: unit 444/444 (12 new) + server/lib 26/26; tsc clean; E2E smoke + api-keys 20/20 on wip.localhost; live on default: the same tool question answered through claude-sonnet-5-5 and through oMLX Qwen4 after a probed switch
Discovered: the preset's Anthropic adapter on claude-sonnet-5-5 returned no thinking blocks and no error on a live tool turn, so its dropped thinking blocks did not bite there; its 4096-token cap still can on long answers

## 9225dd1 — fix: a model that cannot be reached is reported with its cause; NODE_EXTRA_CA_CERTS documented
**Time:** 2026-12-07 09:12
**Author:** Peter S <189785956+peterseb1969@users.noreply.github.com>
**Files:** 7 changed, +76/-6
**Tests:** not recorded
**Why:** Switching NL Query to an HTTPS model endpoint with a private certificate
(an internal oMLX gateway) failed on dev-test with only "Connection
error.": the SDK's summary of a TLS failure, UNABLE_TO_VERIFY_LEAF_SIGNATURE,
because RC's Node did not trust the endpoint's CA. RC now runs the probe
itself (the preset's request, unchanged) and describes a failed probe or
question by the error's cause chain, naming an untrusted certificate and
pointing at NODE_EXTRA_CA_CERTS. The copied server/lib modules stay as
the preset ships them. README, .env.example and ARCHITECTURE document
NODE_EXTRA_CA_CERTS, which a deployment supplies from the install's
operator secret extra-ca.

Tests: unit 446/446 (2 new) + server/lib 26/26; tsc clean
Discovered: RC's manifest lacked NODE_EXTRA_CA_CERTS, which the KB declares; with it added on dev-test the local model is reported working
