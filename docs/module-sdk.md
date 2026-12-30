# Module SDK (`@agencyos/module-sdk`)

**English** | [简体中文](module-sdk.zh-CN.md)

**Current SDK version**: `0.3.17` · **Public API contract**: `1.60.0` · [Documentation index](README.md)

The AgencyOS Module SDK lets rules modules plug into the platform. The platform owns accounts, sessions, the generic table lifecycle, table chat, the roll log, table rulebooks, the shared clue board, host grants and realtime transport; a module owns its rules, character sheet semantics, check evaluation and custom routes.

This is the **server-side rules SDK**. For styling only, use the [Theme SDK](themes.md). For a Web, desktop or CLI client, use the [public API tutorial](client-development.md).

For a complete runnable reference implementation, see [`examples/modules/dice-chat`](../examples/modules/dice-chat/README.md).
For two rules editions in one package, see the [sheet declaration example](#rule-sets).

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

Save this example as `examples/modules/my-rules.ts`.

Use TypeScript syntax that the target Node runtime can strip (`import type` for types; no `enum` or other emit-requiring syntax). If type stripping is not enabled on that runtime, compile the module to ESM JavaScript before installing it:

```ts
import { defineModule } from "@agencyos/module-sdk";
import type { ModuleChat } from "@agencyos/module-sdk";

export default defineModule<{ chat: ModuleChat }>({
  id: "my-rules",
  name: "My Rules Module",
  version: "0.1.0",
  sdk: "0.3.17",
  routePrefixes: ["/my-rules"],
  capabilities: ["my-rules"],
  tables: {
    openHosting: false,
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
AGENCY_MODULES=./examples/modules/my-rules.ts
```

Sign in as a GM to create a test table. Use authenticated `GET /api/v1/modules` to inspect each module’s `state` and `reason`. Entries can export the manifest as `default` or as `module`.

- `running`: the module initialized successfully.
- `failed`: startup failed; the module’s routes respond `503` and other modules can still serve.
- `refused`: rejected at startup with a refusal code:
  - `MODULE_LOAD_FAILED`: entry could not be imported or did not export a manifest through either supported export.
  - `MODULE_INVALID`: malformed manifest fields (`id`, `version`, `routePrefixes`, `sheets` declaration, etc.).
  - `MODULE_SDK_UNSUPPORTED`: the declared `sdk` version is incompatible with the running server.
  - `MODULE_CONFLICT`: `id`, route prefix or capability collides with the platform or another module.

Read `GET /api/v1/protocol` for advertised capabilities, but use the module’s state or its `/health` readiness header to confirm it started. For installed modules, use the target server’s `GET /api/v1/openapi.json`; the repository snapshot covers the bundled modules.

> **Security boundary**: a rules module runs inside the server process with the platform's own privileges and no sandbox. **Install only modules you trust.**

### 1.4 Where to put modules on a server

Platform GMs can use **Module hall → System settings → Install module** without editing `.env`. IDs cannot replace installed modules. Per-module hosting policy overrides `peerHosting` and `OPEN_HOSTING`. Modules managing their own tables must use `ctx.grants.startTable`, not infer rights from `role` alone.

**Declarative packages:** upload the [sample JSON](../apps/web/public/module.json) or a ZIP containing only `module.json`. Provide `format: 1`, `id`, `name`, `version`, `sdk`, `tables.generic` and `dice.freeRolls`. Optional: `card`, data-only `sheets`, `tables.peerHosting`, `tables.tactical` and `chat`, `board`, `rulebooks`, `tacticalMap`, `music` under `tables.features`. Omit `entry`. No code runs and the current instance activates immediately.

**Complete SDK packages** (`admin.sdk-packages-v1`): put the entry, additional files and assets in a ZIP with `module.json` at the root, not inside a wrapper folder. Example [Generic Troupe manifest](../examples/modules/dice-chat/module.json):

```json
{
  "format": 1,
  "id": "dice-chat",
  "name": "通用团",
  "version": "0.8.0",
  "sdk": "0.3.16",
  "entry": "index.ts"
}
```

- `entry` is a relative path using `/`. Supported extensions: `.mjs`, `.js`, `.cjs`, `.ts`, `.mts`. Export the default manifest or a named `module`. Its `id`, `name`, `version` and `sdk` must match. The normal SDK routes, events, table adapters and hooks apply.
- **Optional Web app** (`admin.sdk-web-v1`): set `"web": true` in the ZIP manifest and include `web/index.html` and relative assets (HTML, JS/MJS, CSS, JSON, TXT, MD, PNG, JPG/JPEG, WebP, GIF, SVG, ICO, WOFF2). Keep the server entry outside `web/`. When running, `GET /protocol` advertises `<id>.sdk-web-v1`. Proxy `/api/module-web/<id>/` and subpaths to the API. **These files are public. Scripts share the site's origin and can access its browser data.** Include no secrets or private content. Review all scripts before confirming. Scripts are not injected into the platform UI.
- A running SDK package without a Web app may add one once. Keep the same manifest except for `web` and identical server files and dependencies (root README.md and README.zh-CN.md may change). This is not a general upgrade or uninstall mechanism.
- **Upgrades** (`admin.sdk-upgrade-v1`): a running package requires a higher three-part numeric module version and explicit administrator confirmation. Keep the same ID, name and entry and retain any existing Web app. The SDK may stay the same or, since API 1.60.0, advance to a host-supported patch within the same major and minor version (e.g. `0.3.7` → `0.3.17`). No SDK downgrade or change of series is allowed. Back up data and verify table and sheet compatibility first. The platform backs up the old package for [failed or interrupted activations only](api-compatibility.md#1390); this does not roll back data.
- ZIP: 8 MiB compressed, 24 MiB expanded, up to 256 entries. UTF-8 manifest: 256 KiB. No hidden files, symlinks, `node_modules` or encrypted entries. The platform provides `@agencyos/module-sdk`. Bundle other dependencies; no package installation or lifecycle scripts run.
- **Code runs with the API service's rights, including access to files, databases and service secrets.** Upload checks structure only and never imports code. Verify provenance and SHA-256, then explicitly opt in and enter the current GM password. The digest is not a safety endorsement. Confirmation is single-use for five minutes on the same session and API instance. Cancellation and expiry never install the module.
- The confirmed archive is stored in MongoDB. The standalone API reloads and registers the module; online users may disconnect briefly. Schedule outside active sessions. Restart other API instances and embedded hosts without reload support separately. The service needs write access to private `var/sdk-modules/`. Failed packages may be removed from settings without deleting table data; this cannot undo side effects of code already executed.

**Manual installation is still supported.** The API imports the entries in `AGENCY_MODULES` at startup. Use a private directory readable by the service, not `apps/web/public/` or `apps/web/dist/`. Keep the entry and dependencies together. A compiled ESM entry such as `index.mjs` is recommended.

For the [packaged deployment](packaged-deployment.md) under `/opt/triangle-agency`, use a separate directory for each module, for example `/opt/triangle-agency/runtime/modules/my-rules/index.mjs`. The packaged updater replaces release-managed directories such as `examples/` and the root `node_modules/`, not `runtime/`. Keeping the module here also lets Node resolve `@agencyos/module-sdk` from the platform root. After upgrades, recheck the module’s SDK compatibility even though its files stay in place.

Append the new **entry file** to the existing list in the API service’s effective environment configuration. Relative entries starting with `./` are resolved from the platform root. For example, to keep Generic Troupe and add your rules module:

```dotenv
AGENCY_MODULES=./examples/modules/dice-chat/index.ts,./runtime/modules/my-rules/index.mjs
```

For systemd, update the `EnvironmentFile` that supplies the effective `AGENCY_MODULES` value; a later drop-in can override the main environment file. Restart the **API service**, then sign in and check `GET /api/v1/modules` for the server’s `sdk` and the module’s `state` (`running` on success). The module’s `sdk` must be compatible with that server, not just the SDK in your development checkout. A server-side module does not require a Web rebuild to use the supported generic table and sheet interfaces; a new dedicated Web view is a separate client change.

---

## 2. Module manifest (`ModuleManifest`)

Declare manifests with `defineModule(manifest)` to share the `Instance` returned by `register` across the lifecycle hooks. If a hook reads from that instance, specify the type as in the quick start so strict TypeScript can check it.

| Field | Required | Description |
| --- | --- | --- |
| `id` | Yes | Stable unique identifier (lowercase letters, digits, `-`). Scopes tables, grants, dice records, rate-limit buckets and storage collection prefixes. |
| `name` | Yes | Display name used in messages and default lobby cards. |
| `version` | Yes | Module semver version (e.g. `"0.5.0"`). |
| `sdk` | Yes | SDK version the module targets (currently `"0.3.17"`). See [Versioning & boundaries](#8-sdk-versioning-and-security-boundaries). |
| `studioRules` | No | [Edition-specific Studio fields](#studio-rules), paired with the module's `scenario-rules-v1` capability. |
| `routePrefixes` | Yes | Prefixes under `/api/v1` owned by the module; third-party modules should use only `["/{id}"]`. Must not claim reserved platform prefixes. |
| `capabilities` | Yes | Capability identifiers exposed by `GET /api/v1/protocol`; name them `{id}` or `{id}.…`. |
| `tables` | Yes | Table settings: `openHosting` (supports deployment-wide multi-GM mode), `peerHosting?` (GMs and players are peers for creating tables, with creator as table host), `generic?` (opt into the platform generic table flow), and `features?` (independent table components). |
| `dice` | Yes | `{ freeRolls: boolean }`: whether players may roll freely at started tables via `POST /api/v1/dice/rolls`. |
| `card` | No | Module hall card appearance (`material`, `coverUrl`, `iconUrl`, `accent`). See [Section 3](#3-module-hall-card-artwork-card). |
| `sheets` | No | Declarative character sheet specification (format `1`). See [Section 5](#5-declarative-character-sheets-sdk-030). |
| `client` | No | `{ web?: string }`: informational dedicated Web path. The official Web client uses its own registered adapters and falls back to supported generic tables or sheets; declaring a path does not install frontend code. |
| `readyHeader` | No | Header name reported by `GET /api/v1/health` (defaults to `X-Agency-{id}-Ready`). |
| `contract` | No | `() => Promise<ModuleContract>`: contributes routes, request/response schemas, offline snapshot schemas and Socket.IO event schemas to runtime `GET /api/v1/openapi.json`. |
| `register` | Yes | `(ctx: ModuleContext) => Promise<Instance>`: attaches routes and registers services. If it fails, module routes answer `503` while the rest of the platform stays up. |
| `offline` | No | `(instance, user) => Promise<OfflineResource[]>`: backs `GET /api/v1/offline/snapshot?module={id}`. |
| `realtime` | No | `{ roomAccess?, spectators? }`: custom Socket.IO room authorization; `spectators: true` lets non-participating platform GMs observe table channels. |
| `signedIn` | No | `(instance, user) => Promise<void>`: runs after registration and sign-in (errors are logged and never block sign-in). |

---

## 3. Module hall card artwork (`card`)

Regardless of which [platform theme](themes.md) a player picks, each module card in the hall and its resume-table card use the appearance declared by that module:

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
| `coverUrl` | `https://…` or `/module-cards/…` | Full-card texture. For local URLs the permitted extensions are `.avif`, `.gif`, `.jpg`, `.jpeg`, `.png`, `.svg`, `.webp`. URL length ≤ 2048 characters. |
| `iconUrl` | `https://…` or `/module-cards/…` | Icon rendered beside the card title. |
| `accent` | `#RRGGBB` | Primary action button accent (also tints page edge and heading on `enamel`). |

- In this repository, place static card assets in `apps/web/public/module-cards/` (served at `/module-cards/…`).
- Missing, invalid or unreachable artwork falls back gracefully to the default card and **never prevents a module from starting**.

`<module-id>.pixel-dungeon-v1` enables the dungeon theme; `<module-id>.nc-sa-v1` marks noncommercial share-alike use. `<module-id>.dnd-card-web-v1` links the standalone editor and Wiki at `/dnd-card/`. Only table fields are imported, never the original backup.

---

<a id="studio-adapter"></a>

### Scenario Studio for generic and module-managed tables (SDK `0.3.9`)

Declare `<module-id>.scenario-studio-v1` in `capabilities`. Existing generic modules keep the built-in adapter unchanged. **Module-managed tables keep their own lifecycle**: add `studio: StudioTableAdapter` to the existing `ctx.tables.registerModule` call. `GET /modules` exposes `studio.launch` only for running modules with both the declaration and the adapter. The platform owns storage for private drafts and immutable releases. The module stores each table's progress. See [client integration](client-development.md#scenario-studio) and the [working module-managed example](../apps/server/test/studio-adapters.test.ts).

1. Optional `check(manuscript)` receives an isolated `StudioManuscript` copy after platform size, reference and dependency checks. It includes host secrets, not user or database metadata. Return `undefined` to accept or a reason string to refuse (`409 STUDIO_RULE`). Do not log, retain or forward the manuscript. Checks must be pure and repeatable: explicit validation, saving, first publication and binding a new table all run them. Replaying a frozen revision returns the same release.
2. In your launch endpoint, handle retries first (include the release ID in the request fingerprint). For a new binding call `await ctx.studio.initial(req.user, releaseId)` for the current user's own release in this module. Refuse missing support instead of silently launching without a release. The result is `ScenarioProgress`: `{ releaseId, chapterId: firstChapterId, version: 0 }`. Still use `ctx.grants.startTable`, store progress atomically with the new table and call `ctx.tables.sync` with its projection. Use a server-generated UUID table ID and keep the cursor and manuscript out of public projections.
3. `studio.load(tableId)` returns `StudioTableState` from **one authoritative module read**: `id`, `module`, original `createdBy`, current `hostIds` / `participantIds`, `status`, actual play-start flag `started`, and `scenario`. Return `null` for missing, foreign or unbound tables. Cancelled recruitment does not count as play. A successor can access this table's release but not the author's draft or history.
4. `studio.advance({ tableId, hostId, releaseId, version, chapterId })` must match this module's table, current host, `active` status, pinned release and old cursor version in the same write that sets the chapter and increments the version. Return `true` only on success; return `false` for a conflict (`409 STUDIO_PROGRESS`). Never change another table, draft or release.

For a bundled example see the [CoC7 adapter](../apps/server/src/coc7/studio.ts) and its [launch recovery tests](../apps/server/test/coc7-studio-launch.test.ts). Retain the same server-assigned table ID across retries, including when an earlier attempt may still commit. Never reuse observer access to decide manuscript visibility.

Check `tables.scenario-resources-v1` for [chapter resources](scenario-resources.md). To install a map from a release, also check `tables.tactical-setup-v1` and the running module’s `tables.features.tacticalMap`. A release stores template IDs, not live card IDs. The host binds player slots to the table’s cards during recruitment.

<a id="studio-rules"></a>

### Edition-specific Studio fields (SDK `0.3.12`)

Add `<module-id>.scenario-rules-v1` alongside the Studio capability and declare `studioRules` on the manifest. Each entry has `version: 1`, optional `edition` (1–40 characters), and separate `blocks` and `people` field lists. For example:

```ts
studioRules: [{
  version: 1, edition: "v2",
  blocks: [{ key: "tier", label: "Tier", type: "enum", options: ["normal", "hard"] }],
  people: [{ key: "armor", label: "Armor", type: "number", min: 0, max: 20 }],
}]
```

Declare 1–32 distinct editions, up to 24 fields per list. Keys match `[A-Za-z][A-Za-z0-9_]{0,39}` and are unique within a list. Labels and enum choices take 1–80 characters. Use `text` with optional `maxLength` (1–2000), `number` with optional `min`/`max` within ±1 billion, `enum` with 1–32 distinct `options`, or `boolean`. `required` applies to individual adaptation entries, not every chapter or character. Declarations are public data; never put code or secrets in them. See [CoC7](../apps/server/src/coc7/module.ts).

`check` receives only the selected edition in `manuscript.adaptation` when supplied. `current` can return private `adaptation` for this chapter's blocks and linked characters only. Treat all values as inert notes. Do not interpret text as commands, modify actors, send chat or infer permission. See [client selection](client-development.md#studio-rules).

<a id="studio-executions"></a>

### Read completed map steps (SDK `0.3.13`)

Check `ctx.studio?.executions` before calling `await ctx.studio.executions(req.user, tableId)`. Only the current host of a started, active table can read the `StudioExecution[]` for its pinned release. This includes matching completed steps on suspended chapter maps, not map templates or live game state. Each entry identifies the map instance, execution, time, origin and effect, with player bindings and witnesses **at trigger time**.

Keep this evidence server-side. It grants no write permission. Recheck the host, active table and actual account/card pair before applying a ruling. Never infer witnesses from the current scene or fall back to everyone. [CoC7 suggestions](client-development.md#studio-suggestions) use structured `adaptation.mapEffects`, not commands embedded in prose.

<a id="studio-current"></a>

### Read the current chapter during play (SDK `0.3.10`)

Use `initial` when **opening** a table. During **active play**, a module targeting `sdk: "0.3.10"` can use `ModuleStudio.current(user: AuthUser, tableId: string): Promise<StudioCurrentChapter>`. In an authenticated handler, check the optional `ctx.studio` first; if absent, refuse the action. Call `await ctx.studio.current(req.user, tableId)` with the authenticated user, not a host ID from the request body. The platform binds the module, checks the running adapter, current host, `active` status and `started`, and resolves the original creator's pinned edition even after handover. There is no choice of author, release or chapter here.

`StudioCurrentChapter` extends `ScenarioProgress` (`releaseId`, `chapterId`, `version`) with public `text` and **all** linked `resources` in chapter order, including private ones. Each entry contains only `id`, `kind` (`人物`, `线索` or `地图`), `name` and `detail`. Map descriptions are not map templates. No host notes, branch destinations, manuscript blocks, drafts or other chapters are returned. Never forward the snapshot as a player view, event, export or offline record.

This read grants no write permission. When committing a module action, atomically recheck the table, current host, active status, pinned release, chapter, progress version and any affected seats. Keep operation receipts in module storage. For example, [CoC7](client-development.md#coc7-handbook) uses only `text` for narration, `人物` for NPC links and `线索` for handouts. It does not send the resource list to chat or grant board access.

<a id="studio-map-switch"></a>

### Switch chapter maps during play (SDK `0.3.11`)

`StudioTableAdapter.withMapSwitch(change, commit)` is optional. Existing adapters need no changes. For [chapter map switching](client-development.md#chapter-maps), atomically verify the table, current host, active play, pinned release, chapter and progress version before granting a brief exclusive switch. CoC7 also checks `tableVersion` and rejects combat. If any check fails, return `false` without calling `commit`.

Prevent handover, chapter changes and sealing during the switch. Pass the database server's expiry time to `await commit(until)` (`until: Date`), return `true` only on success and release the reservation in `finally`. An interrupted reservation must expire.

## 4. Generic table flow (`tables.generic`)

Opting into `tables.generic` lets the platform manage table lifecycle and collaboration out of the box:

- **Default platform capabilities**: table CRUD, recruiting, join/leave, start/end (`/api/v1/tables`), table chat (`tables.chat-v1`), roll log (`tables.chat-v1`), **per-table PDF/Markdown rulebooks with a 100 MB table quota** (`tables.rulebooks-v1`), **realtime collaborative clue board** (`tables.board-v1`), and kept read-only sheet snapshots after end (`sheets.snapshots-v1`).
- **Lifecycle hooks**:
  - `join(instance, table, user, sheet)`: runs before a player joins a recruiting table; throw `ApiError` to refuse (e.g. full seats). Optimistically retried if the table changes concurrently so seat caps cannot race.
  - `started(instance, table)`: runs sequentially and at most once after a host starts the table. A restart resumes an unclaimed hook, not a hook that was already claimed or failed.
  - `ended(instance, table)`: runs sequentially and at most once after a host ends the table (always ordered after `started`).
- **Optional `kind`**: table noun for clients (e.g. `"session"`, `"adventure"`, lowercase letters/digits/dashes, max 32 chars, default `"table"`).

> **Important**: generic-flow modules must not call `ctx.tables.registerModule()`. Always list or look up tables via `ctx.tables.involving(user, { limit? })` and `ctx.tables.find(user, ids)` so data keyed by deleted table IDs never leaks into views.

### Independent table components (`tables.features`, SDK 0.3.2)

`generic` chooses who manages the table lifecycle. `features` selects tools independently. This module runs its own tables and chat while using the board; a module may opt into rulebooks or the bounded NPC helper independently:

```ts
tables: {
  openHosting: true,
  features: {
    chat: false,
    rulebooks: true,
    board: true,
    autoCombat: true,
    tacticalMap: true,
    music: false,
  },
},
```

- Omitted `chat` (chat and table roll history), `rulebooks` and `board` each default on for generic tables and off for module-managed tables. `autoCombat` defaults off. SDK `0.3.0` modules need no edits. `generic: {}, features: { board: false }` disables only the board. With chat off, do not call `ctx.chat.system` or `say` in sheet actions. `dice.freeRolls` remains separate.
- For custom tables call `ctx.tables.registerModule` during registration. Return the current projection from `load(tableId)` and `await ctx.tables.sync(projection)` on creation, seat, host and status changes, including end. Use a stable UUID and preferably a monotonic `version`. Components do not grant access: seats control reads, writes and pushes. Ending removes rulebooks by default and stops drawing on the retained board. The module still provides table discovery and its room UI.
- **Modules must implement their own combat rules.** `autoCombat: true` provides only `ctx.autoCombat.drain(state, adapter)` and `ctx.autoCombat.line(cue, overrides)`. No combat rules or default targeting policy are supplied. CoC7 rules are for CoC7 only and are not an adapter for other modules.
- Implement [AutoCombatAdapter](../apps/server/src/sdk/auto-combat.ts): `running` gates the loop, `prepare` copies and refreshes the state, `decide` returns a module-defined action or `null` for human input, `apply` performs the action, and `save` version-checks and commits. Persist a `pause` if still running after 40 steps. Modules own permissions, turn order, sides, targets, checks, resources, resolution, end conditions and public operations. The driver never starts combat or updates characters on its own.
- The line helper supports `opening`, `halfHp`, `down`, `heal` and `attack`. It only returns text; the module decides when to trigger and publish it. Keep untriggered text out of player views. `GET /modules` exposes public `npcLinePresets`; `""` silences a cue.
- `tacticalMap` defaults off. When enabled, `tables.tactical` declares turns, downed behavior, annotation limits and volume. Full SDK modules can bind sheets and NPCs through `tables.tacticalCards`. See [Tactical maps](tactical-map.md).
- `tables.tactical.exhaust: true` (SDK 0.3.6) allows hosts and events to use `manage` with `exhaust: true` in shared or ordered rounds. This spends only the token’s remaining movement for the round. It is independent of the downed override and never writes to a sheet. Omit the flag or set it to `false` to disallow this action.
- `tables.tacticalEventAction` (SDK 0.3.5) receives a committed event step and a stable `idempotencyKey`. Deduplicate that key in the same durable write as the module's rule-state change. The handler owns adjudication and sheet writes, so event actions cannot bypass module rules. See [Tactical maps](tactical-map.md#table-events).
- `sceneChat` (SDK 0.3.4) gives each scene, and each faction while players are in at least two, its own chat channel once the host turns it on. Modules with the tactical map and the platform chat take part by default; declare `false` to opt out. The platform handles `scene` and `faction` for its chat, free rolls and sheet actions. If a route of your module rolls or posts system messages, accept the SDK export `channelBody` in its body, check it with `ctx.tactical.scenes.tag(tableId, user, body)`, then run the work in `ctx.tactical.scenes.speakIn(tableId, fields, task)`; its rolls and system messages go to that channel. Modules with their own chat must declare `true` and apply `tag`, `reader` and `audiences`, plus the SDK exports `readerFilter`, `seesChannel`, `channelQuery`, `channelFilter` and `channelView`, to writes, reads and push. See the [CoC7 module](../apps/server/src/coc7/api.ts) for a full example.
- `music` defaults off for both table types. Setting `tables.features.music: true` requires SDK `0.3.17` or later, including in a declarative package. It takes effect only on a server with [table music](client-development.md#table-music) enabled. The operator configures [the public library, anonymous NetEase access or both](music-library.md#english). Modules cannot claim `tables.music-v1`, `tables.music-library-v1` or `tables.music-netease-v1`, emit `table:music` or install a source through this flag. Unknown feature keys and non-booleans are invalid.
- For a custom lifecycle, expose `musicHostTerm` in the authoritative projection, starting at `0`. Increment it in the same write that changes hosts, even when a previous host returns. Without a term the service refuses account binding. The platform manages the queue, receipts and source checks; never copy private accounts into the table.

---

## 5. Declarative character sheets (SDK `0.3.0`)

Starting in SDK `0.3.0`, rules modules own their character sheets while the platform serves a unified `/api/v1/sheets` and `/api/v1/tables/{id}/sheets` API that any client renders generically.

### 5.1 Sheet declaration (`SheetDeclaration`, `sheetFormat = 1`)

- **Field types (7 stored types + computed)**: `text` (optional `multiline`, `maxLength`), `number`, `integer` (`min`/`max`), `choice` (enumerated `options`), `boolean`, `resource` (`{ current, max }`), `list` (typed rows with platform-managed UUID `id`s), plus `computed: true` (derived server-side by `compute`, never directly editable).
- **Visibility & editability**:
  - `see`: `"table"` (owner and table readers, default), `"owner"` (owner and table secret readers), or `"hosts"` (table secret readers only).
  - `edit`: `"owner"` (default), `"host"`, `"both"`, or `"none"` (module-only via `ctx.sheets.update`).
- **Table seating & NPC seats**:
  - `seat`: `"required"`, `"optional"`, or `"none"`. Without `ruleSet`, at most one kind per module can seat players.
  - `hostSeat: true` (SDK `0.3.0`): lets a host seat their own sheets of that kind as **NPCs** at tables they host (`POST /api/v1/tables/{id}/sheets`); action hooks distinguish `"player"` vs `"npc"` via `call.seat`.
- **Actions (`actions`)**: expose buttons on the sheet that invoke the module's server-side `run` hook with `call.roll(...)` (recorded in the table roll log) and `call.say(...)` (announced in table chat). Ending a table waits for in-flight actions to finish.

<a id="rule-sets"></a>

### One rules edition per table (SDK `0.3.7`)

In a `tables.generic` module, put the stable edition ID on `SheetKind.ruleSet`, not in an editable sheet field. For example, use this `sheets` declaration in one manifest:

```ts
import type { SheetDeclaration, SheetKind } from "@agencyos/module-sdk";

const sheets: SheetDeclaration = {
  format: 1,
  language: "en",
  kinds: ["2024", "2014"].map((ruleSet): SheetKind => ({
    id: `adventurer${ruleSet}`,
    label: `Adventurer · ${ruleSet}`,
    seat: "required",
    hostSeat: true,
    ruleSet,
    groups: [
      {
        id: "profile",
        label: "Profile",
        fields: [{ id: "notes", type: "text", label: "Notes" }],
      },
    ],
  })),
};
```

- IDs are strings matching `^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$`. Once any kind opts in, every player kind must use `seat: "required"` and a distinct `ruleSet`. An NPC-only kind (`seat: "none", hostSeat: true`) must use an existing player edition. Kinds that cannot be seated must omit `ruleSet`.
- The host selects the edition at creation. The table view and lifecycle hooks expose `GenericTable.ruleSet`. A `"2024"` table accepts `adventurer2024` for players and NPCs in this example, never `adventurer2014`. The server checks the stored sheet’s immutable `kind`, not its name or notes.
- Clients discover `tables.rule-sets-v1` and `GET /modules` → `sheets.kinds[].ruleSet`. See [creation, retries and seating](api-compatibility.md#1370). The edition is independent of any Studio release.

**Optional multiclassing:** generic modules using the SDK sheet store may advertise `<id>.multiclass-v1`. Declare `classId` (first class), `level` (total) and `multiclass` (additional rows with `classId` and positive integer `level`) on seated sheets. Classes must be distinct and the first class retains at least one level. The host sets the [table policy](api-compatibility.md#1400). Providers with independent storage cannot use the SDK concurrency check between admission and editing and should not advertise this capability.

**Upgrading a module:** use new kind IDs for new editions. The default store fixes the edition when a sheet is created. Never retag a published kind, even one previously without an edition. Removing a kind or changing its mapping leaves old sheets and snapshots in storage but stops the SDK from serving them under the new declaration, editing or recomputing them, or seating those sheets. Custom providers must preserve the kind and edition and verify the requested sheet ID, owner and module when seating.

### Guided sheet creation (SDK `0.3.7`)

`SheetKind.creation` is optional and independent of `ruleSet`. For example, add this property alongside `groups` in the example above to offer an editable starting note:

```ts
creation: {
  fields: ["notes"],
  presets: [{ label: "Scout", values: { notes: "Map the north pass." } }],
},
```

- `fields` lists 1–40 distinct field IDs from this kind in display order. Use only non-computed scalars (`text`, `choice`, `number`, `integer`, `boolean`) with `see: "table"` and `edit: "owner"` or `"both"`. Lists and resources are not supported.
- `presets` holds 0–32 entries, each with a `label` (plain text or localized labels) and a nonempty `values` object. Only keys in `creation.fields` are allowed. Values must match the field type, bounds and choices. The normalized `creation` object must not exceed 64 KiB. Anyone who can read the module template can read the presets; never include secrets.
- With `sheets.creation-v1`, `GET /modules` exposes `sheets.kinds[].creation`, with labels normalized to language maps. Web uses these hints to prefill the form. Submit the user’s final field values in `POST /sheets` → `values`, not the preset or its label. The server still enforces field permissions and validation.

### 5.2 Storage & custom `SheetProvider`

- **Default store**: declaring `sheets` automatically serves them from the module's reserved collections `{id}Sheets` and `{id}SheetSnapshots` (kept read-only copies when a table ends). Use `ctx.sheets.get(id)` and `ctx.sheets.update(id, values, { version? })` inside module code.
- **Custom provider**: call `ctx.sheets.use(provider)` during `register` (typically overriding selected methods of the default: `ctx.sheets.use({ ...ctx.sheets.provider, read })`). Custom providers must enforce viewer visibility, run host edits and actions inside `ctx.sheets.platform.withWork`, and carry the work's `SheetFence` token on writes. `ctx.sheets.get` and `update` still access the default store. See the [provider contracts](../apps/server/src/sdk/sheet-provider.ts) for seat and snapshot semantics. Use `createSheetStore` when a module needs a second sheet store of its own.
- **Migration from SDK 0.2.x**: see [Moving character sheets into their rules modules](sheet-migration.md).

---

## 6. Runtime context services (`ModuleContext`)

`register(ctx)` receives these services (from SDK `0.3.0`, no raw platform collections are exposed):

| Service | Capabilities |
| --- | --- |
| `ctx.app` | Scoped Fastify instance: routes must stay under `routePrefixes`, request hooks apply only to module requests, and `onReady` hooks run after plugin load. |
| `ctx.storage` | Module-owned MongoDB `collection(name)` and GridFS `bucket(name)`. Names must match `{id}CapitalizedName` (e.g. `my-rulesCards`). |
| `ctx.tables` | Table queries & access checks (`seats`, `access`, `accessMany`, `isHost`, `get`, `sync`, `refresh`); generic-flow `involving(user, { limit? })` and `find(user, ids)`; custom-table `registerModule(adapter)`. |
| `ctx.studio` | Optional: [resolve a release at launch](#studio-adapter), [read the current chapter](#studio-current) or [read completed map steps](#studio-executions). None grants hosting permission. |
| `ctx.tactical` | Available with `tables.features.tacticalMap`. Check table access first. [`board(tableId)`](tactical-map.md#sdk-board) (SDK `0.3.8`) includes hidden positions and must stay on the server. `await ctx.tactical?.visibleTokens?.(tableId, req.user.id)` (SDK `0.3.15`) returns `{ version, ids }` for card pawns in the authenticated viewer’s map projection, or `null` without a current seat or an enabled board in this module. Hosts see hidden pawns. Never accept the viewer ID from the client. If the method is missing, returns `null` or the versions differ, do not expose player targets from `board()`. |
| `ctx.chat` | System messages on chat-enabled tables: `ctx.chat.system(tableId, text, operationId?)` posts and pushes a table-wide system message; passing an idempotent UUID `operationId` deduplicates retries. |
| `ctx.dice` | `const dice = ctx.dice.registerModule(adapter?)` (omit `adapter` on generic flow). Supports rules checks, atomic rolls with bonus/penalty adjustments (`recordWithAdjustments`), and `actorStats(actorId)` (`{ totalRolls, lastRollAt }` only — modules record their own check outcomes for success/critical counts). |
| `ctx.sheets` | Sheet store & provider hooks: `get`, `update`, `provider`, `use`, `platform`. |
| `ctx.grants` | Host grant service methods, without direct collection access. |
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

- Declared operations are merged into runtime `GET /api/v1/openapi.json` and validated with `AGENCY_VALIDATE_CONTRACT=1` outside production.
- Every write route that accepts a body must declare it via `schema` (Zod), `requestSchemas`, or `requestBody` (OpenAPI object), as appropriate. Use `npm run api:check` for the bundled snapshots and the runtime OpenAPI document for installed-module routes.

### 7.2 Utility exports

| Export | Purpose |
| --- | --- |
| `ApiError(status, code, message)` | Structured error serialized as `{ error: { code, message } }`. |
| `detectImage(buffer)` | Detects `image/png`, `image/jpeg`, `image/webp` or `image/gif` strictly from binary magic bytes (ignoring filenames and declared MIME); returns `null` for anything else. |
| `isPlatformGm(user)` | Checks platform-wide GM role (use `ctx.tables` / `seat.of(user)` for table-level host rights). |
| `hashPassword` / `verifyPassword` | Salted `scrypt` password hashing matching platform account standards. |
| `publicDoc(doc)` | Maps MongoDB `_id` to `id`; does not filter other fields. Build or project a safe response first. |
| `facesOf(roll)` | Extracts raw die faces from a recorded dice roll for rules evaluation. |
| `sdkVersion` | Current server SDK version constant (`"0.3.17"`). |

---

## 8. SDK versioning and security boundaries

- **Version compatibility**: before `1.0.0`, minor versions may introduce breaking changes. A server runs a module only when the major and minor versions match and the module's patch version is `<=` the server's. A `0.3.17` server accepts `0.3.16` and earlier `0.3.x` modules unchanged. A `0.3.16` server refuses modules declaring `0.3.17` with `MODULE_SDK_UNSUPPORTED`. See [sheet migration](sheet-migration.md) for upgrading from `0.2.x`.
- **Reserved platform prefixes**: `/auth`, `/admin`, `/health`, `/protocol`, `/openapi.json`, `/grants`, `/dice`, `/mail`, `/announcements`, `/notifications`, `/offline`, `/me/music`, `/modules`, `/tables`, `/scenario-studio` and `/sheets` belong to the platform and cannot be claimed by modules.
- **Porting from 0.2.x**: replace `ctx.tables.collection` and `ctx.grants.collection` with SDK service calls. Use `ctx.sheets` for module-owned sheets and review the migration and rollback guide before upgrading live data.
- **Storage naming**: `ctx.storage` enforces `{id}CapitalizedName` for collections and GridFS buckets. Never target other collections via MongoDB aggregation stages (`$lookup`, `$out`, `$merge`).
- **Upload validation**: routes accepting uploaded images should combine Fastify route `bodyLimit`, byte-size caps and binary magic-byte + structural checks using `detectImage(buffer)` (see the 5 MB template background validator in `examples/modules/dice-chat/index.ts`).

## External dice bots

SDK `0.3.16` adds two optional hooks for modules declaring `<module-id>.dice-bridge-v1`:

- For module-owned chat (e.g. CoC7), call `ctx.diceBridge?.registerChat?.(adapter)` with a `ModuleBridgeChat` that reads and acknowledges commands, rechecks access and delivers replies idempotently to the original audience.
- For standalone Dice! sync (`tables.dice-bridge-sheets-v1`), call `ctx.diceBridge?.registerSheet?.(reader)`. A `BridgeSheetReader` receives `(tableId, userId)` and asynchronously returns `{ cardId, values, aliases }` or `null`. Verify the active seat and ownership. Keep `cardId` stable across edits but distinct for a replacement card. Supply only permitted numeric values and aliases, never the full sheet or secrets.

A module with platform chat can advertise `<module-id>.dice-bridge-v1` in `capabilities`. Call `await ctx.diceBridge?.active(tableId)` to check your own table. When enabled, post commands to the selected channel and skip local command handling. See the [connector guide](../examples/modules/dice-chat/DICE-BRIDGE-README.md).

New capability `tables.dice-bot-setup-v1`. Generic modules with chat and `<module-id>.dice-bridge-v1` accept an optional `diceBotId` in `POST /tables` for a personal or global bot. Omit it for built-in rolls. `PATCH /dice-bridge/bots/{botId}` takes `{name,description}`. Owners manage personal connections and platform GMs manage global ones. Existing table binding routes remain available.
