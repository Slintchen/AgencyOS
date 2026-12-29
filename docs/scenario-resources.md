# Chapter resources and live cutscenes

**English** | [简体中文](scenario-resources.zh-CN.md)

There are three separate decisions: **publish a private copy**, **bind a release when opening a table**, then **replace that table's board and events**. None implies the next. To try only the cutscene, start with a recruiting table and the built-in example below. No manuscript upload is needed.

## Try the two-player jail

1. Use [Generic Troupe](../examples/modules/dice-chat/README.md) `0.8.0` (`dice-chat`, module SDK `0.3.16`). Wait for two players to join with cards for characters who are not already down. As host, select shared or ordered turns, not free movement. For a first run, turn fog off so the downed characters can still see the guard.
2. Before starting play, choose **发布地图与事件 → 双人牢房** in the tactical sidebar. Alternatively, bind a private release of a new 雾港来信 sample and choose **当前章节 → 旧海关 · 地下牢房**. Review the scenes and events. Assign one player's card to 调查员 (`hero`) and the other to 同行者 (`ally`). No cards are picked for you.
3. Check the replacement warning, tick the confirmation and press **确认发布地图与事件**. This enables the board, replaces scenes, deployments, marks, exploration, events and variables, and resets the round. It keeps the table's tactical settings and card designs. There is no undo. The separate map-only publish command does **not** install events.
4. Start play and the first round. Under 剧情演出, select 押入牢房 and press 手动触发. The host-only `enter-cell` event transfers both pawns to distinct spots in group `牢房内`. `wake-up` (铁门后的脚步) waits for **both `hero` and `ally`** to arrive in `cell`. An onlooker entering first cannot use up this one-shot event. The audience is determined separately: players who witness `(4,4)` when it fires.
5. Both pawns fall, spend this round's movement and increment the private global `wake_count` once between them. After a wait, a dark vignette fades, the guard appears, approaches, turns and speaks. Press **推进对白** to finish the line. With fog on, seeing the line does not guarantee seeing every pawn. A player still in the corridor should not receive the cell dialogue.

`manage.override: true` sets a board-only downed pose. `manage.exhaust: true` requires module permission (`policy.exhaust`) and `settings.turn` of `shared` or `ordered`. It sets movement to zero and prevents the player's portal use for the rest of the round. The next round restores the movement budget, **not** the pose. A host can clear the override with `override: null` to follow the sheet again. Neither operation spends sheet HP, action points or other character resources.

## Publish a manuscript

In [Studio](studio.md), link library entries to chapters and preview each chapter as a player. Links are private by default. A single guard can be reused in several chapters; editing the guard changes the shared description. If one chapter needs a secret, put it in a host note, not in a public description.

Open **发布私有快照**, choose the module and either a new or an existing personal draft. Checking capabilities does not upload the draft. Both **仅上传检查** and confirming publication send the **whole** manuscript, including the outline, appendix, host notes, staging cues, unlinked resources, map setups and their PNG tiles. The optional check does not save anything. During recruitment and play the current hosts of a bound table, including successors, can read its release. Standalone library illustrations stay local to this operation. Keep a full project backup. This is neither a shelf backup nor a community share.

### API example: reuse a character, disclose one clue

Paths below are relative to `/api/v1`. Use the signed-in user's bearer session. Check `GET /protocol` and `GET /modules` for `tables.scenario-resources-v1` and a [supported Studio target](client-development.md#scenario-studio). Playable setups also need tactical support, `tables.tactical-events-v1` and `tables.tactical-setup-v1`.

`POST /scenario-studio` (8 MiB request limit). This small example deliberately has **no playable map**:

```json
{
  "module": "dice-chat",
  "title": "The bell tower",
  "library": [
    { "id": "guard", "kind": "人物", "name": "Mo", "detail": "He knows the signal." },
    { "id": "key", "kind": "线索", "name": "Brass key", "detail": "A lighthouse is engraved on it." }
  ],
  "chapters": [
    {
      "id": "6472cc01-2100-4f37-a29a-f986bf7f2c50",
      "title": "Cell",
      "blocks": [{ "id": "opening", "kind": "公开描述", "text": "Footsteps stop outside." }],
      "resources": ["guard", "key"]
    },
    {
      "id": "6472cc01-2100-4f37-a29a-f986bf7f2c51",
      "title": "Tower",
      "blocks": [{ "id": "bell", "kind": "人物对白", "text": "Wait for three bells." }],
      "resources": ["guard", "key"],
      "publicResources": ["key"]
    }
  ]
}
```

- `library` is optional, up to 2,048 entries with unique manuscript-local IDs. Wire `kind` values are `地图`, `人物`, `线索`. Only maps can have `setup`. A character entry is prose, not a deployed NPC or a character card.
- `resources` is an ordered list of distinct library IDs. `publicResources` is a distinct subset, independent for each chapter. An absent or empty list discloses nothing. A missing, duplicate or unlinked public reference fails validation (`400 STUDIO_RESOURCE`).
- Optional `requires` lists up to 64 distinct, single-line capability names. For example, `"requires": ["tables.tactical-setup-v1"]`. Only the platform and **selected module** count. A missing requirement blocks the operation (`409 STUDIO_DEPENDENCY`), even on an unlinked entry. This check does not install plug-ins or execute code. Do not declare optional styling as mandatory.
- `PUT /scenario-studio/{draftId}` takes the full editable content plus its current `revision`, without `module`. Supply either `blocks` or the legacy `text` and `hostNotes` pair per chapter, not both. Preserve all links. Omitting a nonempty library is rejected; send `library: []` and remove all references to clear it. On `409 STUDIO_REVISION`, reload with `GET /scenario-studio/{draftId}` and reconcile edits. Dense map layers can exceed the storage limit even below the upload limit (`413 STUDIO_SIZE`); simplify or split them.

### Freeze, bind and read

1. Use the returned draft `data.id` and `data.revision` in `POST /scenario-studio/{draftId}/releases` with `{"revision":1}` for a new draft. Repeating this second request for the same revision returns the same immutable release. If only publication failed, use **重试发布** in the same panel instead of creating another draft.
2. Select an edition or enter its **release** `data.id`, not the draft ID. Generic tables accept it as `scenarioReleaseId` in `POST /tables` alongside `module` and `title`. For module-managed tables use the module's own launch flow. Use the same account and module; normal hosting permissions still apply.
3. `GET /tables/{id}/scenario` returns `version` and `chapter`; only hosts also receive `release` (without `mapEffects`). On a [sealed CoC7 table](coc7-play.md#studio-suggestions) even the keeper gets only the final public chapter and progress version. Players cannot read the chapter during recruitment or if the table ends without starting. After play starts, they see the current chapter's `id`, `title`, public `text` and, when present, `resources` in link order. Each entry has **only** `id`, `kind`, `name`, `detail`. No other links, setup, requirements, branch targets, host notes or future chapters. In the example, chapter one has no public resources; chapter two shows only the key.
4. During active play a host can `PATCH /tables/{id}/scenario` with `{"version":0,"chapterId":"6472cc01-2100-4f37-a29a-f986bf7f2c51"}`. Use the latest **chapter progress** version. Changing chapter neither installs a map nor runs a cutscene. Setup replacement is available **only while recruiting**. [CoC7 chapter map switching](client-development.md#chapter-maps) is a separate action during play.

<a id="replay"></a>

### Two releases, three tables

Open table A from the example's first release (r1), start play and advance once as above. `PUT` the **same draft** with `revision: 1`, renaming the first chapter to “Docks” and keeping its ID. Publish the returned revision (r2). With `tables.scenario-releases-v1`, [list both releases](client-development.md#scenario-studio) via `GET /scenario-studio/releases?module=dice-chat&draftId={draftId}`. Open B from r2 and C from r1 with distinct `operationId` values. As host, read each table again:

| Table | `release.revision` | `chapter.title` | `version` |
| --- | --- | --- | --- |
| A, continuing | 1 | Tower | 1 |
| B, revised opening | 2 | Docks | 0 |
| C, original opening | 1 | Cell | 0 |

Opening C neither rewinds A nor restores the draft. No table inherits another's card bindings, exploration, variable changes or event history. If the release includes a map, install it separately for each new table.

## Install a board and events together

For a bound map, match `chapter.id` in the host's `release.chapters` and look up the map ID in that chapter's `resources`, not in the public projection. The entry in `release.library` must be a `地图` with `setup`; it need not be public. Alternatively choose 地图文件 to convert a local `.agency-map.json`, or 双人牢房 to use the built-in setup. Review and confirm replacement for **every** source.

Read `GET /tables/{id}/tactical` for `version`, `policy`, `settings` and `cards`, and `GET /tables/{id}/tactical-events` for `revision`. A recruiting host sends **one** `PUT /tables/{id}/tactical-setup`. Example for the bound 雾港来信 map, **not** the prose-only sample above. Replace both counters and card IDs with the actual values:

```json
{
  "version": 3,
  "revision": 0,
  "resourceId": "cell",
  "bindings": [
    { "slotId": "hero", "cardId": "card-a" },
    { "slotId": "ally", "cardId": "card-b" }
  ]
}
```

The server resolves `resourceId` from the bound release's current chapter. For a direct install, **replace** `resourceId` with `setup`, never send both. This complete minimal request has two walkable cells, no events and no slots:

```json
{
  "version": 0,
  "revision": 0,
  "bindings": [],
  "setup": {
    "scenes": [{
      "id": "hall", "name": "Hall", "width": 2, "height": 1,
      "ground": [1, 1], "rugs": [0, 0], "objects": [0, 0], "props": [0, 0], "blocked": [0, 0]
    }],
    "slots": [], "events": [], "variables": [], "utcOffsetMinutes": 480
  }
}
```

- `TacticalSetup` uses 1–32 [tactical scenes](tactical-map.md), up to 128 player slots (`id`, `name`, `scene`, `x`, `y`), event and variable **definitions** and a UTC offset in minutes. Give each NPC in `scenes[].pawns` a stable ID. All NPC and slot IDs must be distinct across scenes. Reference these IDs in actions. At installation the server generates fresh NPC IDs and binds each slot exactly once to a different current participant card.
- Do not send a raw editor project, rehearsal progress, runtime IDs, owners, controllers, sheet data, custom pawn images, original atlases or standalone resource illustrations as part of a setup. The editor converts used artwork to PNG tiles. Snap all pawns to cell centers before importing. NPCs use built-in appearances or supported recipes and start with the board's default facing. Use `face` to turn them. Player slots carry positions and names, not costumes or initial hidden/downed states.
- Portable setups do not support repeatable events, interaction or variable-watch bindings, opaque module `action` payloads, `manage.controller`, or `cell` operations with `user` or `kind: "private"`. Correct the project rather than silently dropping behavior. Each event fires **once per table**. Area triggers test the landing cell, not every traversed cell.
- The request limit is 12 MiB. Initialized event and variable state must fit 1.5 MiB of BSON (`413 TACTICAL_FULL`). Invalid layer dimensions or PNG headers fail validation (`400 VALIDATION_ERROR`). Existing runs block replacement (`409 TACTICAL_EVENT_LOCKED`).
- Validation and both counter checks precede a single replacement. Success returns the tactical view; both counters increment. On `409 TACTICAL_VERSION`, `409 TACTICAL_EVENT_VERSION` or a lost response, reload both views, inspect the table, then ask for confirmation again if replacement is still needed.
- `POST /tables/{id}/start` rechecks event references against the generic table's current roster. If a player leaves and an event still references their pawn, the table stays in recruitment (`409 TACTICAL_EVENT_REFERENCE`). Refresh the cards and both counters, bind the slots to current players and confirm **发布地图与事件** again before retrying start. You do not need a new manuscript release.

## Run, skip and recover

The jail's `wake-up` event uses this trigger in `setup.events[].triggers`:

`{"id":"arrived","type":"enter_scene","scene":"cell","ids":["hero","ally"]}`

`enter_scene` accepts an optional `ids` list of 1–128 distinct strings. In a portable setup use **player slot IDs only**, not NPC IDs. At least one listed pawn must have entered the scene in this action. After the action, **all** listed pawns must be in that scene, not hidden and controlled by current participants. They need not enter together: the last arrival can trigger the event. Omit `ids` to let any qualifying pawn's entry trigger it. This condition does not restrict the audience.

Only an active table's host can send the following requests. Use the latest **event revision** for each; automatic steps may advance it between calls.

| Operation | Example for the two-player jail |
| --- | --- |
| Start the manual event | `POST /tables/{id}/tactical-events/enter-cell/trigger` with `{"revision":1,"triggerId":"send-to-cell"}` |
| Control the resulting automatic event | `POST /tables/{id}/tactical-events/wake-up/control` with `{"revision":8,"action":"pause"}` |

- `pause` holds the cursor and remaining wait. `resume` continues. `advance` acknowledges only a running presentation line. If an action is blocked, check pawns and destinations, then resume; do not retrigger the event. Read the board's `movementLocked` flag rather than inferring it from the dialogue or pause state.
- **跳过演出 → 确认跳过** sends `skip` for that event. It skips the remaining dialogue and waits, not conditions, variables or required state changes. A later move still lands and the guard still turns. Skipping is not rollback or replay. The separate `POST /tables/{id}/tactical-events/preview` simulates on a copy only.
- `host` is private and `table` includes participants at trigger time. `scene`, `faction` and `witnesses` require control of a non-hidden pawn in the named scene. `faction` also requires the specified faction. `witnesses` additionally requires server-calculated sight of the target cell **at trigger time**. Later arrivals are not added. Reads recheck membership, presence and applicable faction, not the original sight test after a fall.
- Players see permitted run metadata and at most `currentStep: {id,text}`. `steps` stays empty. No history, future lines, action payloads, private variables or secret notes. Render only the current line; never infer it from the host's plan. Actual map changes remain subject to normal board visibility, independently of who saw the dialogue.
- On reconnect, a room update, a role change or `409 TACTICAL_EVENT_VERSION`, refetch the personal tactical and event views. Discard obsolete host data and absent lines; never replay a trigger to restore the screen. For `weather.effect: "fade"`, play a new visible `effectId` once, using `effectDurationMs`. Treat initial and restored IDs as already seen. With reduced motion, show the resulting state and text without the animated vignette. Do not advance the server cursor using a client animation timer.

See [API compatibility](api-compatibility.md) and the server's `GET /api/v1/openapi.json` for exact request schemas.
