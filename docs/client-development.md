# Third-party client tutorial

**English** | [简体中文](client-development.zh-CN.md) · [Development](development.md) · [Runnable example](../examples/client/README.md)

Build a Web, desktop or command-line client against the same public `/api/v1` and event protocol as the official clients. You do not need MongoDB credentials, rulebook files or an SDK package. The [bundled OpenAPI snapshot](../contracts/openapi-v1.json) covers the platform and bundled modules; query the target server’s `GET /api/v1/openapi.json` for installed-module routes. For server-side rules or visual themes, see the [Module SDK](module-sdk.md) or [Theme SDK](themes.md) instead.

## 1. Establish the connection

Use a configurable absolute API base, for example `http://127.0.0.1:3001/api/v1` locally, HTTPS in deployment. First request `GET /health`, then inspect `GET /openapi.json`. The latter describes complete fields, errors, file responses and events; consult [TA contracts](../apps/server/API.md), [CoC contracts](../apps/server/COC7_API.md) for additional workflow explanations.

Success is generally `{data: value}`. Errors are `{error:{code,message,details?}}`; validation details contain paths. A `201` response is successful too. A `204` has no body. Export endpoints return text/JSON files and media endpoints return bytes: do not unwrap them as ordinary JSON envelopes.

| Status | Client behavior |
| --- | --- |
| 400 | Show field errors; correct the request |
| 401 | End the local session and sign in again; no refresh-token endpoint exists |
| 403 / 404 | Respect authorization; some resources conceal existence with 404 |
| 409 | Refetch version/state and reconcile; do not overwrite or blindly regenerate an operation |
| 413 / 429 | Reduce upload size / back off; do not repeatedly resend |
| Network failure / 5xx | Operation outcome may be uncertain; preserve the original pending request |

## 2. Authenticate

```javascript
import { AgencyClient } from '../examples/client/client.mjs'; // adjust to your project
const client = new AgencyClient({ baseUrl: 'http://127.0.0.1:3001/api/v1' });
const session = await client.login({ email, password });
const me = await client.request('/auth/me');
// Render platform GM UI from me.role, and table-launch controls from me.canLaunch; never let the user select an elevated role.
```

`POST /auth/register` takes `{email,displayName,password}` and creates a player. `POST /auth/login` takes `{email,password}` and returns `{token,user,expiresAt}` inside `data`. Subsequent calls use `Authorization: Bearer <token>`. Tokens are opaque sessions, not JWTs to decode. Store them in memory or a platform-appropriate secure store; do not put them in URLs, logs or exported game records. `POST /auth/logout` revokes the session; clear local state as well. The included example keeps the token only in memory.

Browser clients need an allowed `WEB_ORIGIN` or same-origin proxy. Native clients still need authenticated requests. Do not expose MongoDB to clients or embed GM passwords in a shipped app.

## 3. Choose a module

| Concern | Triangle Agency | CoC7 |
| --- | --- | --- |
| Cards | `GET /ta/characters/me`; one per player | `GET /coc7/characters`; several per player |
| Recruitment | `/ta/missions` | `/coc7/scenarios` |
| Room ID | Mission/room ID returned by server | Scenario ID |
| Live updates | TA Socket.IO + REST recovery | Table push notices (`table:join`, `coc7:changed`) + REST refetch; REST polling without a socket |
| Rules | ARC, QA, 6d4, reports | Percentile checks, investigator skills and Keeper rulings |

Never translate resources between modules. Cache keys must include account, server and module. Clear private caches on logout/account changes.

**[Tactical maps](tactical-map.md)** (1.21.0). Require `tables.tactical-v1` and a running module with `tables.features.tacticalMap`. Read and write `/tables/{id}/tactical`. Refetch on `table:tactical`, reconnection or permission changes. Discard views on table or account changes. On `409 TACTICAL_VERSION`, refresh and let the user decide whether to retry. Pawns may wear the built-in character pack by recipe (1.26.0, `tables.pack-pawns-v1`); see [Pawn looks](tactical-map.md#pawn-looks).

**Scene channels** (1.25.0, `tables.scene-chat-v1`). When the module's `tables.features.sceneChat` is true, read the usable channels from `GET /tables/{id}/channels`, and again on `table:tactical`, reconnection and permission changes. Every step on the map sends that notice, so coalesce the requests. Always show the target channel before sending. Offer the channels in `factions` only while `factionChat` is true. When a player's scenes or factions change, drop cached chat and rolls and refetch. Never redirect content meant for a scene or a faction to the whole table.

**Platform settings** (1.20.0). Show `admin.settings-v1` administration only to `role: "gm"`. Use `GET /auth/me` → `canLaunch` for launch rights; being a table host never grants system access. With `auth.temporary-password-v1`, on `409 TEMPORARY_PASSWORD` ask for a different personal password and resubmit login with the temporary `password` and `newPassword`. Do not save temporary passwords. `TEMPORARY_EXPIRED` requires a fresh reset. See the [admin API](../apps/server/API.md#平台系统设置).

**SDK installation** (`admin.sdk-packages-v1`): `202` with `requiresTrust: true` is a preview only. Show an explicit same-privilege code warning, digest, entry and reload impact; never auto-confirm. After confirmation check `sdkModules` in `GET /admin/settings` and refresh `/protocol`, `/modules` and `/auth/me`. See [module packages](module-sdk.md#14-where-to-put-modules-on-a-server).

**Table components** (contract 1.19.0, `tables.features-v1`). Check a running module's `tables.features`: `chat` controls platform chat and roll history, `board` and `rulebooks` enable each tool. Fall back to the same flat `tables` fields on older servers. For module-managed rooms use the module's table ID (TA mission or CoC7 scenario ID) directly with `/tables/{id}/…` and `table:join`, without fetching generic details. `autoCombat` indicates an NPC driver; use module-specific commands. Older CoC7 servers use `coc7.combat-v1`.

TA and CoC7 use the board, not custom rulebooks. With `coc7.npc-combat-lines-v1`, use `npcLinePresets` from `GET /modules` to fill NPC records. Show players only triggered lines. See [CoC7 automation](coc7-play.md).

**Modules you do not know** (contract 1.10.0, capability `modules.v1`). After sign-in, `GET /modules` lists the server's rules modules: `state` (`running`, `failed`, `refused` with a `reason`), `capabilities`, `tables` (`generic`, `kind`, `chat`, `spectators`, `openHosting`), `dice.freeRolls` and `entry` (`api`, `web`). Show TA and CoC7 with their own pages. Show any other running module whose `tables.generic` is true with generic table pages, which need no knowledge of its rules (capabilities `tables.generic-v1`, `tables.chat-v1`):

- list tables with `GET /tables?module={id}` (and `status`), read one with `GET /tables/{id}`; offer "start a table" when `/auth/me` `canLaunch` contains the module (`POST /tables`, optional `password`);
- join with `POST /tables/{id}/join` (`{password}` for a `private` table), leave with `/leave` while `status` is `recruiting`; a module may refuse a join with its own error code: show its message;
- show host actions (`/start`, `/end`) only where `access.host` is true; observers (`access.viewer` without `host` or `member`) read but do not write;
- the chat is `GET /tables/{id}/messages` (texts, the module's system messages and rolls in one list, oldest first, paged with `before`) and `POST /tables/{id}/messages`; the roll log is `GET /tables/{id}/rolls`; free rolls go through `POST /dice/rolls` with the table's id once it is `active`, when `dice.freeRolls` is true. Render a roll from its `terms` (faces, kept) and `total`; the platform never says what a roll means, and a client must not either;
- join the table's channel (`table:join`) and merge `table:message` views by id (order by `createdAt`, then `id`); refetch a table, or the list, on `tables:changed`. Without a socket, poll.

**Character sheets** (contract 1.11.0, capability `sheets.v1`). A module may declare sheets; `GET /modules` serves the declaration as `sheets` (`SheetTemplate`). Draw every module's sheets with one renderer driven by that template, never by the module's id:

- refuse to draw a `format` other than 1 (ask for a client update). Show a field whose `type`, `see` or `edit` you do not know as unknown and read-only. Take each `label` and `hint` in the user's language when present, otherwise in `sheets.language`;
- lay out a kind's `groups` in order and their `fields` in order. A field missing from `Sheet.values` is one the reader may not see: leave it out. Offer editing only for ids in `Sheet.editable` (and the name when `access.owner`); `computed` fields are always read-only;
- one widget per type: `text` (one line unless `multiline`, `maxLength`), `number` and `integer` (`min`, `max`; whole numbers for `integer`), `choice` (`options`), `boolean`, `resource` (`{current, max}`: `min` ≤ current ≤ its max ≤ the field's `max`), `list` (rows with the `item` columns, at most `maxItems`; keep each row's `id`, send new rows without one). The server checks every value again; a `400 VALIDATION_ERROR` names `values.{field}` in `details`;
- create with `POST /sheets {module, kind, name, values?}` (start the form from each field's `default`; send only fields whose `edit` is `owner` or `both`, the others start at their default), list one's own with `GET /sheets?module={id}`, save with `PATCH /sheets/{id}` sending only the changed fields and the `version` you read (a list is sent whole). On `409 SHEET_VERSION` fetch again; on `403` the reader's rights changed: fetch again;
- joining a table of a module whose kind has a `seat`: offer the user's sheets of that kind (`sheetId`); with `required` the join needs one. `Table.players[].sheetId` names each player's sheet, and `GET /tables/{id}/sheets` reads all of them as the reader may;
- actions: for each of the kind's `actions` whose id `Sheet.tables[]` lists for the current table, a button (beside its `group`; with `list`, one per row, sending `item`: the row's `id`). Ask for `params` with the same widgets, starting from their defaults. `POST /sheets/{id}/actions/{action} {tableId, item?, params?}` answers `{rolls, messages}`, which also arrive in the table's chat. Never retry an action automatically (it would roll again); show a module's own error code by its message. The platform never says what an action's roll means, and a client must not either;
- on `sheet:changed {sheetId, module, version}` fetch the sheet again when the version is newer than the one shown. The owner gets it on every connection; others in a table's channel. Sheets are not in offline snapshots yet;
- **NPC seats** (contract 1.15.0, capability `sheets.npc-seats-v1`). A kind with `hostSeat: true` is one hosts seat at their own tables. For a host (`access.host`) of a table that has not ended, offer their own sheets of such a kind (`GET /sheets?module={id}`, `access.owner`, not already in `Table.npcs`) and seat one with `POST /tables/{id}/sheets {sheetId}`; offer every host "take off" with `DELETE /tables/{id}/sheets/{sheetId}`. Both answer the `Table`; both are idempotent (seating one that is there, or taking off one that is not, answers the table as it is). `Table.npcs` lists them in order with `owner` (who seated it). `GET /tables/{id}/sheets` lists players' sheets first, then NPCs; `Sheet.tables[].seat` says `player` or `npc`. Draw an NPC with the same renderer and the same rules: fields by `see` (players read `table` fields, hosts everything), editing by `editable`, actions by `tables[].actions`. Errors: `400 TABLE_NPC_INVALID` (not one's own, or not a `hostSeat` kind), `403 TABLE_HOST_REQUIRED`, `409 TABLE_STATUS` (ended), `409 TABLE_SHEET_SEATED` (a player brought that sheet to this table; joining with a sheet seated there as an NPC, such as a former host's, answers it too), `409 TABLE_NPC_LIMIT` (50 per table), `409 TABLE_BUSY` (an edit or action on it did not finish within about 10 s). Without the capability, or when no kind has `hostSeat`, show no seating controls; `npcs` and `seat` may be missing on older servers;
- **kept sheets** (contract 1.15.0, capability `sheets.snapshots-v1`). When a table ends its module keeps a copy of every sheet seated there (players' and NPCs), as it was at the end. `GET /tables/{id}/sheets` of an ended table gives those copies to the hosts it had at the end (platform GMs hosting it, a temporary host with a grant, a player who started it where players may host), with `snapshot: {tableId, takenAt}`, `editable` and `tables` empty, fields filtered by `see` as for a host. Show them read-only, marked as kept at the end; later changes to the live sheet never reach them, so never merge `sheet:changed` into them. Everyone else who may read the table gets `[]`, as does everyone for a table that ended before the server kept sheets. `503 SHEET_UNAVAILABLE` means the copies could not be kept yet (a database error at the end, and again at this read): say so and offer a retry, never "nothing was seated". A live sheet has `snapshot: null`.
- **rulebooks** (contract 1.17.0, capability `tables.rulebooks-v1`), optional. Tables of a module whose `tables.rulebooks` is true have rulebooks: `GET /tables/{id}/rulebooks` lists them (for everyone who may read the table), each with a `kind` (`pdf` or `markdown`), a `sha256` and a `contentUrl`. Keep the content on the device under the book's id and `sha256`: while the list shows the same hash read the local copy, download from the new `contentUrl` only when it changes, and drop copies the list no longer names. Do not download a book each time it is opened. `409 RULEBOOK_STALE` means your list is old: read it again. Read the list again on `table:rulebooks` and after (re)joining the channel. Show PDFs with your own reader; render Markdown as text formatting, never running HTML in it, and allow only http(s) links and images. Show upload (`POST …/rulebooks/pdf`, multipart), writing Markdown (`POST …/rulebooks/markdown`), renaming and editing (`PATCH` with the `version` you read) and replacing a file (`PUT …/file`) only when `access.host` is true and the table has not ended; deleting stays possible after the end. Limits: 10 books a table, 100 MB a table together (`409 RULEBOOK_STORAGE_FULL`; sum the list's `size` to check before uploading), PDFs 50 MB, Markdown 200 KB. Unless `tables.rulebooksKept` is true, the server removes a table's rulebooks when it ends: the list becomes empty, so drop your copies then.
- **clue board** (contract 1.18.0, capability `tables.board-v1`), optional. Tables of a module whose `tables.board` is true have a shared whiteboard. Read it whole with `GET /tables/{id}/board` and keep its `seq`; on `table:board` apply a change whose `seq` is one more than yours, ignore older ones, and when it jumps read `GET /tables/{id}/board?since={seq}` (also after every (re)join). A change with `reset: true` replaces the board. Open the view centred on (0, 0) and keep objects inside -1000..1000. Draw `stroke` points (`[dx, dy, pressure]` from `x, y`) with their pressure when `pressure` is true, otherwise with simulated pressure; draw a kind you do not know as nothing and a `link` only while both its cards are there. Hide the parts an object's `erase` paths pass over (lines of width `w`, round caps, relative to its `x, y`); an eraser sends `erase` with the part of its path over each object, and an undo puts things back with `patch` or `restore`. Send each finished stroke or shape with `POST …/board/ops` (client-made UUIDs; ordinary `put` can replace live objects, so refetch on an [insert-only board copy](#coc7-handbook) timeout) and show it at once, then take the server's version; read `rejected` for operations it left out. Offer drawing when `access.host` or `access.member` is true, the table has not ended and the board is not `locked` (hosts draw on a locked board); let people change and delete their own objects (`createdBy`), hosts all; offer lock and clear to hosts only. Spectators only look.
- **themes** (contract 1.16.0, capability `themes.v1`), optional. `GET /themes` lists the platform themes the deployer installed and `default`, the one to show until the user picks another. A client that draws themes keeps the user's pick per surface (home page, module hall) on the device, and for each surface shows the pick, else `default`, else `standard`, skipping a theme that lacks the surface. Draw the layouts and sections you know and treat others as absent; dress your own frame around the hall (navigation, title bar) with `hall.shell`, or without it with the hall's `surface` as background and its other colours, and put your other workspace screens on the hall's paper (`surface`, `ink`) against its wall (`background`); load files from the URLs given. `stylesheet` is for the official Web client: ignore it. Never apply a theme to module cards; they keep their module's look. See [Platform themes](themes.md).

<a id="scenario-studio"></a>

### Scenario Studio (1.32.0; release summaries in 1.36.0; module adapters in 1.51.0)

<a id="studio-rules"></a>

Local tags may specify just `name` or a `module` with an optional `name`. Key by code when present, otherwise by name, plus `edition`; names and codes are separate namespaces. Never infer or require a matching source code. After explicit selection set `adaptation.module` to the actual release target, omit the local tag and validate against the target edition and fields. Frozen releases remain bound to their actual module.

**Rule adaptations (1.55.0).** In addition to a valid target, require platform `tables.scenario-rules-v1`, the running module's `<module-id>.scenario-rules-v1` and an exact `studio.rules` declaration. Let the author choose a tagged edition or explicitly omit adaptations. An omitted edition is its own choice, not a wildcard. No matching declaration means keeping the local data and offering only a plain release. Never infer consent from login, primary rule or a previous destination.

Use the same optional top-level `adaptation` on check and create, e.g. `{module:"coc7",edition:"7e",version:1,blocks:[{chapterId,blockId,difficulty:"Hard",fields:[{key:"allowPush",value:false}]}],people:[]}`. Remap chapter IDs together with choices. Each `chapterId`/`blockId` and each character `resourceId` must exist and occur once in its list. Include only the selected edition, never project tags or inline `adaptations`. Validation is not a grant to perform any action.

Draft summaries may report `hasAdaptation: true`. On full replacement send the adaptation again, or explicitly send `adaptation: null` in **PUT only** after confirming removal. Resolve `409 STUDIO_ADAPTATION` by checking the draft, declaration and references, not by automatically dropping data. Private draft and release views may contain `adaptation`; never derive player output from it.

Paths below are relative to `/api/v1`. Require `tables.scenario-studio-v1` in `/protocol` and a running module advertising its own `<module-id>.scenario-studio-v1` in `/modules`. With `tables.scenario-adapters-v1`, also require matching `studio.launch`: `generic` for `tables.generic: true`, `module` for `false`. Hide missing or inconsistent targets. Only older servers without that platform capability can fall back to the generic-table test. Never infer support from project tags or other modules' capabilities.

**Optional server check.** With `tables.scenario-adapters-v1` and explicit author consent to send the whole manuscript, `POST /scenario-studio/check` with the same body as draft creation below (8 MiB maximum, no draft ID, revision or local project metadata). Success is `200 {"data":{"module":"dice-chat","valid":true}}`. Nothing is saved; no revision or hosting permission is reserved. `409 STUDIO_MODULE` means the target is unavailable; `409 STUDIO_RULE` means the module rejected the manuscript. This is not replacement consent. Publishing directly requires no separate upload for validation.

1. `POST /scenario-studio` with `{module,title,chapters}` and optional private `outline` and `appendix`. Supply at least one chapter, without a fixed count limit (8 MiB create/update requests). Use unique UUID chapter IDs, `title` and ordered `blocks` with chapter-local unique `id`, `kind` and `text`. A choice requires a `target` chapter UUID. Alternatively use legacy `text` and `hostNotes` instead of `blocks`. Structured responses include derived text and notes; send only the blocks when writing these chapters back. `GET /scenario-studio` lists the author's latest 200 draft summaries. Web local saves and shelf uploads do not automatically invoke this API. Table resource binding is separate.
2. `GET /scenario-studio/{id}` returns `draft` and a list of `{id,revision}` releases. After confirmation, `PUT` the same path with the **whole** editable manuscript and current `revision` (initially 1), without `module`. Preserve chapter IDs and [resource links](scenario-resources.md). On `409 STUDIO_REVISION`, refetch, reconcile and confirm again.
3. `POST /scenario-studio/{id}/releases` with the saved `{revision}` freezes a private edition. Repeating a published revision returns the same release. Publishing does not open or update a table.
4. **Generic tables:** pass the selected **release** ID as `scenarioReleaseId` to `POST /tables`. A retry must preserve the whole request; changing releases under the same `operationId` returns `409 TABLE_OPERATION_CONFLICT`. Use a fresh UUID for each new table. **Module-managed tables:** use the module's own launch endpoint instead of `POST /tables`. In either case, only your own same-module releases qualify. Hosting and resource requirements still apply.
5. Check `hasScenario` for generic tables or the module's own binding indicator. `GET /tables/{id}/scenario` returns `{version,chapter}`. Only current hosts receive `release`; it omits map effects and is absent for sealed CoC7 investigations. A successor cannot browse the author's private history. Players get public text (descriptions, dialogue, choice labels) and any public resource descriptions for this chapter only after play starts, never if the table ended without starting. Unbound tables return 404.
6. Each table starts on its release's first chapter at `version: 0`. Hosts may `PATCH` the same path with `{version,chapterId}` during active play only. This does not change sheets or map rounds. Ended tables are read-only. Poll REST; refetch on 409, reconnect or access changes. Clear cached host views on handover, sign-out, table switch or denial.

**Module-managed CoC7 (1.52.0).** With `studio.launch: "module"`, use `POST /coc7/scenarios`. Supply both `scenarioReleaseId` and `operationId` to bind an edition or omit both for free play. Use the viewer's `hasScenario` flag, not the GM role or visibility of recruitment notes. See [starting an investigation](coc7-play.md#studio).

**Selecting a release.** With `tables.scenario-releases-v1`, use `GET /scenario-studio/releases?module=dice-chat&limit=20`. The module is required; `draftId` (UUID) narrows the list to one draft. `limit` accepts 1–50, default 20. On older Studio servers keep manual release ID entry.

- `data.items` lists only the caller's releases: `id`, `draftId`, `module`, `revision`, `title`, `firstChapterTitle` and optional ISO timestamp `publishedAt`. Titles are frozen at publication. No manuscript, notes or library are returned. Newest first, undated releases last; ties sort by descending `revision`, then descending `id`.
- Pass `data.nextBefore` unchanged as `before` with the same account, module and draft filter. Stop when absent. An unknown or out-of-scope cursor returns `404 STUDIO_NOT_FOUND`. Discard stale pages and selections when changing accounts or filters. Never silently open an unbound table. See [two releases, three tables](scenario-resources.md#replay).

<a id="coc7-handbook"></a>

### CoC7 Keeper handbook (1.53.0)

In addition to the CoC7 Studio checks above, require `hasScenario: true` for this viewer and `coc7.studio-handbook-v1` on the running module. Without the new capability, keep the old chapter reader. See [room controls and visibility](coc7-play.md#handbook).

**Read progress first.** The keeper previews chapters and branches locally from the `release` in `GET /tables/{id}/scenario`. Only after confirming a chapter change, `PATCH {version,chapterId}` to the same path, without an operation ID. Of two clients changing from the same version, only one can succeed. On `409 STUDIO_PROGRESS` or an uncertain response, refetch rather than resending. Narration and resource actions target the live chapter, not a preview.

**Read deliveries separately.** The following four paths use `/api/v1/coc7/scenarios/{id}/studio`, where `{id}` is the investigation UUID. `GET /resources` returns `data.clues` (`[]` if none are visible), each with `id`, `name`, `detail`, `audience` and ISO `createdAt`. Only the current keeper also sees `resourceId` on all deliveries, `recipientIds` on private ones and `data.npcs: [{resourceId,npcId}]`. Play must have started and a player's current user and character IDs must both match the original seat, even for table deliveries. Keep this raw view out of room, spectator, export and offline data. Use only the server's [filtered recap](#studio-suggestions) after sealing. Respect `Cache-Control: private, no-store`; treat events as refresh hints and clear on table, identity or access changes.

**Submit an action.** Only the current keeper can initiate one during active play. Show the final content, audience and consequences of sharing. After confirmation send exactly `{version,operationId,confirm:true}` plus the fields below. Use the nonnegative progress `version`, not the investigation version; these actions advance neither. Use the current chapter's exact `resourceId` (1–256 characters, no outer whitespace, not necessarily a UUID). Extra fields are rejected. Responses are `200 {data:…}` with UUID result IDs.

| Operation | Additional fields | Successful `data` |
| --- | --- | --- |
| `POST /narrate` | None. The server uses `chapter.text` verbatim. Do not send text, a chapter or a channel. | `{messageId}`: one table-wide narration visible to observers and exportable with chat. |
| `POST /clues` | Chapter clue `resourceId`; either `audience:"table"` without `recipientIds`, or `audience:"private"` with `recipientIds` containing 1–30 distinct seated user UUIDs, not card IDs. | `{clueId}`: one independent snapshot per delivery, not a chat, whisper or board post. |
| `POST /npcs` | Chapter character `resourceId`; either `mode:"link"` with this table's `npcId`, or `mode:"create"` with `name` and optional `description` (1–80 and 0–6,000 characters after trimming). | `{npcId}`: the same character reuses its NPC across chapters; creating again never resets it. Use `GET /coc7/scenarios/{id}/npcs` and `PATCH /coc7/scenarios/{id}/npcs/{npcId}` thereafter. |

**Retries and errors.** The three `POST` operations share one `operationId` namespace per table. Generate a fresh UUID for each new intent. A lost response or `409 COC_BUSY` may mean the action committed. The same keeper should retry the original path, ID, version and parameters. Even concurrent retries have one effect. The original caller, if still keeper, can recover a completed result ID after a chapter change or sealing. Reusing a committed ID for another action, actor or payload returns `409 COC_OPERATION_CONFLICT`; former keepers cannot replay.

- `400 VALIDATION_ERROR`: invalid format, extra fields, empty, duplicate or oversized private list. `400 COC_STUDIO_RECIPIENTS`: ineligible seat; nobody receives the batch. Sign in again on `401`; clear unauthorized views on `403 STUDIO_ACCESS`.
- `404 STUDIO_NOT_FOUND`: missing table, binding or pinned edition, or no resource of that kind in the current chapter. `404 COC_NPC`: missing NPC or another table's NPC. `409 COC_STUDIO_NPC_BOUND`: already linked to another NPC; refetch, do not overwrite.
- `409 COC_ROOM_CLOSED`, `STUDIO_PROGRESS`, `STUDIO_CHAPTER`, `STUDIO_MODULE`: check play status, keeper access, chapter and module support before seeking fresh confirmation. `409 COC_STUDIO_NARRATION`: blank text or more than 6,000 characters. `413 COC_STUDIO_SIZE`: the table's receipts, bindings, clue snapshots and pending delivery would exceed 2 MiB of BSON combined. The action is refused without truncation or eviction. Honor `Retry-After` on `429`.

**A board copy is not part of delivery.** Also require `tables.features.board`, `tables.board-v1` and `tables.board-put-once-v1`. Only for an `audience:"table"` snapshot still referenced by the live chapter, show the current keeper the full name, text and spectator warning. Obtain separate confirmation. Read `GET /tables/{id}/board` and recheck keeper, active status and chapter version; stop if the ID is present or deleted. Never construct a board request for a private delivery. The shared board enforces ordinary board permissions, not Studio audiences.

Send `{ops:[{op:"put",onlyIfAbsent:true,object:card}]}` to `POST /tables/{id}/board/ops`. For the ordinary `card` object use the delivery's `clue.id` as `id`, `name` as the single-line `title` (up to 80 characters), and `detail` as `body` (up to 1,000). Do not include source, audience or operation ID. Do not pin empty cards, unsupported control characters or oversized text; never truncate. `onlyIfAbsent` is a sibling of `object` on `put` only. Omitting it keeps ordinary replacement semantics.

Even on 200 inspect `index`, `id`, `code` and `message` in `data.rejected`. A live ID yields `BOARD_OBJECT_EXISTS`; a deleted ID or one cleared after a successful insert-only put yields `BOARD_OBJECT_NOT_FOUND`. Clearing retains only the IDs of successful insert-only puts for replay protection, not their contents, and does not block regular puts from creating new objects. Other valid operations in a batch can still succeed. If all are rejected, `seq` stays unchanged. On a board timeout only refetch; never automatically resend, `restore` or reissue the clue.

<a id="chapter-maps"></a>

### CoC7 chapter maps (1.54.0)

In the handbook, require `coc7.chapter-maps-v1` on the module and `tables.chapter-maps-v1` on the server. Only the current keeper can switch during active play outside combat. Changing chapters never switches maps.

1. `GET /tables/{id}/chapter-maps` returns `data` with three numeric counters: `progress` (handbook `version`), `version` (map), `revision` (events). `active` is the current map name and `running` the number of running cutscenes. `cards` lists available player cards as `{id,name}`.
2. Each `choices` entry has `{resourceId,name,mode,paused,slots}`. A `null` resource ID means the original manual map; other IDs refer only to templates in the live chapter. Show the paused count and distinguish `active` from `new` and `restore`. For each `{id,name}` in `slots`, bind a player card on first use or repair a missing binding on restore.
3. Preview the switch. After confirmation, `POST /tables/{id}/chapter-maps` with `{progress,version,revision,resourceId,bindings:[{slotId,cardId}],confirm:true}` using the counters just read. Send `bindings:[]` for no slots. Success returns the same view as `GET`. On `409` or an unknown outcome, refetch and check the active map before asking again. [Cutscenes and scene messages](coc7-play.md#investigation-map-and-channels) stay with their map.

After `table:tactical` or reconnect, read `GET /tables/{id}/channels` again. Compare the optional `X-Channel-Scope` response header with the previous value for this table. If it appears, changes or disappears, discard cached scene and faction messages, tabs and unread counts before reloading history, even if the channel names are identical.

<a id="studio-suggestions"></a>

### CoC7 suggestions and recaps (1.56.0)

**Publish.** For `coc7` with `coc7.studio-suggestions-v1`, the [selected adaptation](#studio-rules) may include `mapEffects` (1–256 entries, at most 32 per map). Each has a map-local `id`, `resourceId`, `eventId`, `stepId`, optional `slotId` and `kind`: `sanity` adds `source`, `success`, `failure` as text; `item` adds `name`, `quantity`; `status` adds `condition`, `major`. Reference an included setup linked to a chapter, not a live card. Never use the manuscript or current scene to infer who witnessed a step.

**Read.** On a bound investigation, `GET /coc7/scenarios/{id}/studio/suggestions` returns `data: {suggestions, invitations}`. The keeper gets a row per target or a reminder without a target. Players see only their own sanity invitations, not the keeper's list. No binding: 404; observation alone: 403. After sealing, authorized readers get two empty arrays.

**Decide.** During play the keeper can `POST` to the same path with `{suggestionId,operationId,confirm:true,action}`. Use the row's `id` unchanged and a fresh UUID per decision. `ignore` and `invite` need nothing else. For a card change send the current **card** `version` and the following fields:

| `action` | Additional fields |
| --- | --- |
| `item` | `reason`, `name`, integer `quantity` (1–99,999). A full backpack (`409 COC_BACKPACK_OCCUPIED`) leaves it pending. |
| `status` | `reason`, `condition` (`normal`, `unconscious`, `dying`, `dead`), boolean `major`. |
| `sanity` | Invite first, then link an eligible unsettled roll via `rollMessageId` and `rollChannel` (`table` or `whisper`). Send `actualLoss` (0–999); `reason` and `sourceKey` are optional. |

Use the returned `state` (`ignored`, `invited`, `applied`), not a local prediction. An invitation spends no SAN. On a lost response retry the same UUID and unchanged body during play; never reroll or apply a separate card change. Refetch on `409 COC_STALE`. Reusing an ID for a different ruling returns `409 COC_OPERATION_CONFLICT`. Unlike handbook actions, even retries after sealing return `409 COC_ROOM_CLOSED` for the keeper. [Keeper and player workflow](coc7-play.md#studio-suggestions).

**Recap.** Only the final keeper and seated players can access completed investigations, bound or not. With `coc7.studio-recap-v1`, a started, bound investigation's sealed `GET /coc7/scenarios/{id}/room` can include `studioRecap: {clues, outcomes}`. Clues carry `name`, `detail`, `audience`, `createdAt`; applied outcomes carry only `kind`, `characterName`, `createdAt`. Players must match the original account and card. Omit the panel when absent. TXT `/export` and ZIP `/archive` use the same recap filter. Never attach the live handbook or pending suggestions.

## 4. Implement the lifecycles

```mermaid
sequenceDiagram
  participant KP as GM / Keeper
  participant API as API server
  participant P as Player client
  KP->>API: Create mission / scenario
  P->>API: Join using permitted character
  KP->>API: CoC: approve current card versions
  KP->>API: Start
  P->>API: Fetch room, messages and permitted actions
  P->>API: Send actions; server computes results
  KP->>API: Complete
  Note over API,P: TA: individual reports, review, team settlement
  Note over API,P: CoC: read-only history; scoped private export
```

TA: fetch `/ta/catalog` and `/ta/characters/me`, save permitted fields with the current version, list/join missions under `/ta/missions`, then enter the returned room. Use `/ta/rooms/:id/rolls` for authoritative dice. An anomaly-ability roll selects a character-owned `abilityId` and a non-empty purpose `label`; the server binds the quality. QA adjustments use `/ta/rooms/:id/rolls/:rollId/adjust`; do not edit the original dice locally. After `/ta/missions/:id/complete`, each player submits `/ta/missions/:id/reports/me` with PUT. The mission host reviews each report, then uses `/ta/missions/:id/finalize` once all required approvals exist (a temporary GM's submission returns `202` and waits for a platform GM to confirm via `/ta/missions/:id/settlement/approve` or send back via `/ta/missions/:id/settlement/reject`). Read the detailed schemas before building those forms.

CoC: fetch `/coc7/catalog`, create `/coc7/generation-batches`, choose one of five sets, and POST `/coc7/characters` with `{batchId,choice,method,profile,stats?}`. `profile` requires at least `name,age,occupationId`; fixed occupation skills are filled on the server. Random cards ignore supplied attributes; manual cards use the declared point-buy method. Luck is server-generated separately. XLSX imports require preview followed by explicit source declaration and confirmation; they are not certified random cards.

`POST /coc7/scenarios/{id}/join` with `{characterId,password?}` uses the original card. Only with `coc7.copy-enrollment-v1` and an explicit [copy request](coc7-play.md#copy-enrollment), add `copy:true`, the source `cardVersion` and a fresh UUID `operationId`. Retry unchanged with the same UUID. Use the actual `participants[].characterId` and optional `participants[].copied: true`, not the source ID, for the seat.

KP reviews via `/reviews/:userId` with `{characterId,cardVersion,decision,note?}`; all current cards must pass before `/start`. Respect returned `editAccess`: enrollment locks player edits on the seated card until exit or completion, including cards enrolled in another unfinished scenario. Dedicated inventory and Keeper state/growth APIs remain available in the investigation.

CoC custom weapons are saved in `profile.backpack.weapons`. Keep six slots, with `unarmed` in the first slot. Other slots may use `typeId:'custom'`, or attach `custom:{skill,damage,range,attacks,ammo,malfunction,impale}` to a catalog ID to override its attributes. All seven custom fields are required: the first six are non-empty strings (`damage`: up to 100 characters; others: up to 80), and `impale` is a boolean. The custom type requires this object; catalog slots without it retain their original attributes. In the Web character backpack, users can select a custom weapon or enable custom attributes for an existing template.

For example, `damage:'2d3+db',skill:'手枪'` can represent a Keeper-approved scenario adjustment. The server calculates success rates from investigator skills and returns `customized` on computed weapons; clients cannot supply their own success rates. `damageFormula` substitutes DB / 半DB case-insensitively. Damage remains display text and does not automatically roll damage or deduct HP. Updates still require the current card `version` and full `profile`; respect enrollment locks and the invalidation of recruiting-scenario approvals after GM edits. See the [custom weapon API and example](../apps/server/COC7_API.md#自定义武器与剧本平衡).

## 5. Handle versions and retries

```javascript
const card = await client.request(`/coc7/characters/${cardId}`);
const pending = {
  version: card.version,
  operationId: crypto.randomUUID(),
  action: 'use', slot: 0, quantity: 1, consumable: true,
  reason: 'Bandage an injury',
};
// Persist this exact request until its outcome is known.
await client.request(`/coc7/scenarios/${scenarioId}/characters/${cardId}/backpack`, {
  method: 'POST', body: pending,
});
```

This example assumes slot 0 really contains a consumable; show the item and ask the player first. On a timeout, retry the **same** body and UUID where the endpoint supports idempotency. Reusing an ID for changed intent returns 409. A new UUID represents a new confirmed action, not a transport retry. After a definite version conflict, refetch and reconcile before creating a new action. Do not invent a generic retry policy for non-idempotent endpoints: public CoC text/roll posts do not accept the private-chat operation protocol.

## 6. Public and private CoC messages

- Public: `/coc7/scenarios/:id/messages`, GET gives `{items,hasMore}`, `before` is a message UUID. With capability `tables.push-v1`, join the scenario's table channel and refetch on `coc7:changed` (see below); otherwise, or while the socket is down, poll roughly every 4–5 seconds. Pause unnecessary background polling, cancel old requests when switching rooms, merge by message ID and order by `createdAt` then `id`. Prepending history should preserve scroll position.
- POST public text `{content,presentation?}`. Players get bubbles; KP defaults to `narration` and may select `bubble`. Trust returned `authorRole`/`presentation`; do not infer a global GM role grants access to another scenario.
- Private: GET `/whispers/peers`, then GET/POST `/whispers/:peerId/messages`. Send `{content,operationId}`. Private rolls use `/whispers/:peerId/rolls` with the normal CoC roll parameters plus `operationId`. Keep private state separate from public messages and clear it immediately when changing peers.
- Both parties can read their conversation. KP cannot inspect player-to-player threads during play. After completion, `/export` includes all private conversations for KP, but only the current player's conversations for a player. Before completion it contains no private chat. Display this policy before sending, not only at export time.

For a CoC skill roll: `{kind:'skill',key:'right-34',difficulty:'regular',bonus:0,purpose:'Inspect the inscription'}`. Player cards are selected from their membership server-side; KP supplies a participating `characterId`. Values, bonus dice and results are computed by the server, not the UI. Private images are not implemented; public images use the room image endpoint.

## 7. TA real-time recovery

Socket.IO is not raw WebSocket. With a compatible v4 client package:

```javascript
import { io } from 'socket.io-client';
const socket = io(serverOrigin, { path: '/socket.io', auth: { token } });
socket.on('connect', () => {
  socket.emit('room:join', { roomId }, ack => {
    if (!ack.ok) showJoinError(ack.error);
    else reloadHistory();
  });
});
socket.on('message:created', mergeById);
socket.on('message:updated', replaceWithNewRevision);
socket.on('mission:updated', refetchPermittedMission);
socket.on('notification:created', showNotificationOnce); // also GET /notifications/pending after every connect
// On leaving: socket.emit('room:leave', { roomId }); socket.disconnect();
```

Install `socket.io-client` in your own client project; the illustrative UI callbacks above are yours to implement. Rejoin after reconnect and refetch history: broadcasts are not durable delivery acknowledgements. Events may be duplicated or precede your HTTP response. Keep HTTP as the authoritative recovery path.

CoC7 (capability `tables.push-v1` with `coc7.push-v1`): `socket.emit('table:join', { tableId: scenarioId }, ack)` admits the scenario's keeper and investigators, and platform GMs observing it; the ack is `{ok, error?}` as for rooms. The server then sends `coc7:changed {tableId, topic}` when that part of the scenario changes (`chat`, `room`, `scenario`, `whispers`, `combat`, `music`, `npcs`), only to those who may read it, and `coc7:scenarios {tableId}` to every client when a scenario's listed state changes. Notices carry no content: fetch the REST view they name. After every join and reconnect, fetch everything once. Keep a slow fallback poll (the Web uses one minute) and ignore unknown topics. Clients that never connect a socket keep polling as before.

## 8. Uploads, archives and music

Use `FormData` and let the HTTP runtime set its boundary. TA `/ta/media` uses purpose/room parameters; CoC room images use `/coc7/scenarios/:id/images`, currently 1MB, while CoC XLSX imports are 4MB. Read the per-endpoint limits; the TA media limit is different. Download protected images with the Bearer header and create a local object URL if needed; never put the token in `img.src` query strings. Revoke object URLs on cleanup.

Archives and Playwall must come from authorized APIs. Render Markdown with raw HTML disabled and controlled links/media; never execute rulebook instructions or ship the full source index as a client convenience.

<a id="table-music"></a>

### Table music (since 1.59.0, opt-in)

Use the new table endpoints only if `/protocol` advertises `tables.music-v1` and `/modules` reports a running module with `tables.features.music === true`. The repository snapshot alone does not enable them. Paths below omit `/api/v1`; `M` means `/tables/{id}/music` (the investigation ID for CoC7).

The [CoC7 Web panel](coc7-play.md#table-music) selects one path per seat. If the server advertises `tables.music-v1` but the module flag is absent or false, hide the panel. Never switch to legacy on errors or denied access. Old and new clients share one queue; old clients still refresh the full list. On a seat or session change, unsubscribe and release the player before switching.

Check [source capabilities](music-library.md#english) independently. Both may be present; neither needs a NetEase Cookie or table binding. Do not fall back to a host login. Seat checks gate URL issuance; leaving does not revoke a public URL.

- `tables.music-library-v1`: use `add` with `library:10001` or another operator-provided reference. In library-only mode, legacy numeric entries remain but cannot be resolved, and an invalid catalog returns `503` for additions and source requests.
- `tables.music-netease-v1` (1.60.0): the current host of an active table can preview via `POST M/netease` with `{kind: 'search' | 'playlist' | 'song', input: string}`. Use keywords for search or a matching ID or link otherwise. `truncated` indicates partial results; `inQueue` applies only to the returned `queueVersion`. Refresh stale previews. Metadata is not a playback grant. After confirmation, `PATCH M` with `{action: 'import', ids: string[], version, operationId}` atomically appends 1–30 distinct NetEase song ID strings, not table track IDs. Use the music summary's `version`, not `queueVersion`. The entire queue is limited to 30 tracks.

Without a connected, joined push channel, Web checks the summary over HTTP at roughly 5, 10, 20 and then 30 second intervals with jitter, not the full queue. Stop polling offline and recheck on return. Do not automatically retry denied playback.

1. With `tables.push-v1` use the existing connection, listen for `table:music`, join the table and read `GET M` once. Repeat on reconnect. Only current hosts and members receive the summary, not spectators. Apply newer summaries even across gaps. Ignore duplicates, late reads and the old `coc7:changed` music hint on this path. `GET M?since={version}` returns the summary or `{data:{unchanged:true,version}}` after access and consent checks.
2. Active hosts load `GET M/queue` on expansion, then only when `queueVersion` changes. `PATCH M` takes the music `version`, a UUID `operationId` and `add`, `remove`, `select`, `play`, `pause` or `loop` with action-specific fields. The receipt contains only `version`. If the event lags, read the summary once. Retry an uncertain write with the same body and ID. Refresh on `409` rather than replaying against a new version.
3. Only an opted-in listener requests `GET M/tracks/{trackId}/source` for the current playing track. Check table, track and `sourceRevision` again before using the result. Never persist or forward the returned HTTPS URL. Stop on lost access, pause or closure. Respect `Retry-After` on `429`. No proxy or shared membership fallback is available.
4. `GET M/binding` and `PATCH M/binding` are for active hosts only. Use `version`, `operationId` and either `action: "bind"` with `provider` or `action: "unbind"`. Consent is per table, for catalog metadata only. `GET /me/music/accounts` and `DELETE /me/music/accounts/{provider}` work for the account owner even after losing hosting rights. `cleanup-only` allows removal, not binding. No generic login or playback rights are implied.

### Legacy CoC7 music

Without `tables.music-v1`, use the legacy panel only if both the server and running CoC7 module advertise `coc7.music`. GET/PATCH `/coc7/scenarios/:id/music` retains the shared queue. Only the Keeper controls playback. During an active investigation, even a paused or non-current entry can be queried; after sealing, source requests return `409 COC_MUSIC_CLOSED`. Respect browser gestures and local volume. Discard stale sources when `sourceRevision` changes.

The legacy `/coc7/music/account` requires hosting eligibility. GET reads status, PUT validates the caller's own login, and DELETE removes it. Clear masked input immediately. Never put credentials in browser storage, URLs, logs, exports or other listeners' requests. On a server with table music enabled both source paths require independent permission for the listener; a Keeper login does not grant table-wide access. See [legacy account configuration](music-cookie.md).

The status field `hasStored` remains true while an encrypted credential exists, including when configuration is unavailable. Offer credential removal in that state; DELETE does not require a working provider or encryption key and clears `hasStored`.

Exports are authenticated downloads; preserve the server's private scope and truncation notice.

## Acceptance checklist

Test a player, KP and outsider; expired sessions; stale card versions; reconnects; duplicate pending operations; account/peer switches; failed uploads; locked documents; completed private exports; and music stopped after completion. Verify no private response appears in public lists or caches. Keep APIs authoritative and preserve user-visible reasons for consequential changes. See [verification records](coc7-verification.md) for existing coverage.

## Public contract and independent implementation

Use the [complete OpenAPI snapshot](../contracts/openapi-v1.json), [compatibility policy](api-compatibility.md) and [change log](api-changelog.md). A [PowerShell 7 client](../examples/powershell/README.md) independently exercises both workflows with `npm run verify:independent-client`; `npm run verify:csharp-client` verifies the native [C# Core](https://github.com/Slintchen/triangle-agency-client-winui/blob/main/README.md), including actual Socket.IO. Neither imports official frontend code. The earlier route-index limitation is superseded by this contract baseline.

For CoC7 combat states, Luck windows, private operations and historical message updates, see [play and combat API](coc7-play.md).
