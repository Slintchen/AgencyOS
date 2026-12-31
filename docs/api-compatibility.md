# Public API compatibility

**English** | [简体中文](api-compatibility.zh-CN.md)

This is a project maintenance commitment. The maintained business protocol is **`/api/v1`**. See the [OpenAPI snapshot](../contracts/openapi-v1.json) for the contract version. Web, native and independent clients use the same HTTP routes, bearer sessions, role checks, projections, files and room events. Native platform services handle local preferences, credentials and windows only. No official-client credential, privileged business channel or database access is permitted.

## 1.60.0

- Minimum client contract remains `1.0.0`. In addition to the [table music checks](client-development.md#table-music), require `tables.music-netease-v1` for NetEase preview and atomic import. It can coexist with `tables.music-library-v1`. Neither source needs a NetEase Cookie. Preview metadata does not grant playback rights. Never fall back to host credentials.
- `admin.sdk-upgrade-v1`: when an administrator explicitly confirms an upgrade to a higher module version, the SDK may stay the same or advance to a host-supported patch within the same major and minor version (e.g. `0.3.7` → `0.3.17`). Keep the ID, name, entry and any existing Web app. [Confirmation](#1390) and same-version Web addition rules are unchanged.

## 1.59.0

- Minimum client contract: `1.0.0`. Use [table music](client-development.md#table-music) only when the live server advertises `tables.music-v1` and the running module enables `tables.features.music`. Servers without this capability omit the routes and event from live OpenAPI. Neither the version number nor the bundled snapshot enables playback.
- With `tables.music-library-v1`, add only [public library](music-library.md#english) references such as `library:10001`. Legacy numeric entries remain in the queue but do not resolve in this mode. Invalid configuration returns `503` for additions and source requests. Never retry against another provider or with another person's login.
- CoC7 retains its six legacy operations, queue IDs, retry receipts and content-free `coc7:changed` notice. During play the old endpoint permits queries for paused or non-current entries; the table endpoint requires the current playing entry. **Sealed investigations reject legacy source requests with `409 COC_MUSIC_CLOSED`**. Stop playback and discard cached links.

## 1.58.0

- Discover `coc7.dice-bridge-v1` for Keeper selection and `tables.dice-bridge-sheets-v1` for sheet sync. Send `{}` to `POST /dice-bridge/tables/{tableId}/sheet`. `{"data":{"pending":true}}` queues a refresh of the caller’s current eligible fields before their next command. Minimum client contract: `1.0.0`.
- Only standalone connectors send `X-Dice-Bridge-Sheets: 1` when polling. Without it, pending sync returns `409 DICE_BRIDGE_UPGRADE`. OneBot v11 does not auto-sync. When `inbox.message.sheetCommands?: string[]` supplies batches, execute each `.st` in order before the command and include `sheetOk: boolean` in the result. On sync failure skip the command and return `sheetOk: false` and `outputs: []`; the platform privately notifies the sender and retries sync on their next command. See the [connector guide](../examples/modules/dice-chat/DICE-BRIDGE-README.md).

## 1.57.0

`storage.scenario-repository-v1`: repository listings in `GET /scenario-store` may include `repository.{slug,revision}`. A site without a checkout may have no such listings. Pass the opaque 64-character lowercase hex revision back to `GET /bookshelf/{id}?revision=…` and `GET /bookshelf/{id}/cover?revision=…`. On `409 SHELF_CHANGED`, refresh and reconfirm the license; never silently retry unpinned. Remove stale entries on `404 SHELF_MISSING`. Omit the query for community shares. Legacy clients can still read the current edition. The minimum client contract remains `1.0.0`.

## 1.56.0

- Minimum client contract: `1.0.0`. Discover [CoC7 suggestions and recaps](client-development.md#studio-suggestions) independently. Older clients can continue free play. Do not send `mapEffects` to an unsupported target or silently remove them on replacement. A missing `studioRecap` does not authorize reconstruction from the manuscript or live cards.
- Access to completed CoC7 investigations now requires the final Keeper or a final seat, even for platform GMs and tables without Studio. Remove stale entries and private views on loss of access. Pending suggestions expire on sealing; never replay them against another table. Generic tables are unchanged.

## 1.55.0

Minimum client contract: `1.0.0`. Unadapted drafts work unchanged. Never infer an edition or silently drop notes. Replacing an adapted draft without `adaptation` returns `409 STUDIO_ADAPTATION`. Re-read the draft; send the selected edition or `null` only for an explicit removal. An old client can still create a separate draft. Existing releases and public chapter responses do not change. See [Studio rules](client-development.md#studio-rules).

## 1.54.0

- The minimum client contract remains `1.0.0`. Offer [enrollment copies](coc7-play.md#copy-enrollment) only with `coc7.copy-enrollment-v1`. Never silently enroll the original instead. If the result is unknown, retry with the same UUID and unchanged parameters, including `cardVersion`. Use the returned seat's `characterId` and optional `copied: true`.
- [Chapter maps](client-development.md#chapter-maps) require both `coc7.chapter-maps-v1` and `tables.chapter-maps-v1`. On `409` or an uncertain switch, refetch before seeking confirmation again. Never replay automatically or fall back to setup replacement, which remains recruitment-only.

## 1.53.0

- The minimum client contract stays at `1.0.0`. For [handbook operations](client-development.md#coc7-handbook), require the CoC7 Studio checks below, `hasScenario: true` for this viewer and `coc7.studio-handbook-v1`. Without the new capability, keep the read-only chapter panel; do not emulate actions with chat, whispers or ordinary NPC creation. Free play is unchanged.
- Keep chapter changes and handbook actions separate. After an uncertain chapter `PATCH`, read progress again. For an uncertain handbook `POST`, retry the same action with the original body and UUID, never a new ID or a newer chapter version. Clear private views on access changes.
- Require `tables.features.board`, `tables.board-v1` and `tables.board-put-once-v1` before offering a separate board copy. Never fall back to a replacing `put` or `restore`. Check `rejected` even on 200. Older board clients can keep using ordinary operations.

## 1.52.0

- [CoC7 investigations](coc7-play.md#studio): require a running `coc7.scenario-studio-v1` module with `studio.launch: "module"` before offering editions. Never send a binding to an older server that could ignore it. Unbound requests still need neither new field; existing investigations need no migration.
- For `POST /coc7/scenarios`, `scenarioReleaseId` requires a UUID `operationId`. New: 201. Same creator, ID and request (including original password): 200 with the current view of the existing investigation. Retry unchanged after a lost response or `409 COC_BUSY`. Different request: `409 COC_OPERATION_CONFLICT`.
- `PATCH /coc7/scenarios/{id}` edits recruitment only. For v1 compatibility, both unbound and bound investigations ignore extra `operationId` and `scenarioReleaseId` fields without storing them or replaying by ID. Permission, recruitment status and `version` checks still apply. **200 confirms the recruitment edit only**; it never adds, changes or removes a binding or moves chapter progress. A successful response includes `Agency-Ignored-Fields: scenarioReleaseId` only when the request supplied `scenarioReleaseId` (even `null`), without echoing its value. Tell the user the selection was ignored. Start a new investigation to use a different edition.
- Treat `hasScenario` as an optional, viewer-specific hint. Read the chapter through `GET /tables/{id}/scenario`, not from a listing or event. Clear it on access loss. A platform GM observing a room is not its keeper.

## 1.51.0

- With `tables.scenario-adapters-v1`, check [Studio support](client-development.md#scenario-studio) and `studio.launch` on the running module. Use `POST /tables` only for `generic`; `module` uses its own launch flow. On older servers, retain the previous generic-table check. Existing releases and per-table progress need no migration.
- `POST /scenario-studio/check` is optional. Send the manuscript only on explicit request. A check grants no hosting permission and never replaces or publishes a draft. A module can reject a manuscript with `409 STUDIO_RULE` even if a previous check succeeded.

## 1.50.0

- Check `coc7.chase-v1` before offering [chases](coc7-play.md#chases). A chase is visible to the whole table, not just one scene. Keep the keeper's roster and resource balances out of the shared track. Refresh on room events.
- Older clients can narrate a chase and use the existing combat controls. Never require a chase to end before starting combat. A proposal or its approval is not proof that HP or ammunition was spent.

## 1.49.0

- Discover `coc7.mythos-v1` before using [spells and tomes](coc7-play.md#spells-and-tomes). Older clients can still use free rolls and manual adjustments. Never substitute an ordinary pushed roll for a second paid casting attempt.
- Keep the owner's library, each table's progress and keeper-only secrets separate. Do not copy secrets into ordinary sheets, shared caches, chat or exports. Never use a live sheet to fill a missing historical snapshot.

## 1.48.0

- Check `coc7.advanced-combat-v1` before sending the optional fields and actions for [firearms and maneuvers](coc7-play.md#firearms-and-maneuvers). These extend the existing `POST /combat/start` and `POST /combat/commands` under `/api/v1/coc7/scenarios/{id}`. No new routes or higher minimum client version.
- Without this capability, keep ordinary attacks and manual rulings. Never translate a pending volley into repeated single shots or guess a magazine size, damage segment or hit count.

## 1.47.0

- Discover `coc7.sanity-v1` and `coc7.experience-v1` independently. Prior clients can still adjust resources and advance skills individually. Never infer a private cause from a resource delta. See [play](coc7-play.md).

## 1.46.0

- Gate opposed sessions on `coc7.opposed-rolls-v1` and pushed rolls on `coc7.push-roll-v1`, not the realtime capability `coc7.push-v1`. Older clients can still roll freely. Refresh a rejected luck attempt instead of assuming a debit.

## 1.45.0

- Gate [linking existing rolls](coc7-play.md#linking-existing-rolls) on `coc7.opposed-links-v1`. Older clients display the usual system message. No changes to free rolls, combat or minimum client version.

## 1.44.0

- Gate resubmission and dismissal on `coc7.enrollment-v1`. With `coc7.snapshots-v1`, check `snapshotStatus` on each completed investigation. Do not substitute a current card for a missing historical one.
- Discover pagination, personal totals and ZIP downloads separately via `coc7.history-v1`, `coc7.statistics-v1` and `coc7.archive-v1`. The original array lists and text export remain available but bounded. See [investigation lifecycle](coc7-play.md#investigation-lifecycle).

## 1.43.0

- Gate `adjust`, `mode=narrative` and `GET /combat/options?mode=narrative` on `coc7.combat-console-v1`, not NPC automation. `manual` still means assisted combat. In narrative combat, disable rules actions and combat Luck, and leave advancement and ending to the KP. See [handoff and persistence](coc7-play.md#combat-state-machine).

## 1.42.0

- `coc7.combat-treatment-v1`: `aid` now works across sides. Offer the new `medicine` command only when the actor has a usable `medicine` value; older battle snapshots may omit it. Both default to self. `autoPaused` may also indicate a pending KP ruling; resume with `next`. See [combat commands](coc7-play.md).

## 1.41.0

- CoC7 public investigator rolls and NPC rolls may be retried with the same `operationId`; replaying the same body returns the original result and changing the body returns `409 COC_OPERATION_CONFLICT`.
- CoC7 recovery rulings are keeper-only and require the target's current `version`, an `operationId`, a condition, a major-wound flag and a reason. Recovery changes condition metadata without changing HP; retries are idempotent.
- During an investigator's firearm `dive`, `GET /coc7/scenarios/{id}/combat` keeps `pending.phase=luck`, `pending.defense=dive` and omits `attackRoll` until the defender confirms the cover roll. Luck can be spent before confirmation; then the shooter confirms before settlement.
- CoC7 weapon projections expose `manualReason`; `pending.firearm` identifies firearm attacks so clients do not offer an invalid melee counterattack. Unsupported automatic-fire or damage expressions remain keeper-manual.

## 1.40.0

- Send the optional boolean `allowMulticlass` in `POST /tables` only with both `tables.multiclass-v1` and `<id>.multiclass-v1`. It is fixed at creation; omitted or legacy means off. Unsupported options return `400 TABLE_RULE_SET`.
- For these modules, `values.classId` is the first class, `level` the total, and `multiclass` contains only additional `{classId, level}` rows. A nonempty list requires every live table seating the sheet to allow it. Player admission, NPC placement and edits can return `400 TABLE_RULE_MISMATCH`. Check the table and offer another sheet rather than stripping classes. Unrelated modules are unaffected.

## 1.39.0

- `admin.sdk-upgrade-v1`: show both versions if `POST /admin/modules` returns `upgradeFrom`. Echo it unchanged in `POST /admin/modules/confirm` only after consent, with the existing password and trust fields. On `409 PACKAGE_CHANGED`, preview again. Older clients cannot confirm upgrades.
- When `GET /admin/settings` lists `previousVersion` for a failed activation or one stuck loading for over five minutes, offer to restore that package via `DELETE /admin/modules/failed/{id}?restoreFor={sha256}` using the failed package digest. Check `restoredVersion` and wait for reactivation. Without this parameter, removal of an upgrade fails with `409 PACKAGE_NOT_FAILED`. Restoration does not revert data changes.

## 1.38.0

- `admin.sdk-web-v1`: if the `POST /admin/modules` preview includes `web: true`, warn about public files and access to same-origin browser data. `addWeb: true` indicates a Web addition. Only after explicit consent include `trustWeb: true` in `/admin/modules/confirm`. Older clients cannot confirm Web packages. Legacy packages are unchanged. Preview again on `409 PACKAGE_CHANGED`; never overwrite on `409 PACKAGE_CONFLICT`. Open `/api/module-web/<id>/` without credentials only when `/protocol` reports `<id>.sdk-web-v1`.

## 1.37.0

- Discover `sheets.creation-v1` independently. `GET /modules` may include `sheets.kinds[].creation` with ordered `fields` and `presets` (`label` by language, `values` by field ID). These are form hints, not permissions or required fields. Use the ordinary form if absent or unsupported. `POST /sheets` still takes the selected `kind` and actual `values`; do not send `creation`, a preset ID or `ruleSet`.
- Check `tables.rule-sets-v1` in `GET /protocol`, then read the running module’s `sheets.kinds` in `GET /modules`. Offer the `ruleSet` strings of player kinds (`seat: "required"`) as choices. Never infer an edition from a label, module version or the first kind. For modules without editions, omit `ruleSet` and keep the existing flow. If editions are declared but the server lacks the capability, disable creation and seating rather than silently dropping the choice.
- When the module declares editions, the host must send one in `POST /tables`, e.g. `{"module":"my-rules","title":"North Gate","ruleSet":"2024"}`. A missing required edition, an unknown edition or one supplied to a module without editions returns `400 TABLE_RULE_SET`. The table view reports the selection. Keep both `ruleSet` and any `scenarioReleaseId` unchanged on retries. Reusing a successful `operationId` with another supported edition returns `409 TABLE_OPERATION_CONFLICT`.
- For `POST /tables/{id}/join` (player) and `POST /tables/{id}/sheets` (host adding an NPC), send `sheetId`, not an edition override. Filter the caller’s sheets by module, seat eligibility (`hostSeat` for NPCs) and the edition of their `kind`. The server checks ownership and the stored kind. On `400 TABLE_RULE_MISMATCH`, ask for a matching sheet. If a legacy table lacks a required edition, do not treat it as a wildcard or pick a default.

## 1.36.0

- Check `tables.scenario-releases-v1` separately from Studio support. Older Studio servers still accept a manually entered `scenarioReleaseId`. Keep releases without `publishedAt` selectable. Use the release ID, not the draft ID, title or revision. See [release pagination](client-development.md#scenario-studio).
- Clear private summaries and selections on server, account or module changes. If a selected release becomes unavailable, ask again. Never silently switch to the latest release or create an unbound table. Retries with the same `operationId` must keep the original request.
- Follow `hasScenario`, not just table status. A table that ended without starting never grants players chapter access. Taking over a table does not grant access to another author's drafts or release history.

## 1.35.0

- Discover `tables.scenario-resources-v1` and `tables.tactical-setup-v1` separately. Existing scripts without a library and map-only `publish` remain valid. Do not silently strip resources, events or unsupported requirements on older servers. Keep the original locally and explain why the operation is unavailable.
- Studio updates replace the entire manuscript. Preserve `library`, `resources` and `publicResources` on round trips. Omitting an existing nonempty library is rejected (`400 STUDIO_RESOURCE`); clearing it requires `library: []` and removing the references. Omitted public lists mean private, not “all linked resources”. Treat absent player `chapter.resources` as empty.
- Installing a setup requires both current counters and a host's confirmation before replacement. Never substitute the chapter progress version or draft revision. Check `policy.exhaust` and turn mode before requesting movement exhaustion. Unknown visual effects may fall back to static rendering.
- Without `enter_scene.ids`, any qualifying pawn can trigger the event on entry, as before. Never drop the list for compatibility with an older server: another player could trigger the event too soon. If starting a generic table fails with `409 TACTICAL_EVENT_REFERENCE`, check the roster and event references, rebind the affected slots and confirm a fresh setup before retrying.
- Player visibility is server-authoritative. `GET /tables/{id}/tactical-events` retains `steps` as an empty array for players. Show only `currentStep` if present, and clear cached text when permission changes. See [integration, control and recovery](scenario-resources.md).

## 1.34.0

Adds `tables.tactical-events-v1`. Tactical-enabled tables can store independent event state with four trigger sources, nested condition branches, resumable ordered steps, and stable step IDs. Host-only variable routes provide table-global and scene-scoped values, five strongly typed value kinds, and server-evaluated time with a table UTC offset. Event and variable routes share a revision and CAS writes, and variable steps commit atomically with the execution cursor. Preview runs on an in-memory copy. Hosts can pause, resume, advance, or skip presentation steps. Skipping still settles variable and rules-module state actions. Players receive only presentation steps authorized by the server at trigger time through `GET /tables/{id}/tactical-events`; variable tables, untriggered definitions, host notes, and action payloads are omitted. Rules modules can implement event actions with a stable idempotency key.

## 1.33.0

New capability `tables.dice-bot-setup-v1`. Generic modules with chat and `<module-id>.dice-bridge-v1` accept an optional `diceBotId` in `POST /tables` for a personal or global bot. Omit it for built-in rolls. `PATCH /dice-bridge/bots/{botId}` takes `{name,description}`. Owners manage personal connections and platform GMs manage global ones. Existing table binding routes remain available.

## 1.32.0

Generic Troupe opts into `tables.scenario-studio-v1` and `<module-id>.scenario-studio-v1`. New routes manage authored scripts, immutable releases and table progress. Table `hasScenario` signals that the caller may read the chapter. Members see only the current chapter ID, title and public text. See [integration](client-development.md#scenario-studio).

## 1.31.0

`storage.scenario-shelf-v1` adds `/bookshelf` and `/scenario-store` for full studio projects. `PUT /admin/cloud-storage` accepts optional `quotaMiB`. Legacy `/cloud/{kind}` reads remain available and writes return 410.

## 1.30.0 (historical)

Private project backups (`storage.private-backups-v1`) are off by default. Platform GMs toggle `PUT /admin/cloud-storage` with `{enabled}`. Authenticated `GET /cloud/{kind}` and `PUT /cloud/{kind}` address only the caller’s latest `studio` or `map` snapshot. Send an opaque string `payload` and the last `revision` (initially 0), up to 12 MiB per request. Stale writes return 409. Disabled storage hides previous data and rejects writes (403).

## Discovery and the authoritative contract

Call public `GET /api/v1/protocol` before enabling optional features. It returns `apiVersion`, `contractVersion`, `minimumClientContract`, `capabilities`, `socketIo` and the policy location. These are API versions, not desktop installer versions. Old servers without discovery may return 404; a client must explain limited capability rather than assume every new feature exists.

The complete field reference is [OpenAPI 3.1](../contracts/openapi-v1.json). It includes request schemas, response models, path/query parameters, error envelopes, multipart limits, image/file media types and the `x-socket-io` extension. The snapshot contains public structure only, not a full rulebook or hidden story content. [Error codes](../contracts/errors-v1.json) describe the existing symbolic errors; treat an unrecognised code as a failed operation and display the server message.

Requests are validated from the same Zod definitions used to generate their schemas. Conditional rules (ownership, enrolled-card locks, report readiness, subtype-specific fields and the current version) are additionally enforced by the server. A syntactically valid JSON document does not imply permission or eligibility. Detail references: [TA](../apps/server/API.md), [CoC](../apps/server/COC7_API.md).

## Changes within v1

- PATCH: documentation corrections and fixes restoring documented behavior without changing valid requests or public field meaning.
- MINOR: new routes, optional request/response fields, capabilities and enum cases. Clients ignore unknown response fields, preserve unknown enum values for display and disable unsupported actions. They must not turn unknown values into a known success result.
- MAJOR: removing/renaming a route or field, adding required request fields, narrowing valid inputs, changing response shape, ID/cursor meaning, auth requirements, event names or semantics. Publish `/api/v2`; keep v1 available during migration. A desktop release alone must not force a server protocol upgrade.
- Deprecation must be announced in the bilingual change log and exposed with `Deprecation`, `Sunset`, and a migration `Link` on the affected route. Maintain the old route for **at least 180 days** after announcement. Deprecated in v1: Triangle Agency's unprefixed routes, announced 2026-11-29 (contract 1.8.0) and served until at least 2027-06-01; each has a successor at `/api/v1/ta/` plus its old path (capability `ta.prefixed-routes`), named in the contract as `x-successor` and in the response's `Link`. A security emergency may shorten this only with an explicit incident/migration notice.
- Fixing permission leaks is a security correction; a client must never depend on access beyond its account and table membership. Acting as GM or keeper belongs to a table's host only: a platform GM observes other tables read-only and never reads private conversations they are not part of while an investigation is under way.

## Transport, concurrency and recovery

Ordinary successes are `{data: ...}`. Errors are `{error:{code,message,details?:[{path,message}]}}`. The OpenAPI document itself, images and file exports are exceptions: parse the advertised media type rather than unconditionally reading `data`.

`GET /health` checks the shared API and MongoDB. The `X-Agency-TA-Ready` and `X-Agency-CoC7-Ready` headers report module readiness independently. When a module fails to initialize, its REST routes and its offline snapshot return the existing `503` error envelope with a message identifying the unavailable module. Accounts and the ready module remain accessible. The server rechecks module readiness on restart.

401 ends the local session; there is no refresh-token protocol. Never send tokens to an image query string, export URL, log or background image service. Use bearer headers for protected binary downloads. Cache keys include server, account and rule module; clear private state when any changes.

409 means re-read and reconcile. Preserve the exact original request and operation UUID while its outcome is unknown. Only documented idempotent actions may be replayed automatically, with identical content. Public chat/dice do not universally accept operation IDs: blindly retrying them can duplicate messages or reroll dice. Do not implement a generic POST retry policy. 429 requires backoff; 413 requires a smaller file.

TA uses Socket.IO v4 clients (Socket.IO protocol 5, Engine.IO 4), namespace `/`, path `/socket.io`, `auth:{token}`. A bare WebSocket is not compatible. `room:join({roomId}, ack)` returns `{ok,error?}`; `room:leave({roomId})` has no application acknowledgement. Events are `message:created`, `message:updated`, room-only `mission:updated`, and `notification:created`, which goes only to the recipient's connections for that company (capability `notifications.feed-v1`). Message IDs may be non-UUID system IDs: treat IDs as opaque strings. Do not parse a TA pagination cursor; pass it back unchanged.

A successful send or publication confirms that the mail or announcement was saved. The server delivers recipient notifications separately. A delivery retry may delay their appearance in `GET /notifications/pending` and over Socket.IO.

After connection loss: reconnect with the current token, join again, fetch the permitted room and REST history, and merge by message ID. Prefer a version with more committed QA adjustments; never let a late HTTP reply replace a newer adjusted roll. Broadcasts can be lost or duplicated and are not durable delivery receipts. Keep the original dice for natural-result rules. On session expiry/sign-out, disconnect and discard pending private state.

CoC currently uses REST polling, not TA events. Poll active messages at roughly 4–5 seconds, reduce activity in background, cancel old-room requests and deduplicate by ID. `before` is a visible message ID; public/whisper pages contain `{items,hasMore}`. Private threads are separate from the public cache. Only the two parties can read them during investigation; after completion, KP exports all threads while players export only their own. Export media, limits and privacy policy are part of the public contract.

## Mandatory release checks

1. Every business route and request body must have a public contract entry. Server tests check route coverage.
2. Run `npm run test:contract` to validate actual JSON responses during all regression tests, including permission projections. File exports and image bytes have dedicated tests.
3. Run `npm run verify:independent-client`: an independent **PowerShell 7 / .NET HTTP implementation** runs both complete workflows against an isolated database. Node only provides the test server and disposable GM fixture; it performs no client business steps.
4. Run `npm run api:export`, review the diff against this compatibility policy, update [the change log](api-changelog.md), then commit the snapshot. `npm run api:check` must pass in CI.
5. New features must be available to independent clients before the official client relies on them. A native platform service cannot substitute for a public business route. With `AGENCY_WINUI_ROOT` set to the independent checkout, `npm run verify:csharp-client` additionally exercises the native client's Core and real Socket.IO against an isolated API.
