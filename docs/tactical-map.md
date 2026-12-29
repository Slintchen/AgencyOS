# Tactical maps

**English** | [简体中文](tactical-map.zh-CN.md) · [Module SDK](module-sdk.md) · [API contract](../contracts/openapi-v1.json)

## Run a Generic Troupe session

1. Create a Generic Troupe table. During recruitment open the sandbox settings (沙盘设置) and enable the map. Choose turns, grid snapping, fog of war, exploration memory and downed behavior. After the session starts, only turn mode can change. Switching modes resets the round and movement budgets.
2. Load the three-scene sample or publish scenes exported from `/tactical-map.html`. To include events and variables, choose 发布地图与事件 (publish map and events) instead. Select a project file, the two-player jail sample or a map from the bound release’s current chapter. Bind each slot to a different player card, review the replacement and confirm. Keep the original project: installing the setup replaces scenes, deployments, annotations, exploration history, events and variables, and resets the round.
3. Players design their token from their sheet using the generator or a three-column PNG with 32, 48 or 64 px frames. Rows represent down, left, right and up. The optional fifth row holds the downed frame in the center column with both sides transparent. For 48 px frames, upload a `144×192` or `144×240` image. Web pads each frame with transparency and aligns its feet without resampling. Save uploads directly. For generated designs, apply the design before saving. Tokens kept in the workspace's token catalog (沙盘棋子目录) show under 我的棋子 in the same dialog; pick one and save. Players can submit an inventory light or a custom name, radius and angle. The host must approve it before use. Changes require review again. Linked lights are unavailable while the item is missing.
4. The host selects a card in the deployment panel and clicks its starting position. Players receive control at session start. The host can grant or revoke control of NPCs. A host moving a token manually does not spend its owner's allowance.
5. In shared rounds the host starts a round, everyone spends their individual allowances and advancing the round replenishes them. Ordered turns advance through a host-adjustable list. Free play allows movement at any time. Grid movement costs one per orthogonal step. Free positioning allows overlap and fractional coordinates and uses straight-line distance. Fog limits destinations to visible cells. A blind token allowed to move can feel its way one step.
6. Switch between the map and clue board drawers, or float the map or open it in its own window to use both. The map becomes read-only when the session ends.

## CoC7 investigation map

In CoC7 `1.8.0`, the keeper opens the investigation map settings on the recruiting scenario page, enables the map, publishes a project and deploys enrolled investigators and scenario NPCs. Players can design their tokens after joining. Normal card review and scenario start still apply. The map and clue board share the room drawer. Completed investigations are read-only. Spectators cannot access the map.

Bindings follow the enrolled card ID. A different investigator needs a new deployment and light approval. Movement uses the investigator's MOV or a numeric NPC movement value, with table defaults for nonnumeric NPC movement. The keeper sets vision. Zero HP, unconsciousness, dying or death make a token down by default, removing movement and sight contribution. HP, MP and SAN are visible to the owner and keeper only. NPC HP remains keeper-only even on delegation. Use existing CoC7 actions to change resources and combat status. Map rounds and combat rounds advance independently. These are platform map conventions.

Use the scenario ID directly in `/api/v1/tables/{id}/tactical`. Identifiers are `investigator:{characterId}` and `npc:{npcId}`. Refetch the caller's view on `table:tactical`. Keepers also refresh on `coc7:changed` topic `npcs`. Private NPC edits do not trigger a table-wide notice.

## On a phone

In the web app, tapping the map's tab (沙盘) on a phone gives the map the whole screen and turns it sideways.

- 退出全屏 (leave full screen) at the top right goes back to the normal window. The map then keeps opening there until you tap 切换全屏 (full screen). Leaving with the phone's own gesture counts for this time only.
- Drag empty floor with one finger to move the map and pinch with two to zoom; the buttons on the left zoom as well. Tap your token and then a cell, or drag the token. Hosts press and hold a cell for its menu. Placing a token or a note happens when the finger is lifted, so it can slide to the right cell first.
- The side panel starts closed. The arrow at the top right opens it.
- The chat box opens for reading; the keyboard comes up when you tap the input. While you type sideways, the box moves to the top of the screen, clear of the keyboard.
- Some browsers, those on an iPhone among them, let no page go full screen or turn the screen. The map then fills the browser's window, and a note asks you to turn the phone.

## Visibility, secrets and split parties

Hosts see all scenes. Players receive only scenes containing visible tokens they control, including delegated NPCs. This restriction also applies with fog off.

### Scene channels

By default the whole table shares one chat. The host can turn on 场景独立聊天 (scene chat) in the map settings, also after the start. Each scene then gets its own channel beside the whole table's:

- The tabs over the chat show everything, the whole table, one scene, or one faction. The 发到 (send to) picker beside the input decides where the next message or roll goes; a character sheet opened on its own page has one too. It follows a player's token to another scene. When the token leaves the map, the player must choose again; nothing is sent to the whole table by itself.
- Players read only the scene they are in, and only what was said while they were there. Leaving hides that scene's history, and newcomers do not get earlier talk. Losing the connection is not leaving. After the table ends, everyone can reread what they heard.
- A hidden token is nowhere. Someone controlling tokens in several scenes may use each of those channels.
- While players are in at least two factions, each faction with players has a channel as well. It reaches its players in every scene, under the same rule: they read what was said while they belonged to it. With players in only one faction there is no faction channel. All player tokens start in the same faction; the host changes it as 阵营 in the token's panel. Players belong to the faction of their own characters, or, without a character on the map, to that of the tokens handed to them.
- Once faction channels open, players see the name of their own faction and can tell that another one has players.
- Hosts and spectating platform GMs read every scene and every faction.
- CoC7 notices about status, growth, backpack and luck go to the investigator's scene. A keeper can start a fight in one scene; players elsewhere see neither its panel nor its log. Whispers still cross scenes.

For the client API, see [API change log 1.25.0](api-changelog.md).

### Chat box on the map

In the web app the map has the table's chat in its lower right corner, also without scene channels. The chat beside the map stays as it is.

- Press Enter on the map to open the box, or use the button in the corner. Enter sends what you typed. With nothing typed, Enter closes the box. Esc and the × button close it too.
- The box lists every channel you may read; when there are several, each line names its own. The tabs above the input choose where you speak: 全局 (the whole table), 地点 (the scene on the map) or 阵营 (a faction). A tab without a channel is not shown.
- While the box is closed, a new message appears with those before it as plain text over the map and fades after ten seconds. Clicks go through it to the map.
- Drag the box's left edge, its top edge or the corner between them to resize it, up to twice its usual width and three times its usual height, and never beyond the map. A double click on an edge gives back the usual size. The browser remembers the size, and the plain text over the map has it too.
- 地点 follows the scene on the map, but not while you are writing: the message goes to the scene you began it for. An unsent message survives closing the box or the map.
- Dice commands work as in the chat beside the map. You always speak as yourself; a keeper speaks as an NPC in the chat beside it.

### Sight

| Fog mode | Sources in the same scene |
| --- | --- |
| `team` | All visible player-controlled tokens |
| `individual` | The viewer's own visible tokens |
| `faction` | Visible player-controlled tokens in a faction the viewer controls |

Choose circular sight or a directional cone. A wall cell is visible while cells behind it are obscured. Movement blockers and sight blockers are independent layers. With fog on, fixed lights and approved active carried lights contribute sight. A downed token with `downVision: "none"` contributes neither its own sight nor its lamp. Its player can still receive shared sight. Fixed lights alone do not reveal terrain to a player without an eligible source. Exploration memory preserves the last static terrain seen. It never tracks actors outside current sight.

The host's right-click on a cell opens a menu to hide its objects and props or reveal them to everyone or one player, block sight, place a temporary prop, or set a light or spawn point. Put secrets on those layers because content baked into a background cannot be hidden separately. Set scene weather and a preset effect for reveals. Each client controls volume. Tokens with a walking sheet walk each grid move on every screen that shows them. A portal moves a single token. To move a group, switch to the destination and choose a named group of spawn points and the tokens to send. In the map editor, the 集结点 (spawn points) panel lists the groups. Each group has its own colour and name on the map and can be renamed or removed as a whole. The host sees the same colours and names on the table map, and opening 集体传送 (group transfer) highlights the chosen group. If there are too few open points, everyone stays in place. Players have three annotations across the table by default. Use the clue board for longer notes.

## Module policy and sheet bindings

The [Generic Troupe adapter](../examples/modules/dice-chat/index.ts) uses SDK `0.3.16`. Tactical maps default off. Declarative packages can set `features.tacticalMap` and `tactical`. Omitting `tacticalCards` provides one default token per participant. Full SDK modules can provide an adapter. Modules managing their own tables must keep seats and status synchronized. After a sheet or template write succeeds, call `ctx.tactical?.invalidate(tableId)` so clients refetch their individual views.

```ts
tables: {
  openHosting: false,
  generic: {},
  features: { tacticalMap: true },
  tactical: {
    turns: ["shared", "ordered"],
    downVision: "host", downMove: "host",
    exhaust: true,
    annotations: 3, volume: 0.35,
  },
  tacticalCards: async (instance, table, generic) =>
    generic ? instance.cards(generic) : [],
}
```

- `turns` defaults to `["shared"]`. Its first entry is the default. Modules may offer only `ordered`. Free play (`turn: "free"`) is independent of free positioning (`settings.free`).
- `exhaust` defaults off. When `TacticalView.policy.exhaust` is `true`, a host or event can use `{"op":"manage","id":"hero","exhaust":true}` to spend that token’s remaining movement for the round. Use a slot or pawn ID in a template and the actual token ID at a table. Free play and `remove: true` are incompatible with exhaustion. Until the next full round the player cannot move, use a portal or change facing, even after an NPC changes hands. The host and event scripts can still move the token. Exhaustion does not change the downed override or sheet resources.
- `downVision` accepts `none` (default), `half`, `keep` or `host`. `downMove` accepts `deny` (default), `allow` or `host`. Use `host` to let the host decide during recruitment. `annotations` ranges from 0 to 30 and `volume` from 0 to 1.
- Each [TacticalCard](../apps/server/src/sdk/tactical.ts) has a unique stable table-local `id` and `name`. Set `owner` to the player account ID and omit it for NPCs. Optionally supply `movement`, `vision`, `down`, `equipment` and `bars`. Bars respect `all`, `owner` and `hosts` visibility. Return only current participants' characters and seated NPCs. Keep secrets out of public names, stats and sprites. Modules own their sheet updates and combat rules.
- Generic Troupe allows one movement and one vision formula per template on number, dots and resource widgets. `movement: "floor([dex]/10)+2"` gives a character with 60 dexterity eight steps. `vision: "floor([per]/10)+2"` gives six cells at 40 perception. `bar: true, downAt: 0` shows a bar and sets the downed state at or below zero.
- Reference public numeric keys only. `[life]` means `[life.current]` and `[life.max]` reads its maximum. Formulas support arithmetic, parentheses, `floor`, `ceil`, `round`, `min`, `max` and `clamp`. Generic Troupe uses zero for failed calculations and table defaults for absent bindings. Movement is capped at 512 cells and sight at 64.

<a id="sdk-board"></a>

### Read card positions in server-side rules (SDK `0.3.8`)

With `tables.features.tacticalMap` enabled, check the caller’s access to the table, then use `await ctx.tactical?.board(tableId)`. This read-only method checks that the table and its map belong to the calling module. It returns `null` for a missing or foreign table or map, a disabled map, or a map with no scenes. Without the feature, `ctx.tactical` is absent.

If your manifest still targets `0.3.7`, check `typeof ctx.tactical?.board === "function"` before enabling rules that use positions. An older server may supply `ctx.tactical` without `board`. A missing method does not mean the table has no map.

The result is `{ version, tokens }`. `version` is the saved map version. Each deployed token still bound to a current tactical card contributes `{ id, scene, x, y, hidden }`. `id` is the `TacticalCard` ID and `x` and `y` are grid cells, even in free positioning mode. Manual pawns are excluded. An enabled board can have an empty `tokens` array. For a range check, read again before resolving the action and compare positions only within the same scene. Never call `board` from `tables.tacticalCards`: the read calls that adapter to verify bindings.

**This is not a player view.** The result includes hidden tokens and does not apply the viewer’s fog of war. Never forward it to clients or expose hidden actors, positions or private map details in public logs, errors or events. Clients continue to fetch their own views; the public API contract is unchanged.

### Which targets can this player see? (SDK `0.3.15`)

After checking table access, call `await ctx.tactical?.visibleTokens?.(tableId, req.user.id)` with the authenticated viewer, never an ID from the request body. The result is `{ version, ids }` or `null`. It applies the caller’s actual map view, including fog and shared vision. Manual pieces can grant sight but do not appear in the list of card IDs. Hosts can see hidden pieces.

For player actions, intersect the IDs with non-hidden card tokens from `board` at **the same version**. If the method is missing, returns `null`, or the versions differ, offer no board targets. Repeat the check when resolving an action. Do not substitute the host view. This adds no public endpoint.

## Dress pawns in the map editor

Select a pawn in the map editor and open 角色生成器 (character generator). It offers Q 版像素 (chibi), LPC and AgencyOS-64px, the platform's own art by [Doby](https://space.bilibili.com/13608679) (CC0-1.0). The look shows in the editor, in 主持试跑 (host run) and 玩家预览 (player preview), and at the table once you publish.

- The project keeps which parts and colours a pawn wears, not a picture of it, so project files stay small. Saving, opening and publishing work as before, and older project files need no change.
- Packs published by a platform GM or added to your own browser are not offered here, because others who open the map may not have them. Players can still use those for their own token, which is saved as a finished picture.
- When the art cannot be loaded, the map shows a classic token and the side panel says so. The look stays in the project.
- A Web version from before this feature refuses a project file with an AgencyOS-64px pawn (角色外观无效). Update it, or change the pawn's look before exporting.

## DM piece drawer

On an encounter-enabled D&D table, the DM can click 棋子盒 at the top of the canvas to open or close the drawer independently of the sidebar. Create an NPC from the bestiary or by hand. Drag a seated piece onto the map or select it and click a cell. Moving an existing piece never creates a copy.

Click 外观 next to an NPC to pick a slime, wolf, pixie or skeleton, apply a look from the platform generator, or upload a static PNG. Save the selected look to update the piece at this table without changing character stats.

- The source file limit is 2 MB (2,000,000 bytes). A single 64×64 frame repeats for every direction and turns sideways when downed.
- A full sheet uses 32, 48 or 64 px frames. Its three columns are step, idle, step. Rows face down, left, right and up. The optional fifth row holds only the downed frame in the middle. Web submits a normalized sheet. The server separately validates the PNG and limits `sprite` to 420,000 characters including the prefix.

With the matching module, the drawer also lets you use your own same-edition quick NPC as a template. The new card has its own health and charges. Select a visible target for a turn action in the encounter panel or on the board. Area previews include only eligible visible participants. The server checks sight and range again when the player acts.

The D&D 1.12 encounter panel includes optional host controls. Pause before adjusting a participant, calling reinforcements, binding an NPC as a summon or changing its tactics. Expired summons pause play until the host dismisses them or releases the binding. In manual mode, a configured monster can use a legendary or lair action during another participant’s turn. Experience records are private to the host; writing loot into a permanent backpack requires the owner’s explicit confirmation.

## Token catalog

The workspace sidebar opens the map editor (地图编辑器, the same editor as `/tactical-map.html`, in the workspace's theme, with the project kept in the browser) and the token catalog (沙盘棋子目录). The catalog keeps each account's own tokens: up to 50 made with the generator and up to 10 uploaded sheets, counted apart. Every token previews all its frames and walks in each direction. Clients use `tokens.library-v1` (`/api/v1/tokens`); see the [API change log](api-changelog.md#1220--2026-12-14--token-catalog).

## Client protocol

Check `tables.tactical-v1` in `GET /api/v1/protocol` and `tables.features.tacticalMap` on a running module in `GET /api/v1/modules`. Hosts and participants access `/api/v1/tables/{id}/tactical`. `GET` returns the caller's view. `POST` accepts `{version, action}` and returns the updated caller's view. A host at version 7 can advance a round with `{"version":7,"action":{"op":"round"}}`.

`version` protects tactical writes. On `409 TACTICAL_VERSION` refetch and confirm before retrying. Sheets, table state and permissions can change independently. Join the table channel and refetch on `table:tactical` (only `module` and `tableId`), reconnect and seat changes. Discard old views on account or table changes and loss of access. The row-major `fog` array uses 0 for unknown, 1 for explored and 2 for visible. Never send a host view to players. A pawn's `from` is the cell its last grid move set out from: if you last showed the pawn there, draw the walk, and draw any other change of place (a portal, a group transfer, a deploy) as a jump. Players get `from` on other tokens only while that cell is in their sight.

Publish 1–32 scenes, up to 256 cells per side. Web slices backgrounds and custom atlases into PNG fragments. `underlay` and `pictures` are filtered per viewer. Encoded images are limited to 10 MB in Web, writes to 12 MiB, stored state including exploration to 32 MiB and compressed data to 14 MiB. Reduce cell count or image detail for large projects.

See [OpenAPI](../contracts/openapi-v1.json) for actions and fields. The [independent client check](../scripts/verify-tactical.mjs) targets a local preview with Generic Troupe, registration and peer hosting enabled. It creates test accounts and a private table, ends the table and logs out. Test records remain in the preview.

### Pawn looks

A pawn's `sprite` says what it looks like. Draw your plain token when it is absent or of a form you do not know, and keep the value as it is when you save or publish the map again.

| `sprite` | Look |
| --- | --- |
| `elf.png`, `skeleton.png` | A built-in figure |
| `lpc1:…`, `mini1:…` | A recipe of the character generator |
| `pack1:agencyos-64px:…` | A recipe for the built-in pack AgencyOS-64px (1.26.0, `tables.pack-pawns-v1`) |
| `data:image/png;base64,…` | A finished sheet, `96×160` or `192×320`, sent with `design` |

The pack's recipe is `pack1:agencyos-64px:{body type}:{parts}[:{colours}]`, for example `pack1:agencyos-64px:标准:body1.top3.hair4.hat1:.2c5aa8.b04a5a...`:

- The body type is a folder under `parts/` in the pack. A part is a slot and its number: `hair4` is `hair_p04.png`. Parts are joined with dots and each slot occurs once at most. `body` is required. A slot that is not named stays empty.
- The colours are six values joined with dots: skin, hair, clothes, trim, cloak and accessories, each as six lower-case hex digits. An empty value keeps the artist's colour. When all six are empty, leave `:{colours}` out.
- Download the art from `GET /character-packs/agencyos-64px`. [sheet.ts](../apps/web/src/platform/character-packs/sheet.ts) shows the order of the layers, the colour masks and the hair under a hat. Leave out a part that your copy of the pack does not have.
- The text is 160 characters long at most and never changes its meaning. The parts it names stay in later versions of the pack.
- The server refuses recipes for other packs with `409 TACTICAL_RULE`, since those can be removed or replaced, or exist in one browser only.

## Table events

With `tables.tactical-setup-v1`, a recruiting table’s host can install scenes, slots, events and variables together using `PUT /api/v1/tables/{id}/tactical-setup`. Send the map `version`, event `revision`, `bindings` (`slotId` and `cardId` pairs) and either `setup` or a current-chapter `resourceId`, never both. On a conflict, reload both views and confirm before retrying. Portable setups exclude account-specific controls, private cells and module `action` steps. Scene-only publishing remains separate. See [scenario resources](scenario-resources.md).

Check `tables.tactical-events-v1` in `GET /api/v1/protocol`. A host configures events through `PUT /api/v1/tables/{id}/tactical-events` and variables through the separate `GET/PUT /api/v1/tables/{id}/tactical-variables` routes during recruitment. Both interfaces share a `revision` and CAS-protected table event document. Configuration locks after an event first triggers. Each table initializes runtime values from each definition's `initialValue`, so tables using the same scenario keep independent variables and event progress.

Variables have global and map scopes. Global values persist across scenes, while map values are stored per `scene`. Supported types are `int`, `float`, `double`, `string`, and `boolean`. Assignments, arithmetic updates, and boolean toggles are checked against the declared type. Read-only built-ins are `round`, which reads the tactical-map round, and `current_time`, an ISO timestamp calculated by the server using the table's `utcOffsetMinutes`, including negative offsets. Player responses omit variable definitions and values. Only the host can read the variable routes.

An event has a stable `id`, `title`, `audience`, `triggers`, and ordered `steps`. Optional `lockMovement: true` blocks non-host player movement (`movementLocked: true` in `TacticalView`) while the event is running and releases automatically upon completion or skip. Trigger types are `manual`, `teleport`, `enter_scene` (`scene`, fires when a player-controlled token enters the scene), `enter_zone` (`scene`, `x`, `y`, `radius`), and `round`. `round` counts tactical-map rounds, independent of a rules module's combat rounds. Steps may contain nested `condition` nodes with stable branch IDs and condition expressions. The engine selects the first true branch in order, with an optional `else`. Conditions support `all`, `any`, `not`, `players_in_scene`, and typed variable comparisons. Nesting is limited to 8 levels and 256 step nodes per event. Configuration validation reports missing scene or variable references and incompatible assignments with the event step path. Give mutually exclusive trigger outcomes the same `branchGroup`; the first server-committed trigger selects the branch.

Use `presentation` steps for text, `wait` steps (`durationMs` 50–30,000 ms) for explicit pacing, `tactical_action` steps for platform map actions (`move` with optional `speed` 0.25–4, `manage`, `portal`, `transfer`, `cell`, `weather` with optional `durationMs` 50–5,000 ms for white fade-in/out flashes, `emotion` with optional `jump: true` hop animation, and `face`), variable steps for platform-persisted values, and `action` steps for other real state changes. When a `tactical_action` `move` changes a token's position, the platform automatically computes the grid walk duration (scaled by `speed`) and persists `waitUntil` so the next step waits until the client walk animation completes; `skip` and `preview` bypass both `wait` steps and move-animation waits while still settling all real state changes. Variable changes and the execution cursor commit atomically. The optional `tables.tacticalEventAction(instance, table, action)` hook receives `eventId`, `stepId`, `action`, `payload`, and a stable table-scoped `idempotencyKey`. The handler must durably deduplicate that key together with its rule-state change before returning. The platform retries pending actions after a restart. Modules own adjudication and character-sheet writes.

For a dark vignette that fades away, use `weather` with `effect: "fade"` and optional `durationMs` (50–5,000 ms). Use `wait` for a separate pause before the next step. See the [two-player jail setup](scenario-resources.md) and the [Victorian Study Cutscene](../examples/tactical-events/victorian-study-cutscene/README.md).

`POST /api/v1/tables/{id}/tactical-events/preview` applies a proposed tactical action and evaluates its triggers on an in-memory copy. It never persists or invokes the module action hook. During an active table, the host may manually trigger a `manual` condition at `/tactical-events/{eventId}/trigger` and pause, resume, advance, or skip through `/tactical-events/{eventId}/control`. Skipping marks presentation steps skipped and continues pending action steps in order.

Each event runs at most once per table, even with multiple triggers. Read `GET /api/v1/tables/{id}/tactical-events` on reconnect and after `table:tactical`. The host receives definitions and progress. Players receive dialogue only in `currentStep`; never replay completed or skipped lines. The server fixes the audience at trigger time and rechecks membership on read. `scene`, `faction` and `witnesses` require a visible token controlled by the viewer in that scene. Witnesses must also see the target cell when triggered, so transfer the party before triggering a destination scene’s dialogue. Pushes carry only the table invalidation marker, never text or definitions.
