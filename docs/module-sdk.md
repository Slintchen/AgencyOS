# Module SDK (`@agencyos/module-sdk`)

**English** | [简体中文](module-sdk.zh-CN.md)

**Current SDK version**: `0.3.0` · **Public API contract**: `1.18.0` · **Docs map**: [Documentation index](README.md)

The AgencyOS Module SDK lets rules modules plug into the platform. The platform owns accounts, sessions, the generic table lifecycle, table chat, the roll log, table rulebooks, the shared clue board, host grants and realtime transport; a module owns its rules, character sheet semantics, check evaluation and custom routes.

For a complete runnable reference implementation, see [`examples/modules/dice-chat`](../examples/modules/dice-chat/README.md).

---

## 1. Quick start

### 1.1 Importing the SDK

Rules modules must import platform types and helpers **only** from `@agencyos/module-sdk` — never from server internal paths:

```ts
import { ApiError, defineModule, detectImage, obj, str } from "@agencyos/module-sdk";
import type { GenericTable, ModuleContext } from "@agencyos/module-sdk";
```

> Inside this repository, `@agencyos/module-sdk` ([`packages/module-sdk`](../packages/module-sdk/README.md)) forwards to the server's SDK: `tsx` resolves it to `apps/server/src/sdk/` via `tsconfig.json` `paths`, and built servers resolve it to `apps/server/dist/sdk/`.

### 1.2 Minimal runnable module

Keep TypeScript modules compatible with Node.js 22+ native type stripping (use `import type` for types; avoid `enum` or other emit-requiring syntax), or ship plain ESM JavaScript:

```ts
import { defineModule } from "@agencyos/module-sdk";

export default defineModule({
  id: "my-rules",
  name: "My Rules Module",
  version: "0.1.0",
  sdk: "0.3.0",
  routePrefixes: ["/my-rules"],
  capabilities: ["my-rules"],
  tables: {
    openHosting: true,
    peerHosting: true,
    generic: {
      kind: "session",
      async started(ctx, table) {
        await ctx.chat.system(table.id, "The session has begun!");
      },
    },
  },
  dice: { freeRolls: true },
  async register(ctx) {
    return { chat: ctx.chat };
  },
});
```

### 1.3 Installing and checking status

Set `AGENCY_MODULES` in the server `.env` (comma-separated entry paths relative to the platform root, or installed package names) and restart the server:

```ini
AGENCY_MODULES=./examples/modules/dice-chat/index.ts
```

Call `GET /api/v1/modules` to inspect loaded modules:

- `running`: initialized cleanly; capabilities are advertised in `GET /api/v1/protocol` and module routes are merged into `GET /api/v1/openapi.json`.
- `refused`: rejected at startup with a refusal code:
  - `MODULE_LOAD_FAILED`: entry could not be imported or did not default-export a manifest.
  - `MODULE_INVALID`: malformed manifest fields (`id`, `version`, `routePrefixes`, `sheets` declaration, etc.).
  - `MODULE_SDK_UNSUPPORTED`: the declared `sdk` version is incompatible with the running server.
  - `MODULE_CONFLICT`: `id`, route prefix or capability collides with the platform or another module.

> **Security boundary**: a rules module runs inside the server process with the platform's own privileges and no sandbox. **Install only modules you trust.**

---

## 2. Module manifest (`ModuleManifest`)

Declare manifests with `defineModule(manifest)` so the return type of `register` (`Instance`) is inferred automatically across all lifecycle hooks.

| Field | Required | Description |
| --- | --- | --- |
| `id` | Yes | Stable unique identifier (lowercase letters, digits, `-`). Scopes tables, grants, dice records, rate-limit buckets and storage collection prefixes. |
| `name` | Yes | Display name used in messages and default lobby cards. |
| `version` | Yes | Module semver version (e.g. `"0.5.0"`). |
| `sdk` | Yes | SDK version the module targets (currently `"0.3.0"`). See [Versioning & boundaries](#8-sdk-versioning-and-security-boundaries). |
| `routePrefixes` | Yes | Prefixes under `/api/v1` owned by the module; third-party modules should use only `["/{id}"]`. Must not claim reserved platform prefixes. |
| `capabilities` | Yes | Capability identifiers exposed by `GET /api/v1/protocol`; name them `{id}` or `{id}.…`. |
| `tables` | Yes | Table settings: `openHosting` (supports deployment-wide multi-GM mode), `peerHosting?` (GMs and players are peers for creating tables, with creator as table host), and `generic?` (opt into the platform generic table flow). |
| `dice` | Yes | `{ freeRolls: boolean }`: whether players may roll freely at started tables via `POST /api/v1/dice/rolls`. |
| `card` | No | Module hall card appearance (`material`, `coverUrl`, `iconUrl`, `accent`). See [Section 3](#3-module-hall-card-artwork-card). |
| `sheets` | No | Declarative character sheet specification (format `1`). See [Section 5](#5-declarative-character-sheets-sdk-030). |
| `client` | No | `{ web?: string }`: dedicated page path in the official Web client; omitted generic-flow modules automatically use the platform generic table UI. |
| `readyHeader` | No | Header name reported by `GET /api/v1/health` (defaults to `X-Agency-{id}-Ready`). |
| `contract` | No | `() => Promise<ModuleContract>`: contributes routes, request/response schemas, offline snapshot schemas and Socket.IO event schemas to runtime `GET /api/v1/openapi.json`. |
| `register` | Yes | `(ctx: ModuleContext) => Promise<Instance>`: attaches routes and registers services. If it fails, module routes answer `503` while the rest of the platform stays up. |
| `offline` | No | `(instance, user) => Promise<OfflineResource[]>`: backs `GET /api/v1/offline/snapshot?module={id}`. |
| `realtime` | No | `{ roomAccess?, spectators? }`: custom Socket.IO room authorization; `spectators: true` lets non-participating platform GMs observe table channels. |
| `signedIn` | No | `(instance, user) => Promise<void>`: runs after registration and sign-in (errors are logged and never block sign-in). |

---

## 3. Module hall card artwork (`card`)

Regardless of which [platform theme](themes.md) a player picks, each module card in the hall keeps the appearance declared by its module:

```ts
card: {
  material: "pixel",
  coverUrl: "https://example.org/my-module/cover.webp",
  iconUrl: "/module-cards/my-module/icon.png",
  accent: "#237A67",
}
```

| Field | Allowed values | Notes |
| --- | --- | --- |
| `material` | `"ceramic"` \| `"enamel"` \| `"paper"` \| `"pixel"` | Card framing style: `ceramic` (chamfered panels), `enamel` (agency document white sheet with ink outline and accent edge), `paper` (weathered parchment), `pixel` (generic troupe tabletop card). |
| `coverUrl` | `https://…` or `/module-cards/…` | Full-card texture image (`.avif`, `.gif`, `.jpg`, `.jpeg`, `.png`, `.svg`, `.webp`, max 2048 chars). |
| `iconUrl` | `https://…` or `/module-cards/…` | Icon rendered beside the card title. |
| `accent` | `#RRGGBB` | Primary action button accent (also tints page edge and heading on `enamel`). |

- In this repository, place static card assets in `apps/web/public/module-cards/` (served at `/module-cards/…`).
- Missing, invalid or unreachable artwork falls back gracefully to the default card and **never prevents a module from starting**.

---

## 4. Generic table flow (`tables.generic`)

Opting into `tables.generic` lets the platform manage table lifecycle and collaboration out of the box:

- **Included platform capabilities**: table CRUD, recruiting, join/leave, start/end (`/api/v1/tables`), table chat (`tables.chat-v1`), roll log (`dice.v1`), **per-table PDF/Markdown rulebooks with a 100 MB table quota** (`tables.rulebooks-v1`), **realtime collaborative clue board** (`tables.board-v1`), and kept read-only sheet snapshots after end (`sheets.snapshots-v1`).
- **Lifecycle hooks**:
  - `join(instance, table, user, sheet)`: runs before a player joins a recruiting table; throw `ApiError` to refuse (e.g. full seats). Optimistically retried if the table changes concurrently so seat caps cannot race.
  - `started(instance, table)`: runs sequentially and at most once after a host starts the table (recovered across restarts).
  - `ended(instance, table)`: runs sequentially and at most once after a host ends the table (always ordered after `started`).
- **Optional `kind`**: table noun for clients (e.g. `"session"`, `"adventure"`, lowercase letters/digits/dashes, max 32 chars, default `"table"`).

> **Important**: generic-flow modules must not call `ctx.tables.registerModule()`. Always list or look up tables via `ctx.tables.involving(user, { limit? })` and `ctx.tables.find(user, ids)` so data keyed by deleted table IDs never leaks into views.

---

## 5. Declarative character sheets (SDK `0.3.0`)

Starting in SDK `0.3.0`, rules modules own their character sheets while the platform serves a unified `/api/v1/sheets` and `/api/v1/tables/{id}/sheets` API that any client renders generically.

### 5.1 Sheet declaration (`SheetDeclaration`, `sheetFormat = 1`)

- **Field types (7 stored types + computed)**: `text` (optional `multiline`, `maxLength`), `number`, `integer` (`min`/`max`), `choice` (enumerated `options`), `boolean`, `resource` (`{ current, max }`), `list` (typed rows with platform-managed UUID `id`s), plus `computed: true` (derived server-side by `compute`, never directly editable).
- **Visibility & editability**:
  - `see`: `"table"` (owner and table readers, default), `"owner"` (owner and table secret readers), or `"hosts"` (table secret readers only).
  - `edit`: `"owner"` (default), `"host"`, `"both"`, or `"none"` (module-only via `ctx.sheets.update`).
- **Table seating & NPC seats**:
  - `seat`: `"required"`, `"optional"`, or `"none"` (at most one kind per module carries a player seat).
  - `hostSeat: true` (SDK `0.3.0`): lets a host seat their own sheets of that kind as **NPCs** at tables they host (`POST /api/v1/tables/{id}/sheets`); action hooks distinguish `"player"` vs `"npc"` via `call.seat`.
- **Actions (`actions`)**: expose buttons on the sheet that invoke the module's server-side `run` hook with `call.roll(...)` (recorded in the table roll log) and `call.say(...)` (announced in table chat). Ending a table waits for in-flight actions to finish.

### 5.2 Storage & custom `SheetProvider`

- **Default store**: declaring `sheets` automatically serves them from the module's reserved collections `{id}Sheets` and `{id}SheetSnapshots` (kept read-only copies when a table ends). Use `ctx.sheets.get(id)` and `ctx.sheets.update(id, values, { version? })` inside module code.
- **Custom provider**: call `ctx.sheets.use(provider)` during `register` (typically overriding selected methods of the default: `ctx.sheets.use({ ...ctx.sheets.provider, read })`). Custom providers must enforce viewer visibility, run host edits and actions inside `ctx.sheets.platform.withWork`, and carry the work's `SheetFence` token on writes. Use `createSheetStore` when a module needs a second sheet store of its own.
- **Migration from SDK 0.2.x**: see [Moving character sheets into their rules modules](sheet-migration.md).

---

## 6. Runtime context services (`ModuleContext`)

`register(ctx)` receives these services (from SDK `0.3.0`, no raw platform collections are exposed):

| Service | Capabilities |
| --- | --- |
| `ctx.app` | Scoped Fastify instance: routes must stay under `routePrefixes`, request hooks apply only to module requests, and `onReady` hooks run after plugin load. |
| `ctx.storage` | Module-owned MongoDB `collection(name)` and GridFS `bucket(name)`. Names must match `{id}CapitalizedName` (e.g. `my-rulesCards`). |
| `ctx.tables` | Table queries & access checks (`seats`, `access`, `accessMany`, `isHost`, `get`, `sync`, `refresh`); generic-flow `involving(user, { limit? })` and `find(user, ids)`; custom-table `registerModule(adapter)`. |
| `ctx.chat` | Generic table system messages: `ctx.chat.system(tableId, text, operationId?)` posts and pushes a table-wide system message; passing an idempotent UUID `operationId` deduplicates retries. |
| `ctx.dice` | `const dice = ctx.dice.registerModule(adapter?)` (omit `adapter` on generic flow). Supports rules checks, atomic rolls with bonus/penalty adjustments (`recordWithAdjustments`), and `actorStats(actorId)` (`{ totalRolls, lastRollAt }` only — modules record their own check outcomes for success/critical counts). |
| `ctx.sheets` | Sheet store & provider hooks: `get`, `update`, `provider`, `use`, `platform`. |
| `ctx.grants` | Host grant read service (without exposing raw platform collections). |
| `ctx.accounts` | Read-only account lookup: `find(ids)`, `get(id)`, `countPlayers()`, `players()` (never exposes emails or password hashes). |
| `ctx.realtime` | At-most-once Socket.IO push: `broadcast`, `toRoom`, `toTable(tableId, audience, event, payload)`. `audience` accepts `"table"`, `"secrets"` (excludes anyone who plays or ever played at the table, including platform GMs), or `{ users: string[] }`. Event names must be prefixed `{id}:` and declared in `contract().events`. |
| `ctx.mail` / `ctx.announcements` | Unread mail and announcement dashboard previews. |
| `ctx.options` | Readonly server build options passed to `buildApp(options)` (extensible via TypeScript declaration merging on `ModuleOptions`). |

---

## 7. OpenAPI contract & SDK helpers

### 7.1 Declaring the contract (`contract`)

Return `routes`, `schemas`, `requestSchemas`, `offline` and `events` from `contract()`. Use the built-in schema helpers:

```ts
import { arr, bool, date, en, int, nullable, num, obj, ref, str, uuid } from "@agencyos/module-sdk";
```

- Declared operations are merged into runtime `GET /api/v1/openapi.json` and checked whenever `AGENCY_VALIDATE_CONTRACT=1` is enabled.
- Every write route should declare its request body via `schema` (Zod) or `requestBody` (OpenAPI object).

### 7.2 Utility exports

| Export | Purpose |
| --- | --- |
| `ApiError(status, code, message)` | Structured error serialized as `{ error: { code, message } }`. |
| `detectImage(buffer)` | Detects `image/png`, `image/jpeg`, `image/webp` or `image/gif` strictly from binary magic bytes (ignoring filenames and declared MIME); returns `null` for anything else. |
| `isPlatformGm(user)` | Checks platform-wide GM role (use `ctx.tables` / `seat.of(user)` for table-level host rights). |
| `hashPassword` / `verifyPassword` | Salted `scrypt` password hashing matching platform account standards. |
| `publicDoc(doc)` | Maps MongoDB `_id` to public `id`. |
| `facesOf(roll)` | Extracts raw die faces from a recorded dice roll for rules evaluation. |
| `sdkVersion` | Current server SDK version constant (`"0.3.0"`). |

---

## 8. SDK versioning and security boundaries

- **Version compatibility**: before `1.0.0`, minor versions may introduce breaking changes. A server runs a module only when the major and minor versions match and the module's patch version is `<=` the server's (e.g. `0.3.0` refuses `0.2.x` modules with `MODULE_SDK_UNSUPPORTED`). See [sheet migration](sheet-migration.md) for upgrading from `0.2.x`.
- **Reserved platform prefixes**: `/auth`, `/health`, `/protocol`, `/openapi.json`, `/grants`, `/dice`, `/mail`, `/announcements`, `/notifications`, `/offline`, `/modules`, `/tables` and `/sheets` belong to the platform and cannot be claimed by modules.
- **Storage naming**: `ctx.storage` enforces `{id}CapitalizedName` for collections and GridFS buckets. Never target other collections via MongoDB aggregation stages (`$lookup`, `$out`, `$merge`).
- **Upload validation**: routes accepting uploaded images should combine Fastify route `bodyLimit`, byte-size caps and binary magic-byte + structural checks using `detectImage(buffer)` (see the 5 MB template background validator in `examples/modules/dice-chat/index.ts`).
