# RC-Console

A React + TypeScript admin console for WIP (World In a Pie). It replaces WIP's Vue 3 console. It manages every WIP entity type across all namespaces, inspects the infrastructure directly (PostgreSQL reporting, MongoDB, NATS), runs referential-integrity checks, covers backup/restore end to end, and offers a natural-language query interface powered by Claude or any OpenAI-compatible model with tool calls.

## What the user sees

The sidebar is flat, grouped into Overview / Data / Infrastructure / Health / Admin / Tools (`src/components/layout/Sidebar.tsx`). A global namespace selector sits in the top bar and is disabled on the cross-namespace infra pages (`/postgres`, `/mongodb`, `/nats`).

- **Dashboard** — service health cards with per-service build provenance (version, sha, image tag where the service exposes it), namespace summary, recent activity, recent items, data-quality card, infra quick status, quick actions.
- **Namespaces** — create/edit (isolation mode, deletion mode with the `confirm_enable_deletion` guard, ID algorithm config), stats, and a **grants** panel per namespace (read/write/admin grants for users, groups and API keys).
- **Terminologies** — list with server-side sorting and search (by value, label, or UUID); detail with term management, validate, export (JSON/CSV), and **import** from file (CSV/TSV, JSON array, OBO Graph JSON, plain-text `.obo`). Ontology files bring their term relations along. Import is available from the list page (creates the terminology) and from a terminology's detail page (imports into it). Formats: see IMPORT_FORMATS.md.
- **Term detail** — Overview (edit/deprecate/delete), Relationships (add/delete typed relations), Hierarchy (lazy ancestor/descendant trees for every relation type, not only `is_a`), Raw JSON. Tabs are deep-linkable (`?tab=`).
- **Templates** — list with usage filter (entity / reference / edge type) and server-side sorting. Detail per version (`?v=`) with field inspector, edge contract for edge types, header fields, deactivate/reactivate a specific version, duplicate. Builder with a field editor, validation rules, `header_fields`, reporting config including cross-version views, field renames, pinned-version pickers for template references, and edge-type creation (source/target endpoint pickers scoped to the edge type's own namespace). After a save that mints a version, the builder shows a version-impact panel (how many live documents the new version affects, and whether migration is possible) before you continue.
- **Documents** — template selector (it also lists templates owned by another namespace that this namespace has documents for), rows summarised via the template's `header_fields`, server-side sorting, and an all-templates view. Auto-generated create/edit forms covering every field type; edit uses RFC 7396 JSON Merge Patch with optimistic concurrency. Table view with CSV export, CSV import wizard, validate, archive. Detail shows hydrated references, a version inspector (historical snapshot + diff vs current), and for edge types and their endpoints, relationship and traversal panels.
- **Files** — paginated browser, preview (image/video/audio/PDF/text, streamed through the backend), orphan badges for unreferenced files.
- **Registry** — entry search and browse, by-term search mode, entry detail with synonyms.
- **PostgreSQL** — six tabs:
  - **Table Browser**: an entity-first inventory grouped by namespace, with filters in the URL. Selecting a table shows its columns and a paginated data view with CSV export.
  - **Views**: list, create, edit, delete and preview **registered reporting views** in every namespace.
  - **Query Pad**: SQL scoped to a namespace, with history and CSV export. The editor highlights PostgreSQL, autocompletes table, view and column names, runs on Ctrl/Cmd+Enter and formats on Shift+Alt+F (also in the registered-view editor).
  - **Batch Sync**: namespace-scopable sync with an optional force rebuild.
  - **Parity**: per-namespace documents-vs-reporting checks, run per namespace or for all.
  - **Settings**: a read-only view of how the reporting database is configured, as the reporting role's sessions see it. Every setting with its value, where the value comes from and what changing it takes (session, role or database; config reload; restart), plus the defaults a role or database carries and whether each covers the session read. Filter by name, category or "not at default". It changes nothing.
- **MongoDB** — database → collection → document drill-down with indexes, plus a read-only query pad per collection: filter, projection and sort as Extended JSON, with field and operator autocomplete, a limit, paging and the total match count.
- **NATS** — stream cards with consumer details; friendly banner when NATS isn't deployed.
- **Integrity** — on-demand cross-service referential integrity checks.
- **Audit Explorer** — full-text entity search with reverse-reference inspection.
- **Activity** — activity feed and audit log.
- **API Keys** — runtime key management: create (plaintext shown once), revoke, edit. Each key shows its tier and effective per-namespace permissions. Also holds the **NL Query model card**: an admin chooses Anthropic or an OpenAI-compatible endpoint (a local model, for example), with its model and key. The choice is tried with one request before it applies and is kept across restarts when the deployment has a settings volume.
- **Backup & Restore** — three tabs:
  - **Backup**: single namespace, several namespaces fanned out as separate jobs, or one combined archive.
  - **Restore**: upload, manifest pre-read, preview, then restore (original IDs), fresh (new IDs, with a namespace map) or merge.
  - **Validate**: namespace integrity.

  Jobs are tracked asynchronously, and large archives download through a streaming route.
- **Identity Maintenance** — recompute stored identity hashes for one namespace (the document-store rehash pass). It always starts as a preview, then Apply, behind a confirmation, rewrites the hashes. The result shows documents rewritten apart from the Registry re-key outcome, collisions as report-only, and the platform's reporting note. Admin only (`WIP_ADMIN_GROUPS`, default `wip-admins`), enforced by RC's server.
- **NL Query** — chat interface. The configured model answers questions using read-only WIP tools (see ARCHITECTURE.md → NL query).

## How to run

### Local (host)

```bash
# Install dependencies (@wip/* libs are versioned tarballs in libs/)
npm install

# Configure environment
cp .env.example .env
# Edit .env — at minimum WIP_BASE_URL and a WIP key source (see below)

# Express (tsx watch) + Vite concurrently
npm run dev

open http://localhost:5174
```

Express listens on `PORT` (default **3011**, `server/index.ts`). Vite serves the SPA on **5174** (`vite.config.ts`) and proxies `/wip`, `/api`, `/health` and `/auth` to `http://localhost:3011`. `dev:server` sets `NODE_TLS_REJECT_UNAUTHORIZED=0` because WIP's local cert is self-signed.

### Under wip-deploy (`--app-source`)

```bash
wip-deploy add-app react-console --app-source ~/Development/WIP-RC --name default
open https://rc.wip.localhost:8443/
```

The `default` dev install runs at `wip.localhost:8443` and serves each app at the root of its own origin, so RC is at `https://rc.<host>/`. WIP no longer serves anything under `/apps/`, and old `/apps/rc/` links have no redirect.

The deployer builds `Dockerfile.dev`, which bind-mounts the repo and runs `npm run dev` through `docker-entrypoint-dev.sh`. That entrypoint re-runs `npm ci` into a named `node_modules` volume only when `package-lock.json` changes, so restart the container after a lockfile change. Caddy routes `rc.<host>` to Vite on 5174. Express runs on 3011 inside the container. The app's origin label is **`rc`**, not `react-console`. The manifest lives in the WIP repo at `apps/react-console/wip-app.yaml`.

Note: `--app-source` mounts the repo, so `dotenv` loads this `.env` inside the container too. Any path in `.env` must therefore tolerate not existing there (see `WIP_API_KEY_FILE` below).

### Production

```bash
npm run build         # Vite build → dist/
npm start             # Express serves dist/ + API (NODE_ENV=production)
```

Or with Docker (multi-stage `Dockerfile`):

```bash
docker build -t rc-console .
docker run -p 3011:3011 --env-file .env rc-console
```

The image's healthcheck hits `/health` (public even in OIDC mode; `/api/health` is an alias for the deployable-app contract, and `/api/app-config` serves `{"namespace": null}`). CI: `.gitea/workflows/test.yaml` runs tsc, the test suite and a production build. `.github/workflows/build.yaml` builds and pushes a dual-arch image to GHCR on manual trigger.

## Environment variables

Server-side (`process.env`, loaded from `.env` by `dotenv`):

| Variable | Required | Description | Example |
|----------|----------|-------------|---------|
| `WIP_BASE_URL` | No (default `https://localhost:8443`) | WIP gateway URL | `https://localhost:8443` |
| `WIP_API_KEY_FILE` | One key source required | Path to a file holding the WIP key, typically the live wip-deploy secrets file. Read at startup, so key rotation is picked up on restart. Takes precedence over `WIP_API_KEY` when the file is readable and non-empty. | `~/.wip-deploy/wip-local/secrets/api-key` |
| `WIP_API_KEY` | One key source required | Literal WIP key. Fallback when the key file is unset or unreadable; this is what the deployer injects into containers, where a host path from `.env` doesn't exist. | — |
| `MONGO_URI` | No | MongoDB connection string for the MongoDB page, without credentials | `mongodb://localhost:27017/` |
| `MONGO_USER` | No | MongoDB user (authenticates against `admin`); the deployer injects it for the `read-all` role. Unset = anonymous. | `react-console` |
| `MONGO_PASSWORD_FILE` / `MONGO_PASSWORD` | With `MONGO_USER` | The user's password: the file wins, the literal value is the fallback | `~/.wip-deploy/wip-local/secrets/mongo-password-react-console` |
| `NATS_URL` | No | NATS URL for the NATS page | `nats://localhost:4222` |
| `NATS_USER` | No | NATS user for the NATS page; the deployer injects it when RC's manifest declares a `nats_client`. Unset = anonymous. | `react-console` |
| `NATS_PASSWORD_FILE` / `NATS_PASSWORD` | With `NATS_USER` | The user's password: the file (re-read on every connect) wins, the literal value is the fallback | `~/.wip-deploy/wip-local/secrets/nats-password-react-console` |
| `NATS_CREDS_FILE` | No | JWT + nkey creds file; replaces user/password when set | — |
| `NATS_INBOX_PREFIX` | No | Reply-inbox prefix (default `_INBOX_<NATS_USER>`, matching the per-user grant) | — |
| `ANTHROPIC_API_KEY` | No | Claude key for NL Query. A key set on the API Keys page wins over it. | `sk-ant-...` |
| `ANTHROPIC_API_KEY_FILE` | No | File holding the Claude key, read before `ANTHROPIC_API_KEY`; the API Keys page writes a new key here | `/data/anthropic-key` |
| `NL_QUERY_MODEL` | No | Claude model for NL Query (default `claude-sonnet-5-5`) | — |
| `NL_QUERY_EFFORT` | No | Thinking depth for NL Query on Anthropic: `low` (default), `medium`, `high`, `xhigh`, `max` | `medium` |
| `LLM_PROVIDER` | No | `anthropic` (default) or `openai-compatible` | `openai-compatible` |
| `LLM_BASE_URL` / `LLM_MODEL` | For openai-compatible | The endpoint and the model name it serves | `http://localhost:8092/v1` |
| `LLM_API_KEY` / `LLM_API_KEY_FILE` | No | Key for the OpenAI-compatible endpoint (a local one usually needs none) | — |
| `LLM_SETTINGS_FILE` | No | Writable file where the API Keys page keeps provider, endpoint and model across restarts | `/data/llm-settings.json` |
| `NODE_EXTRA_CA_CERTS` | No | PEM file of extra CA certificates Node trusts, for a model endpoint with a private certificate (e.g. `https://macstudio.internal/omlx/v1`). Without it such an endpoint fails with a certificate error. Read at start. Deployed: the install's operator-supplied `secrets/extra-ca`, mounted as a file | `/etc/wip-files/extra-ca` |
| `PORT` | No | Express port (default 3011) | `3011` |
| `NODE_ENV` | No | `production` serves `dist/` with an SPA fallback and secure cookies | `production` |
| `SESSION_SECRET` | No | Express session secret (OIDC mode) | random string |
| `OIDC_ISSUER` | No | Public OIDC issuer; setting it enables standalone OIDC login | `https://localhost:8443/dex` |
| `OIDC_INTERNAL_ISSUER` | No | Issuer URL for server-to-server discovery (defaults to `OIDC_ISSUER`) | `http://wip-dex:5556/dex` |
| `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | No | OIDC client (defaults `wip-apps` / `wip-apps-secret`) | — |
| `ALLOWED_GROUPS` | No | Comma-separated groups allowed into the app. Applied to the OIDC session and, behind the WIP gateway, to its `X-WIP-Groups` header. When set, a request without identity gets 401 (only health and auth paths stay public). Empty = any authenticated user, and dev mode without auth. | `wip-admins` |
| `WIP_ADMIN_GROUPS` | No | Groups treated as admins for admin-only server routes (e.g. choosing the NL Query model). Default `wip-admins`. | `wip-admins` |

Key resolution lives in one place: `server/wip-key.ts` serves the direct callers (infra health, file and backup streaming, NL tools). `@wip/proxy` uses the same precedence for `/wip`: `apiKeyFile`, then the inline key.

**Auth modes.**
- **Gateway mode** (deployed): `wip-auth-gateway` injects `X-WIP-User` / `X-WIP-Groups`, and `/api/me` reads them.
- **Standalone OIDC**: set `OIDC_ISSUER`.
- **Neither set**: open dev mode, where `/api/me` answers `anonymous`.

Build-time (Vite): `VITE_BUILD_STAMP` / `VITE_BUILD_SHA`, which feed the footer build stamp. Both are Dockerfile build args. There is no base path: the image is built at `/`.

## WIP prerequisites

RC-Console is a cross-namespace administration console. It owns no data model: no terminologies, templates or namespace of its own. It works with whatever exists in the connected WIP instance. It needs a key that can see every namespace, which the wip-deploy admin/proxy key provides.

The system terminology `_ONTOLOGY_RELATIONSHIP_TYPES` populates the relationship-type dropdown in the ontology browser. A hardcoded fallback list is used if it is missing.

Optional platform modules are detected at runtime. If reporting-sync, NATS or MongoDB is absent, its page shows a "not deployed" banner instead of failing.

## Tech stack

| Concern | Choice |
|---------|--------|
| Frontend | React 19, TypeScript, Vite 6 |
| Styling | Tailwind CSS 3 with the WIP palette tokens (`tailwind.config.js`), Inter |
| Icons | Lucide React |
| Data fetching | TanStack Query v5, @wip/react 0.20.0 hooks |
| WIP client | @wip/client 0.54.0 |
| Routing | React Router v7 |
| Backend | Express 5, @wip/proxy 0.5.1, tsx |
| Auth | openid-client (standalone OIDC), gateway headers otherwise |
| Infra connections | mongodb, nats (npm) |
| NL Query | @anthropic-ai/sdk, openai (OpenAI-compatible endpoints) |
| CSV parsing | PapaParse |
| Markdown | react-markdown, remark-gfm |
| Testing | Vitest, Testing Library (jsdom) |

The @wip/* libs are pinned to versioned, immutable tarballs (`file:libs/wip-<lib>-<version>.tgz`) checked into git. On a lib refresh, `git rm` the old tarball and `git add -f` the new one.

## Tests

```bash
npm test            # Run once: vitest, then the query preset's server/lib suites (npm run test:server-lib)
npm run test:watch  # Watch mode
npx tsc --noEmit -p tsconfig.json   # Type-check (also run by CI)
npm run test:e2e    # End-to-end, against a running WIP install (default: default)
```

**Unit tests:** 189 across 20 files in `tests/unit/`. They cover:
- UI components;
- NL query tools: definitions, SQL guard, wire shapes, key handling, data-model scoping, result size;
- NL query model: RC's Anthropic adapter under the preset's loop (effort, fallback, refusal note, thinking blocks sent back unchanged), settings resolution, the probe before a change applies, and persistence to the declared files;
- NATS and MongoDB credentials, and the MongoDB query-pad safety checks;
- gateway access control;
- the code editor's formatting and completions;
- terminology import parsing;
- archive helpers;
- PostgreSQL browser filters;
- registered-view helpers;
- reference-field target resolution;
- the template editor's version warnings;
- file-field MIME type patterns.

**End-to-end tests** (`tests/e2e/`, Playwright with the system Chrome) run against RC behind the install's router.
- **Setup:** global setup deletes leftover `rc-e2e-*` namespaces, creates a disposable `rc-e2e-<timestamp>` namespace plus a `-twin` namespace for same-named-template checks, and logs in once through Dex as `e2e@wip.local`. Teardown deletes both.
- **Specs:**
  - smoke: health endpoints, and every page loads with no error state or console error;
  - the data lifecycle: terminology, term, Template Builder, document form, edit to version 2, archive;
  - imports: a terminology from a CSV, more terms into it (existing ones skipped), documents from a CSV through the column-mapping wizard (alias resolution, a bad row reported);
  - API keys: a namespace-scoped key with a write grant created in the UI, then used against WIP (writes in its namespace, refused in the twin), revoked and rejected (allows for the services' key cache, up to ~30 s each way);
  - integrity: a document whose term is hard-deleted afterwards (mutable terminology) appears as an orphaned term reference in the Integrity check (instance-wide, ~25 s);
  - form validation: a missing mandatory field is caught before saving, a value the platform rejects (a pattern) is shown, and an edit that lost a race with another writer is refused as a conflict with a Reload offer; nothing is written in any case;
  - registry: add a synonym to a document's entry and confirm a lookup by that key resolves it, find it with the by-term search, remove it, merge a duplicate entry so its ID resolves to the preferred one;
  - files: upload (shown as an orphan), download returns the same bytes, a document's file field uploads and links a file, the file page lists the referencing document and warns before deleting it, deleting an orphan;
  - infrastructure: MongoDB query pad incl. the `$where` refusal, and the NATS identity;
  - same-named templates: with one template value in two namespaces, a new document, the table view and an import by value stay in the selected namespace;
  - relationships: an edge type from the Template Builder, an edge through the form's endpoint pickers, the Relationships panel on both endpoints;
  - reporting: Query Pad against a table reporting-sync filled (waited for with `eventually()`), CSV export from the Query Pad (and its error on a bad query) and the Table Browser, the Parity tab, a registered view tested, saved, read and deleted, and a forced Batch Sync of one template in a namespace;
  - identity maintenance: the page loads from the sidebar, a preview of the run's namespace (narrowed to one template) scans its documents, finds nothing to change and leaves Apply unavailable. Applying needs documents with a legacy-format hash, which the API cannot create; that flow is covered by the page's component test;
  - template versioning: a schema change mints version 2 with version 1 still active, existing documents stay on version 1, deactivate and reactivate a single version, identity fields locked in the editor;
  - access control: a user outside `ALLOWED_GROUPS` (the deployer's `viewer@wip.local`) gets 403 from RC's server and its `/wip` proxy, a write through the proxy does not land, and pages show the denial.
  - system restore apply (`system-restore-apply.spec.ts`, runs only when `E2E_ALLOW_AUTH_RESTORE` names the install under test, i.e. equals `E2E_DEPLOYMENT`): an upsert Apply writes back a grant whose namespace was re-created under a new id, orphaned; Activate on the API Keys page makes it effective; a mirror Apply, after the typed confirmation, removes a grant made after the backup. A mirror is stack-wide, so run it only on an install nobody else uses. Checked on `tc02` on 2026-12-07; tc02 has its own `e2e` user now, so the usual `E2E_*` overrides are all it takes.
- **Prerequisites:** the `e2e` user (`wip-deploy user add e2e --email e2e@wip.local --group wip-admins --name default`), and `ALLOWED_GROUPS` set on the install for the access spec. Secrets are read from `~/.wip-deploy/<deployment>/secrets/` (`dex-password-e2e`, `dex-password-viewer`, `api-key`); the access spec skips its viewer checks when the viewer password is absent. The `E2E_*` variables in `tests/e2e/support/env.ts` override the target.
- **Artifacts:** the HTML report, traces and screenshots of failures go to `test-results/e2e/` (gitignored). A failed API call's log in them includes the request headers, so the deploy API key: don't share the report or traces.
- **Load:** the integrity spec runs the instance-wide check (a full document scan, ~25 s on wip-local) and the reporting spec force-rebuilds one table; run the full suite when the install is otherwise idle.
