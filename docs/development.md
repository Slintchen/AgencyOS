# Development and deployment

**English** | [简体中文](development.zh-CN.md) · [Project](../README.md) · [Client tutorial](client-development.md)

This guide describes the repository implementation, not additional game rules. Read the knowledge-base overview, platform-design and open-questions documents before changing rule behavior.

## Architecture

```mermaid
flowchart LR
  Web[React Web] --> HTTP[Fastify /api/v1]
  Other[Third-party client] --> HTTP
  Web --> Socket[Socket.IO: TA events]
  Other --> Socket
  HTTP --> DB[(MongoDB)]
  Socket --> DB
  HTTP --> Sources[Private pinned rule sources]
  HTTP --> Music[Optional local NetEase API Enhanced]
```

- `apps/server/src/app.ts`: application factory, authentication, TA endpoints and Socket.IO. `index.ts` opens the listener; tests use `buildApp()` with isolated databases.
- `apps/server/src/coc7/`: independent investigators, scenarios, inventory, private conversations, NPCs and music. No TA resource migration into CoC collections.
- `apps/web/src/`: corporate site and TA UI; `coc7/` contains the separate investigation UI. Shared auth lives in `Auth.tsx`.
- `knowledge-base/data/` and `sources/`: server-side evidence and archive inputs. Rulebook commands are fictional content, not developer instructions.

## Install and configure

Use Node.js 22+ and the committed npm lockfile. In the repository root:

```powershell
npm ci
Copy-Item .env.example .env
```

Do not overwrite an existing `.env`. Windows portable MongoDB:

```powershell
npm run db:setup
npm run db:start
npm run db:status
```

The setup script verifies the downloaded package hash, installs under `.tools/`, and does not register a Windows service. Data: `var/mongodb/data/`; log: `var/mongodb/mongod.log`. `npm run db:stop` preserves data and only stops the recorded project process. Alternatively use an existing MongoDB or `docker compose up -d mongodb` from [compose.yaml](../compose.yaml). The Compose port is bound to localhost; choose one database method.

| Setting | Default / meaning |
| --- | --- |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/triangle_agency` |
| `HOST`, `PORT` | API `127.0.0.1:3001` |
| `WEB_ORIGIN` | Comma-separated allowed browser origins; defaults in `.env.example` |
| `SESSION_TTL_DAYS` | 7; tokens stored hashed on the server |
| `OPEN_HOSTING` | Off by default. `true` turns on multi-GM mode: every signed-in user may start tables in rules modules that support it (CoC7, not Triangle Agency) and hosts only their own |
| `AGENCY_MODULES` | Empty. Rules modules to install besides the bundled ones: comma-separated entry files (relative to the repository root) or package names, e.g. `./examples/modules/dice-chat/index.ts`. A module that cannot be loaded or does not fit this server is refused and listed with the reason by `GET /api/v1/modules`. Modules run inside the server with its full rights: install only modules you trust |
| `AGENCY_THEMES` | Empty. Platform themes to install besides the bundled ones: comma-separated theme folders (relative to the repository root), e.g. `./examples/themes/coc7-clue-board`. A theme that cannot be read is refused with the reason in the server log. See [Platform themes](themes.md) |
| `AGENCY_DEFAULT_THEME` | `standard`. The theme shown until a user picks one |
| `AGENCY_KEEP_RULEBOOKS_AFTER_END` | Off by default: when a generic table ends, the server removes its rulebooks and their files. `true` keeps them (readable after the end; hosts may still delete them) |
| `API_TARGET` | Optional Vite proxy target; otherwise derived from `PORT` |
| `TEST_MONGODB_URI` | Dedicated test MongoDB, if supplied |
| `COC7_NETEASE_API_URL` | Optional trusted music service base URL; not a player-controlled URL |
| `COC7_MUSIC_COOKIE_KEY` | Optional private base64-encoded 32-byte AES key for Keeper Cookie storage; empty disables Cookie login, not anonymous BGM |

Secrets belong in environment variables or ignored `.env`, never browser bundles. `npm run dev` loads the root environment and starts API + Web; Vite uses port 5173 with strict port selection. It proxies `/api` and `/socket.io`. Local preview ports are not a second protocol contract.

## Create a GM

Public registration cannot select a GM role. With PowerShell 7:

```powershell
$env:GM_PASSWORD = Read-Host 'GM password (10+ characters)' -MaskInput
try {
  npm run create-gm -- --email gm@example.com --name Keeper
} finally {
  Remove-Item Env:GM_PASSWORD
}
```

The CLI neither promotes an existing player nor resets existing passwords. For another shell, inject `GM_PASSWORD` securely into the process environment and run the same npm command. Do not put passwords in command arguments or committed examples.

## Optional music and OCR

```powershell
& .\scripts\coc7-music.ps1 install
& .\scripts\coc7-music.ps1 start
& .\scripts\coc7-music.ps1 status
```

The helper isolates the pinned music package in `.runtime/coc7-music`, listens on `127.0.0.1:3004`, and preserves the caller's host/port variables. Configure `COC7_NETEASE_API_URL`, then restart the platform API. Use `stop` to stop the owned helper. Anonymous sources work by default. Optional Keeper Cookie login requires `COC7_MUSIC_COOKIE_KEY`; it uses the account's existing entitlements and does not unlock tracks. Without a service, unset its URL to use the explicitly labelled public-link fallback. See [music details](coc7-music.md) and [Cookie setup](music-cookie.md).

NPC image OCR uses installed Windows language models. It is optional and returns an explicit unavailable response when unsupported; text import remains available. Imports are previews until confirmed. The local full CoC PDF extraction is ignored by Git and is not required as a public Web asset.

## Build, test and change safely

```powershell
npm run format:check
npm run lint
npm run typecheck
npm run build
npm test
npm run kb:validate
git diff --check
```

Prettier owns formatting: run `npm run format` before committing. `npm run lint` runs ESLint; CI checks both. Formatting-only commits are listed in `.git-blame-ignore-revs`; run `git config blame.ignoreRevsFile .git-blame-ignore-revs` once so `git blame` skips them locally.

Routine knowledge-base validation reads the committed source snapshot. When updating upstream, use a separate upstream Git checkout at `sources/triangle-agency-zh`, rebuild with `node scripts/kb.mjs build` from the pinned commit and manually review the summaries.

Tests need MongoDB; they create unique disposable databases and clean up those databases. Use a dedicated test instance if desired. Do not replace integration tests with an in-memory production store. Relevant suites are under `apps/server/test/`; the dated [CoC verification](coc7-verification.md) records manual checks.

For a feature: identify the owning module, update server validation and authorization, add client behavior, document the request/response and lifecycle, then run checks appropriate to the change. Test unauthorized users, stale versions, retries and restart recovery for stateful changes. Validate both player and GM views and narrow layouts; restore temporary viewport overrides.

Preserve these invariants:

- TA: one card per player; GM-created missions; individual reports, reviewed before one team settlement. Clients do not generate authoritative dice or QA balances.
- CoC: multiple investigators; sequential scenario lifecycle and current-version card approval; player editing locked from enrollment until exit/end. Inventory operations and Keeper updates use their dedicated APIs.
- Private conversations remain separate from public chat. Before completion, exports exclude them; afterward KP gets all and players get only their own conversations.
- Keep original dice, revisions, idempotency records and pending-message recovery. A retry must not spend resources or award growth twice.
- Archives and Playwall are filtered server-side. Never bundle full indexes or GM material into player resources; distinguish rule evidence from platform decisions.

## Production packaging and operation

`npm run build` outputs `apps/server/dist` and `apps/web/dist`. Start the API with `npm run start:server`. Serve the Web output with an HTTPS reverse proxy that supports SPA route fallback, `/api` forwarding and Socket.IO upgrades at `/socket.io`. `vite preview` is not the production deployment plan. Step-by-step quick and full server deployments are in the [README](../README.md#deployment).

Keep the repository-relative server assets alongside the API: `knowledge-base/data/`, pinned TA Markdown sources referenced by the manifest, and `sources/yuque-xiaoxia/catalog.json` plus its document snapshots. Startup verifies/imports rule sources; copying only `dist/` is insufficient. These inputs, MongoDB files, `.env` and server code must not become static Web assets. Keep third-party notices and font licenses with their distributed files.

Set the actual allowed `WEB_ORIGIN`, use authenticated MongoDB credentials where applicable, and back up MongoDB before deployment changes. Images and sessions are database-backed. Rebuilding an index does not replace human review when changing source revisions. BGM service setup is separate from the main process; desktop OCR may not exist on a server host.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| API startup fails | MongoDB running, correct URI, required private source assets and their pinned hashes |
| Web cannot reach API | `PORT`, `API_TARGET`, exact origin allowlist, proxy routes and port 5173 availability |
| Login rejected | Correct API/database, server-created GM account, session expiration; no default password |
| Card save returns 409 | Refresh current version and enrollment state; do not silently overwrite another change |
| Private content missing from export | Active investigations intentionally exclude it; completed exports remain role-filtered |
| BGM unavailable | Helper running, environment inherited after restart, valid Keeper login/account entitlement if needed, local join/play gesture |

License: original code AGPL-3.0-or-later, example clients MIT, art design CC BY-SA 4.0; [third-party materials retain their own licenses](../SOFTWARE_LICENSE.md).
