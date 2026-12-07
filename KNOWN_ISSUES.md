# RC-Console — Known Issues

## Open Issues

### NL Query: answer through a configurable model, not only Anthropic
**Status:** backlog (wanted eventually, per Peter, 2026-12-07); filed in the KB as a case for RC the same day
**Severity:** low
**Description:** NL Query talks to Anthropic only: `server/nl/query.ts` builds the `@anthropic-ai/sdk` client and runs its own tool loop on `client.beta.messages.create` with `NL_QUERY_MODEL` and `NL_QUERY_EFFORT`. The key comes from `server/nl/anthropic-key.ts`: an admin's in-memory override (API Keys page, `AnthropicKeyCard`), else `ANTHROPIC_API_KEY`. The query preset now lets an app answer through Anthropic or any OpenAI-compatible endpoint with tool calls (a local model through oMLX, Ollama, vLLM or LM Studio), chosen in configuration and switchable at runtime after a one-call probe.
**Context:** The KB's guide is PAPER-129, "Retro-fitting the configurable askBar model into an existing query app" (WIP `develop` at `60fe6f8a`). It is written for `--preset query` apps, which RC is not, so its file copies don't apply as they stand. What carries over:
- the three library modules from `<WIP>/scripts/scaffold-query/server/lib/`: `llm.ts` (the provider interface and both adapters), `llm-config.ts` (provider, endpoint, model and key resolution) and `agent-loop.ts`, with their tests;
- RC's loop in `query.ts` becomes a `runAgentLoop` call, and its sessions hold neutral messages;
- `anthropic-key.ts` and the `/api/nl/anthropic-key` routes become `/api/config/llm` behind `requireAdmin()`. The API Keys page's card becomes a provider, endpoint and model card;
- `npm install openai`, and `LLM_*` variables plus a settings file on a persistent volume in `apps/react-console/wip-app.yaml`.

RC-specific points to settle first:
- `NL_QUERY_EFFORT` (adaptive thinking) is Anthropic-only;
- RC's override is in memory, while the preset persists a settings file;
- RC's tools in `server/nl/tools.ts` must map to the preset's `ToolSpec`.

### System restore: Apply has never run against a live Registry
**Status:** to do (untested live)
**Severity:** low
**Description:** The System tab's restore (Backup & Restore → System) is checked live only as a dry run. The E2E suite stops at the report and the disabled mirror Apply, on purpose: an applied restore changes the install's keys, grants, reservations and attachments. Unit tests cover building the Apply request (plan pinned to the dry run, typed confirmation for mirror) but not a real Apply.
**Context:** Needs a throwaway stack. Apply an upsert, then a mirror, from a system backup of that same stack, and check the report against the Registry afterwards. With several installs on this host (`tc01`, `tc02`, `qwen`), one of those may serve if its owner agrees.

### Orphaned grants: Activate has never run on a real orphan
**Status:** to do (untested live)
**Severity:** low
**Description:** API Keys → Orphaned grants lists grants a restore wrote for namespaces the stack doesn't have, with Activate on each one whose namespace now exists. The E2E checks only the listing, because no install has had an orphaned grant to activate.
**Context:** One way to make an orphan: a system backup with a grant on a namespace, restored on a stack without that namespace. Then create the namespace as a platform admin and use Activate. Pairs with the system restore item above, on the same throwaway stack.

### Parity: adopt `GET /api/reporting-sync/parity/status` when the platform ships it
**Status:** backlog
**Severity:** low
**Description:** A new reporting-sync endpoint, coming soon, for monitoring the parity self-checks the platform already runs (per Peter, 2026-10-30). RC should show what it reports. Today the Parity tab of the PostgreSQL page runs its own checks with `GET /api/reporting-sync/parity`, one request per namespace and only when the operator asks, because each check reads every document count in that namespace. The endpoint is not on WIP `develop` yet (`149f9d3f`), so its response shape is unknown.
**Context:** Once it ships, read its definition (reporting-sync `main.py`, the `@wip/client` method and its release note) before building on it. Likely use: show the platform's self-check status for every namespace when the Parity tab opens, instead of "not checked", and keep the per-namespace check for detail.

### Identity Maintenance: what the platform leaves undocumented
**Status:** known
**Severity:** low
**Description:** One detail of the rehash pass is not settled, so the page does not guess at it: the reporting follow-up is stated two ways, replay the affected templates or run a forced batch sync, and which refreshes the identity hash column has not been tested. The page shows the platform's own note unmodified and points at the PostgreSQL page's Batch Sync tab. (The Registry re-key outcome was settled from the Registry's code: `rekeyed` and `unchanged` are success, and every other status, including `conflict` and `not_found`, counts as failed.)
**Context:** Settle it against a namespace that has documents with legacy-format hashes, then name the follow-up in the page. The apply path is covered by the component tests only: such documents cannot be created through the API, so the E2E spec previews a fresh namespace.

### Registered views: edits to app-owned views are overwritten by the app
**Status:** known (by design)
**Severity:** low
**Description:** Apps re-register their views on every bootstrap. Replacing an app-registered view from the Views tab lasts only until that app next starts.
**Context:** This is the platform's intended lifecycle. The Views tab detects views whose `registered_by` isn't this console and shows a warning in both the detail and edit views. RC stamps its own saves `rc-console:<user>`.

### Registered views: listing can be stale after a Vite hot-reload (dev only)
**Status:** known
**Severity:** cosmetic
**Description:** In `npm run dev`, a hot-reload of the views hooks module can leave the Views tab's listing showing the previous definition after a save, while the row preview is current. A normal page load does not reproduce it, and it was verified clean on reload.
**Context:** A development artifact of module hot replacement, not a production issue.

### Edge-type endpoint picker offers only the edge's own namespace
**Status:** known (by design)
**Severity:** low
**Description:** The Source/Target template pickers in the template builder list only entity and reference templates in the edge type's namespace.
**Context:** An edge document's `source_ref`/`target_ref` must resolve within the edge's own namespace (the platform rejects cross-namespace edges), and a bare value resolves only there. Endpoints that don't exist in the selected namespace (e.g. a duplicate retargeted to another namespace) are listed ticked with "not in <ns>" so they can be removed.

### Document form: reference search depends on reporting sync
**Status:** known (by design)
**Severity:** low
**Description:** Typing in a document reference picker searches through reporting-sync (`POST /api/reporting-sync/search`, substring). A document becomes searchable once reporting-sync has it, normally within seconds. A target template with `reporting.sync_enabled: false` is not searchable, and the picker says so. Its documents can still be picked from the unsearched list, which shows the 100 most recently updated per namespace.
**Context:** The document store's own query (`/documents/query`) filters on fields with AND only, so it can't search "any column" across templates. Reporting search is the platform's search primitive for that.

### Document form: reference fields of type term offer the first target terminology only
**Status:** known
**Severity:** low
**Description:** A `reference` field with `reference_type: term` and several `target_terminologies` offers terms from the first one; a note under the picker names the others. None exist on wip-local.
**Context:** Term search takes one terminology per call. Merging several searches is the fix if such a field ever appears.

### Document form: file uploads orphan on form abandonment
**Status:** known
**Severity:** low
**Description:** A file uploaded into a `file` field stays in storage with `reference_count = 0` if the form is cancelled or abandoned.
**Context:** The Files page flags orphans (`reference_count === 0` / status `orphan`) for manual cleanup. Possible fixes are tracking pending uploads and prompting on unload, or a server-side TTL on unreferenced files.

### Document form: object fields without a template use a JSON textarea
**Status:** known (by design)
**Severity:** cosmetic
**Description:** An `object` field (or array of objects) that names no template renders as a plain textarea with JSON parse validation (`ObjectFieldInput.tsx`). Objects shaped by a template get a sub-form.
**Context:** Without a template there is no schema to build a form from. This is an admin tool, and the textarea is enough for users who understand the JSON structure.

### Platform: reporting schemas reappear after namespace deletion
**Status:** known (platform)
**Severity:** low
**Description:** On wip-local, 34 of 47 reporting schemas belong to no namespace. They are left behind by deleted test namespaces. The Table Browser lists one namespace chip per schema, so dead namespaces show up there (the chip area is capped so they no longer crowd out the table list).
**Context:** Filed as CASE-916. The evidence suggests a document event applied after the namespace's schema was dropped re-creates the schema.

### Platform: terms inside nested objects are not validated or resolved
**Status:** known (platform)
**Severity:** low
**Description:** A `term` field inside a nested template object (an array item or object field with a template ref) is stored as submitted. An unknown value is accepted, and a term name is not resolved to the term's value. No term reference is recorded. Probed on wip-local 2026-10-19; mandatory, type and unknown-key checks do apply to nested fields. RC's sub-form offers only real terms, so values entered through RC are valid; values written through the API may not be.
**Context:** Platform behaviour, filed as CASE-915. Top-level term fields are resolved.

### NL Query needs an Anthropic key
**Status:** known
**Severity:** low
**Description:** The NL Query page shows an "unavailable" notice unless `ANTHROPIC_API_KEY` is set, or a key is provided at runtime on the API Keys page (held in memory only, lost on restart). wip-local currently has neither, so the agent's end-to-end behaviour, including the `list_registered_views` tool added 2026-10-12, has only been verified at the tool level (`executeTool` against live WIP), not through Claude.
**Context:** Everything else in the app works without it.

### MongoDB query pad: no aggregation pipelines yet
**Status:** deferred (by design for the first cut)
**Severity:** low
**Description:** The MongoDB query pad runs `find` (filter, projection, sort, limit, skip) plus a total count. Aggregation pipelines aren't supported.
**Context:** Analytics belong in the PostgreSQL Query Pad. A pipeline editor would reuse `CodeEditor` and `findUnsafe` (`server/infra/mongo-query.ts`), and would also have to reject `$out` and `$merge` (the `read` role refuses them, but RC should name the reason) and keep `maxTimeMS`.

### No ontology graph visualization
**Status:** deferred
**Severity:** low
**Description:** The Vue console draws ontology graphs with Cytoscape.js. RC shows term relations (Relationships tab) and a Hierarchy tab, but no graph view.
**Context:** Peter approved deferring this.

### Bundle size warning on build
**Status:** known
**Severity:** cosmetic
**Description:** The production JS bundle is one chunk of about 1,112 kB (288 kB gzipped; measured 2026-10-12), above Vite's 500 kB warning.
**Context:** Not a functional issue. Route-based splitting with `React.lazy()` would reduce it.

### E2E suite: local only
**Status:** known (phase 1 complete, local)
**Severity:** low
**Description:** `npm run test:e2e` (Playwright) covers smoke, the data lifecycle, imports, same-named templates across namespaces, relationships, reporting (incl. CSV export, Table Browser download, Parity and a forced Batch Sync), template versioning, access control, files, API keys, the registry, form validation, the term and document-reference pickers past their first page, nested template objects, integrity and the infrastructure pages: 74 tests, about 2.5 min against wip-local (the API key tests wait out the key cache; the integrity check scans the whole instance). Every sidebar page has at least a smoke test; the main write paths have functional tests. It does not run in CI.
**Context:** Phase 1 is local only, by decision (2026-10-18). Run it before image builds. CI would need a WIP install per run (phase 2, not planned). NL Query and backup/restore are deliberately excluded for now.


### OIDC mode: the server ended when Dex was not yet up at start-up
**Resolved:** 2026-10-30
**Description:** With `OIDC_ISSUER` set, start-up awaited OIDC discovery against Dex before listening, and `main()` turned any failure into `process.exit(1)`. On a redeploy the app can start before Dex. In dev (`--app-source`) `tsx watch` then waits for a file change and Vite keeps the container alive, so nothing restarted it.
**Resolution:** `startAuth()` runs discovery in the background after the server listens, retried with backoff (1 s doubling to 30 s) and logged per attempt. Until it succeeds, `requireAuth` answers 503 with `Retry-After` for every non-public request, and so does the login callback. The gate keys on the configured mode, not on discovery having finished: falling through to the gateway rules while pending would have trusted a forged `X-WIP-User` header. The health probes keep answering and report `auth: off | pending | ready`. Covered by `tests/unit/auth-oidc-startup.test.ts`. Not exercised against a real Dex starting up: no install here runs RC in OIDC mode.

### Query editors were plain textareas; no MongoDB query editor
**Resolved:** 2026-10-18. The shared CodeMirror 6 `CodeEditor` serves the Query Pad, the registered-view editor and the new MongoDB query pad: highlighting, autocomplete, Ctrl/Cmd+Enter, Format.

### MongoDB page refused once MongoDB required authentication (CASE-892)
**Resolved:** 2026-10-18. The page logs in as the deployer-injected `MONGO_USER` (`read-all` role, read-only). Verified live on wip-local. The document-browse filter now rejects `$`-prefixed field paths, which would otherwise run server-side JavaScript under the read role.

### NATS page unreachable once NATS required authentication (CASE-852)
**Resolved:** 2026-10-17. WIP `f0fc0a64` added the read-only `nats-monitor` role, and RC's manifest declares `nats_client: {roles: [nats-monitor]}`. The deployer injects `NATS_URL`, `NATS_USER=react-console` and `NATS_PASSWORD`; verified live on wip-local (all three NATS routes return data as `react-console`).

### Platform: first query after a column-changing view replace failed (CASE-859)
**Resolved:** 2026-10-12 (reporting-sync `94238418` prepares each `/query` explicitly; verified on wip-local, 6/6 reads succeed after a replace). RC's one-shot retry was removed.

### Platform: `ReportQueryResult.rows` mistyped; empty results had no columns (CASE-861)
**Resolved:** 2026-10-12 (@wip/client 0.54.0 `4ffeb597`; server columns fix in `94238418`). RC adopted 0.54.0 and now reads `/query` through `client.reporting.runQuery`.

### Platform: legacy edge-type endpoints served `resolved: null` (CASE-858)
**Resolved:** 2026-10-12 (template-store `45931c5e` adds `POST /api/template-store/maintenance/heal-endpoints`). Run on wip-local for kb, library, dev-wip-song and restore-rerun: 99 entries filled, 0 unresolvable, no version bumps. Other installs with pre-CASE-830 edge types need the same pass (dry-run first). RC still reads `lookup_value`, which works either way.

### Document table view returned 500 on some templates (CASE-35)
**Resolved:** before 2026-10-12 (CASE-35 closed, platform side)
**Description:** `GET /api/document-store/table/{template_id}` returned 500 for some templates (e.g. `aa.AA_CHARACTER`).
**Resolution:** Fixed in WIP. The current `AA_CHARACTER` template's table view returns 200 on wip-local (checked 2026-10-12).

### Nested-object arrays were read-only; their items edited as JSON
**Resolved:** 2026-10-19
**Description:** Arrays of template objects without an item type showed a read-only notice. The three real ones on wip-local (`aa.AA_BOOK_STRUCTURE.chapters`, `aa.AA_CHARACTER.relationships`, `pbs-clintrial.PCT_TRIAL_ELIGIBILITY.criteria`) declare `array_item_type: object` and rendered one JSON textarea per item. Items were keyed by position while each textarea kept its own text, so removing an item showed another item's JSON. Editing an object field sent the whole new object as the merge patch, which kept any key removed from it.
**Resolution:** Template-shaped objects (array items and object fields) get a sub-form at the pinned template version (`NestedObjectInput`), recursing through FieldInput. Array items keep stable keys. Edits are sent as a real merge patch (`mergePatch`), with removed nested keys as `null`.

### Reference picker offered the first target template only, at most 50 documents
**Resolved:** 2026-10-19
**Description:** `DocumentRefPicker` listed the first 50 documents of the field's first target template and filtered those in the browser. A field allowing several templates (e.g. kb `FLAG_RECORD.flagged_document`, nine) offered one of them. A field with no targets listed documents from every namespace. An existing reference outside the 50 showed "(not found)". Documents were named by guessing at `name`/`title` keys.
**Resolution:** Candidates are the active documents of every target template, in the namespaces the document may reference: its own, `wip` when open, and `allowed_external_refs`. Edge endpoints are limited to the edge's own namespace. The unsearched list shows the 100 most recently updated per namespace. Typing searches all of them through reporting search. A stored id is looked up on its own. Documents are named by the template's header fields, else its identity fields. In edit mode the form now uses the document's namespace, which can differ from its template's.

### Term picker reached only the first 1000 terms
**Resolved:** 2026-10-19
**Description:** `TermFieldInput` loaded at most 1000 terms (the list endpoints' page maximum) and filtered them in the browser by value and label. On wip-local, `pbs-clintrial-ref.PCT_MOLECULE` has 11,210 terms whose readable names are names (aliases), not labels, so most terms could not be picked, and an existing document holding one showed "(not found)".
**Resolution:** Typing now runs the platform's term search (`defStore.searchTerms`, substring, scoped to the field's terminology, best 100 matches), which also matches names. A stored value outside the first page is looked up directly. The unsearched dropdown still lists the first 1000 terms.

### Term picker capped at 100 terms
**Resolved:** before 2026-10-12
**Description:** `TermFieldInput` loaded only 100 terms per terminology.
**Resolution:** It requested `page_size: 1000`. Superseded by the search above.

### OIDC auth not tested end-to-end
**Resolved:** 2026-04-09
**Description:** OIDC auth middleware was untested with a live Dex instance from this console.
**Resolution:** Tested end-to-end as part of CASE-38 production deployment. Added the OAuth state parameter, trust proxy, and session cookie path fixes.

### Backup archive OOM on large namespaces (CASE-28)
**Resolved:** 2026-04-09
**Description:** ArchiveWriter caused OOM when backing up large namespaces.
**Resolution:** Fixed on the WIP side. Backup downloads stream through the Express proxy, and since 2026-07 restore uploads stream too (@wip/proxy 0.5.0).

### Template duplicate creates broken copy (CASE-36)
**Resolved:** 2026-04-09
**Description:** Duplicating a template via the UI produced a broken copy.
**Resolution:** Fixed on the WIP side. The amber warning was removed from the Duplicate button.

### Vite pre-bundled deps cache after lib bump
**Resolved:** 2026-04-08
**Description:** After bumping @wip/client and @wip/react, Vite served stale pre-bundled exports (`SyntaxError: does not provide an export named …`).
**Resolution:** Delete `node_modules/.vite` and restart `npm run dev`. This is standard cache hygiene after tarball bumps, not a code bug.
