# Generic Troupe · Playable module and SDK example

[External dice bots](DICE-BRIDGE-README.md) · Choose standalone Dice! or OneBot v11 per table.

**English** | [简体中文](README.zh-CN.md)

Generic Troupe (`dice-chat`, implemented in `index.ts`) is a ready-to-use module for running generic tabletop sessions and a reference implementation for the SDK. Try it before building your own. Its tables run on the platform's generic table flow, preserving the generic `sheets.v1` sheet declaration while also serving 14 public operations under `/dice-chat` for a personal overview workbench, owned character sheets bookshelf, custom sheet templates, per-table default dice (`D1–D1000`), and slash dice commands. It is a starting point for third-party modules and the module installed during independent client verification.

Enable [tactical maps](../../../docs/tactical-map.md) per table. During recruitment the host chooses turns, visibility and downed behavior, publishes a map and deploys the party. Template authors bind numeric fields, dots and resources. Players design tokens and submit lights for review from their sheet. The host can also turn on 场景独立聊天 (scene chat) in the map settings; chat, slash commands and sheet quick rolls then go to the chosen channel: the whole table, a scene or a faction.

Generic Troupe opts into `tables.tactical.exhaust`. In shared and ordered turns, the host or an event can use `manage` with `exhaust: true` to spend only the token's remaining movement. Its player cannot move it, turn it or use a portal until the next full round. This does not change the character sheet or the token's downed state (`override`). Free turns have no movement budget; select shared or ordered turns before installing events that use this action.

What it shows:

- the manifest: id `dice-chat`, version `0.8.0`, the SDK version it was written against (`sdk: "0.3.16"`), route prefix `/dice-chat`, capabilities `dice-chat` and `dice-chat.custom-troupe-v1` / `dice-chat.dice-bridge-v1` / `dice-chat.scenario-studio-v1`, and `tables.peerHosting: true` (platform GMs and players are peers for launching tables, with each table's creator becoming its table-level GM);
- custom troupe routes and runtime OpenAPI (`dice-chat.custom-troupe-v1`). On a server running this module, `GET /api/v1/openapi.json` includes all 14 operations, all 7 JSON request body schemas, and their response models. The repository's [bundled OpenAPI snapshot](../../../contracts/openapi-v1.json) documents the platform and its built-in modules.
  - personal overview workbench & owned sheets bookshelf: `GET /api/v1/dice-chat/overview` (joined/hosted tables, held sheets, created templates, dice stats, and quick-resume tables) and `GET /api/v1/dice-chat/my-sheets` (bookshelf view of all owned character sheets with portrait cover, table title, and visibility-filtered values). Both read the tables `GET /tables` lists, through `ctx.tables.involving` and `ctx.tables.find`; whatever the module still keeps for a table that is gone is left out of both. In the dice stats, `totalRolls` and `lastRollAt` are the platform's count of the caller's rolls; `checks`, `critSuccess` and `critFail` come from the outcomes the module keeps for every check it judges (`dice-chatCheckOutcomes`, from 0.5.0 on, so earlier checks are not counted);
  - reusable template library: `GET/POST /api/v1/dice-chat/templates`, `PATCH/DELETE /api/v1/dice-chat/templates/{id}` (peer access for GMs and players managing their own templates; ships a built-in read-only example template `builtin-example-sheet`; at most 1 portrait widget per template; supports template `backgroundImage` + `backgroundMode` (`cover` / `stretch` / `tile`) with a 5 MB upload cap and backend magic-byte + structural validation against spoofed executables/scripts/polyglots, plus uniform `widgetBgColor` and `widgetOpacity`);
  - per-table custom sheet template: `GET/PUT /api/v1/dice-chat/tables/{tableId}/template` (each successful save advances `version`, templates saved before versioning read as `0`, and `see: "hosts"` widgets are filtered by the viewer's permissions; carries the same background and uniform widget appearance fields);
  - per-table default die settings: `GET/PUT /api/v1/dice-chat/tables/{tableId}/settings` (`defaultDie` `1–1000`, with monotonic `version`);
  - per-table custom sheets & quick rolls: `GET /api/v1/dice-chat/tables/{tableId}/custom-sheets`, `PUT /api/v1/dice-chat/tables/{tableId}/custom-sheets/{ownerId}`, `POST /api/v1/dice-chat/tables/{tableId}/custom-sheets/{ownerId}/roll`;
  - slash dice commands: `POST /api/v1/dice-chat/tables/{tableId}/command` (`/r`, `/ra`, `/rb`, `/rp`, `/sc`, `/st`, `/set`, `/help`; `/st` commits drafted dice atomically with `_pendingDice` + `settleCommitted` / `recover`, and post-commit system announcements retry via `retryCommitted`).
- `tables.generic`: the platform keeps the tables; the module only hooks in. `join` refuses a player when the table is full (`DICE_CHAT_FULL`); the platform writes the join only if the table is still as the hook saw it, so two players joining at once cannot overfill it. `started` and `ended` post system messages with `ctx.chat.system`;
- `dice.freeRolls`: players roll freely (`POST /api/v1/dice/rolls`) at a started table they play at, sharing the platform roll log and visibility rules with module-triggered checks;
- `tables.openHosting`: under the deployment's multi-GM mode every signed-in user may start a table;
- `realtime.spectators`: platform GMs who neither host nor play may follow a table's push channel;
- `sheets` (SDK 0.2.3+): one kind of sheet, `character`, which players may bring to a table (`seat: "optional"`) and hosts may seat as an NPC at a table they host (`hostSeat: true`, SDK 0.3.0). The module keeps its sheets through the SDK's default store (`dice-chatSheets`); it does not replace it. Its fields show each type and access rule: a one-line `concept`; `notes` only the owner and hosts read; `hostNote` only hosts read and write; two whole numbers with bounds; `total`, which the module's `compute` hook works out from them; a `luck` pool both the owner and a host may change; a list of `items`. Clients that do not opt into `dice-chat.custom-troupe-v1` keep using the platform's generic `sheets.v1` flow;
- sheet actions: `roll` asks which number to add and rolls `1d20` plus it with `call.roll`, then says the result with `call.say`; `use` runs on one row of `items` and takes one away through `ctx.sheets.update`, refusing with its own `DICE_CHAT_NONE_LEFT` when none is left. The table's end waits for an action that has started.

## Template appearance is module-specific

The read-only `builtin-example-sheet` is a starting point for the module’s own template editor. For saved and table templates, `backgroundImage` accepts an HTTP(S) image URL or an uploaded PNG, JPEG, WebP or GIF (at most 5 MB of decoded image data); use HTTPS for external images on an HTTPS site. `backgroundMode` defaults to `cover`. `widgetBgColor` takes `#RRGGBB` or `null` for the default; `widgetOpacity` is `0`–`100` and defaults to `100`.

These fields belong to `dice-chat` template routes. They are not fields of the platform Theme SDK or the generic `SheetDeclaration`.

## Install it

**Web installation:** zip `module.json` and `index.ts` together at the archive root. As platform GM, upload under **System settings → Install module**, verify provenance and digest, read the warning and confirm. Check status after the API reloads. Do not upload if already loaded from the environment.

**Manual installation:** Set `AGENCY_MODULES` in the API service’s environment and restart it. For local development this is usually `.env`; see [server module placement](../../../docs/module-sdk.md#14-where-to-put-modules-on-a-server) for packaged deployments:

```
AGENCY_MODULES=./examples/modules/dice-chat/index.ts
DICE_CHAT_SEATS=8
```

Paths are relative to the platform's root folder. `GET /api/v1/modules` then lists `dice-chat` as `running` and `GET /api/v1/openapi.json` exposes all 14 `/dice-chat` operations; if refused, `GET /api/v1/modules` lists it as `refused` with the reason (for example `MODULE_SDK_UNSUPPORTED` when the server's SDK cannot run the version in `sdk`). `DICE_CHAT_SEATS` (default 8) is the module's own setting.

**A module runs inside the server with the platform's own rights.** Nothing sandboxes it: install only modules you trust.

## Write your own

If Generic Troupe is close to what you need, use its MIT-licensed code as a starting point. To install a fork **alongside** the original, give it a distinct module ID and update the corresponding route, capability and collection names. The stock Web client uses the dedicated Troupe interface only for `dice-chat` with `dice-chat.custom-troupe-v1`; a fork with a different ID gets the supported generic interfaces, not a copy of the dedicated template editor or overview.

See the [Module SDK guide](../../../docs/module-sdk.md) for lifecycle, permissions and compatibility. Key conventions:

- Import the SDK by its package name, `@agencyos/module-sdk`, and nothing else of the platform. In this repository the name forwards to the server's SDK; it stays the import when the SDK is published as its own package.
- Keep the file runnable by Node.js type stripping (`import type` for types, no enums or other syntax that needs compiling), or ship JavaScript.
- Name capabilities after the module (`{id}` or `{id}.…`) and collections `{id}Something` (`ctx.storage`).
- Your rules decide what a roll means. Make rules checks on the server with the handle `ctx.dice.registerModule()` returns (no adapter for a module on the generic flow); they appear in the table's chat and roll log with the visibility you give them. The platform never reads a result: to count successes or criticals, keep each check's outcome in your own collection when you settle it, as this module does.
- Read the platform's data only through the context's services, never its collections. On the generic flow, list a user's tables with `ctx.tables.involving` and look tables up with `ctx.tables.find`: they return only tables that still exist, so data you keep under a table's id never outlives it in your views.
- Declare a sheet rather than writing pages: every client draws it. Put every value your rules derive in a `computed` field and compute it in `compute` from the stored values; put rules checks in actions, which roll through `call.roll` (the platform records them at the table) and explain the result with `call.say`. Build the dice expression in the module from the sheet's values; the platform only reads `XdN`, `khK`/`klK` and constants.

The code is under the [MIT License](../../LICENSE), like the other examples.
