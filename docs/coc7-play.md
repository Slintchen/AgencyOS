# CoC7 play and combat API

**English** | [简体中文](coc7-play.zh-CN.md)

Contract **1.60.0**, CoC7 **1.25.0**, minimum client contract **1.0.0**. Official and third-party clients share `/api/v1`. Discover `coc7.custom-dice`, `coc7.luck`, `coc7.retract`, `coc7.combat-v1`, `coc7.npc-speech` through `/protocol`. [OpenAPI](../contracts/openapi-v1.json) defines every request and response field.

With `coc7.dice-bridge-v1`, the Keeper can switch [external bots](../examples/modules/dice-chat/DICE-BRIDGE-README.md) at the table. Standalone Dice! can use the active player’s approved investigator values for checks such as `.ra 侦查`. Bot-side `.st` changes never update the investigator on the platform.

<a id="copy-enrollment"></a>

## Join with the original card or a copy

Joining uses the original by default. With `coc7.copy-enrollment-v1`, choose a copy to keep this investigation's changes separate. The copy is yours, needs fresh review and survives withdrawal. Changes never flow back to the original. The server tries to copy the portrait; upload it again if missing. If the result is unclear, [retry the same request](api-compatibility.md#1540), not a new enrollment.

<a id="studio"></a>

## Start an investigation with an optional edition

With `coc7.scenario-rules-v1`, [Studio adaptations](client-development.md#studio-rules) for `7e` and for an omitted edition are separate choices. Only the keeper sees the selected edition's check and character notes in the handbook. These notes do not change narration, NPCs or dice.

**Recruit, review, start play, roll dice and enter combat without Studio as before.** [Publishing a private snapshot](studio.md#publish-a-private-snapshot) only freezes an edition. Binding it uses the CoC7 investigation itself, never a second generic table. Selection does not start play, narrate text or install a map. The keeper decides how the story unfolds.

1. Check [Studio support](client-development.md#scenario-studio), `coc7.scenario-studio-v1` and `studio.launch: "module"`. Select your edition using `GET /scenario-studio/releases?module=coc7`. Send the **release** ID as `scenarioReleaseId`, a fresh UUID `operationId` and the usual recruitment fields to `POST /coc7/scenarios`. Malformed IDs or a missing operation ID when binding return `400 VALIDATION_ERROR`. An unknown release or one belonging to a different author or module returns `404 STUDIO_NOT_FOUND`. Neither opens a table or uses a grant. Write the public notice separately; keep host secrets out of it.
2. If the connection drops, **resubmit the unchanged form, edition and original password**. The open form retains the operation ID only in memory. If you closed it, check existing investigations before starting another. An identical retry recovers the table even after spending the last grant. Use a new ID for changed input or another investigation. See [compatibility and retries](api-compatibility.md#1520).
3. With `hasScenario: true`, use the investigation ID in `GET /tables/{id}/scenario`. During recruitment and play the current keeper, including a successor, can read this table's release with host secrets but without `mapEffects`. This does not grant access to the author's drafts or private history. After play starts, seated players expand 本章见闻 for the current public text and public resource descriptions. Observing GMs, withdrawn and dismissed players have no chapter access. A table closed before play never opens to players. Once sealed, even the keeper receives only the final public chapter and progress version, not `release`.
4. Each table's [chapter progress](scenario-resources.md#freeze-bind-and-read) starts at version 0, separate from recruitment edits. Editing recruitment never switches the edition; start another investigation to use a different one. On Studio servers without `coc7.studio-handbook-v1`, keepers retain the read-only 当前章节 panel. A reading failure does not interrupt spoken narration or free rolls.

<a id="handbook"></a>

## Keeper handbook: preview, change chapters and share clues

After play starts, the current keeper expands 主持手册 in the room. The header identifies the pinned edition and the table's live chapter. Player-visible material and keeper notes are separate. **Previewing never changes progress. Changing chapters never narrates, creates NPCs, issues clues or switches maps.**

1. **Look ahead.** Browse the chapter menu (章节目录 · 仅预览), previous or next chapter (上一章 / 下一章), or a branch (预览分支). 返回当前章 just leaves the preview. To reveal the new chapter's public material, choose 切换到此章 → 确认切章. Use the same steps to go back to an earlier chapter. Cancelling writes nothing. If another client moves first or the response is lost, check live progress before choosing again.
2. **Narrate to everyone.** In the live chapter, choose 预览朗读 → 确认全桌朗读. This posts the uneditable public text (descriptions, dialogue and choice labels) verbatim as one table-wide chat message, regardless of scene channel. It does not include keeper notes, branch destinations or resource descriptions. Observers can see it and it can be exported with chat. Blank text or more than 6,000 characters is refused, never clipped or split.
3. **Reuse a table NPC.** Expand 人物 · *name*, select and confirm 关联本桌 NPC, or choose 创建本桌 NPC → 确认创建并关联. Creation prefills only the editable name. The description starts empty; **the manuscript entry is never copied**. Observing GMs may see ordinary NPC records, so keep secrets out of both fields. Edit skills, equipment and HP in the NPC record. The same character keeps that record and any injuries across chapters, independently of other tables.
4. **Issue a clue.** Under 发放线索, choose a chapter clue and either 指定玩家 (1–30 seated players) or 全桌 (the table). Use 预览发放 to check the full name, description and recipients, then 确认发放. Ticking every player still counts as private. 已获线索 retains a separate snapshot for each delivery across chapters. The keeper sees all; players open 本章见闻 to see only their own. Even a table delivery is for the original seats. Leaving, switching cards or filling a vacancy does not transfer old clues.
5. **Make a separate board copy.** Delivery itself never posts to chat, whispers or the board, nor does it appear in spectator views, live exports or offline snapshots. Private deliveries cannot be pinned. For a table delivery still referenced by the live chapter, choose 预览上板 → 确认上板 on servers supporting insert-only board objects. The shared card is editable and visible to spectators. You cannot take back what they saw. The title must fit one line of up to 80 characters and the body up to 1,000. An invalid card or full board leaves the clue intact; nothing is truncated. Existing cards are never overwritten, deleted or cleared ones never restored. On timeout, check the board rather than resending.

For example, to show a letter only to Alice, keep it out of the chapter's public resources and issue it to Alice. A private delivery cannot hide a description already public in the edition. To share it later, issue it separately to the table, then decide whether to pin it.

If narration, delivery or an NPC link is unconfirmed, check chat, 已获线索 or the NPC record before selecting 按原请求重试. Clearing the local reminder (已核对，清除待确认项) does not undo a committed action. See [client requests, errors and retries](client-development.md#coc7-handbook).

## Investigation map and channels

The [investigation map](tactical-map.md#coc7-investigation-map) is available per scenario via `tables.tactical-v1` in contract `1.21.0`. Use the same scenario ID.

**Switch maps from the handbook.** During active play outside combat, the current keeper can select a map with a template in the live chapter or return to the table's original manual map. Preview the destination and running cutscenes. Bind player slots on first use; on return, repair only missing bindings. Confirm separately from changing chapters. If the result is unclear, [reload the choices](client-development.md#chapter-maps) before trying again.

Map state is separate for each table, edition, chapter and resource. Leaving a map pauses its running cutscenes; resume them manually on return. Scene messages stay with their map, even when scene names match.

Once the KP turns on [scene channels](tactical-map.md#scene-channels) (contract `1.25.0`), `/messages`, `/rolls`, `/dice` and NPC rolls accept an optional `scene` or `faction` in the body, and `/images` in the query. `/combat/start` accepts only `scene`. Without either they address the whole table. Whispers take none.

<a id="studio-suggestions"></a>

## Rule suggestions and the sealed recap

With `coc7.studio-suggestions-v1`, an [effect linked in Studio](studio.md#map-effects) becomes a suggestion only when its step actually runs on the chapter map. The keeper can ignore it, change the ruling or leave it for later without blocking chat or combat. Check each investigator separately. Targets default to witnesses at trigger time. A player slot can name an item or status recipient directly, but a sanity check still requires a witness. The server rechecks the seat before applying a ruling. If there is no eligible target, only the keeper gets a reminder, never the entire table.

- **Sanity:** invite the investigator first. The invitation neither rolls nor spends SAN. Have them make a sanity check or link an eligible existing roll, then confirm the actual loss. The author's success and failure notes are not dice commands.
- **Status:** check consciousness and major wound separately. A downed pawn does not change the sheet. A ruling leaves HP unchanged and cannot override combat controls.
- **Item:** check the name, quantity and recipient. A full backpack leaves the award pending until there is a free slot. If a response is lost, [retry the original action](client-development.md#studio-suggestions) rather than awarding it manually.

**Completed investigations are visible only to the final keeper and players seated at closure**, even without Studio. A platform GM who only observed cannot reopen or download them. Pending suggestions expire without applying any effects. With `coc7.studio-recap-v1`, expand 结团复盘 · 只读 in the sealed room to review delivered clues and applied rulings. The keeper can review the table's records; a player sees only their own original account/card pair, even for table-wide clues. TXT and ZIP include the same filtered recap, not the project, hidden maps or unresolved suggestions. Starting another investigation from the same release does not carry over this history.

<a id="table-music"></a>

## Table music

The default panel is 调查背景音乐 when available. On a [server with table music enabled](client-development.md#table-music), look for **桌内配乐** after play starts. Only the current keeper and seated players see it. Sealed investigations show a read-only summary.

- **Keeper:** choose 展开歌单. Depending on the [enabled sources](music-library.md#english), enter a library reference such as `library:10001`, or use 网易云音乐 to search or preview a song or public playlist by ID or link. Check tracks and press 添加所选. Neither source needs a NetEase Cookie. The shared queue holds 30 tracks. Select a track and press 播放本桌配乐. If a write is unconfirmed, use 按原请求重试.
- **Everyone, including the keeper:** 本桌播放中 describes the table, not your speakers. Choose 加入聆听 and check 本机. If the browser blocks playback, choose 点击恢复播放. Volume and 退出聆听 affect only this device. Each listener needs permission; NetEase group playback is unverified.
- **Account owner:** in 个人资料 → 音乐账号, confirm removal to revoke that account's links across all tables, even if you no longer host. A legacy login can only be cleared here. This panel does not connect new accounts.

## Quick reference

Open **速查表** from the module sidebar, the room's **规则与裁定** tools or the mobile dossier. Lookups are local: they never roll dice, send messages or change a sheet.

- **疯狂速查表**: select a rolled 1D10 result to compare immediate and summary bouts side by side (stacked on phones). Select **全部** for all ten rows. The keeper records decisions separately in **理智与疯狂**.
- **信誉速查表**: choose 1920s or modern dollars and enter Credit Rating (CR, 0–99) to see cash, other assets and spending level. Use the sheet's custom table for other eras or currencies.

## Clear display

Turn on **夜间模式** (night mode) in the sidebar for dark paper and warm, light text in rooms, whispers, dialogs and the detached map. It defaults to off and is remembered in this browser, independently of the hall theme and weathering switch.

In the CoC7 sidebar, switch off **腐蚀纹理** (weathering) below the rules reference. On mobile, open the top-left menu first. This removes only mould, burnt edges and rust, including in dialogs and the investigation map. The parchment grain, wall texture, chat wallpaper and brass frame stay visible. The switch defaults to on. Its setting is local to this browser, not other players or modules. With storage disabled you can still toggle it for the current page.

## Chases

With `coc7.chase-v1`, use `/api/v1/coc7/scenarios/{id}/chase`. A chase uses a linear track and needs no map. **Everyone at the table sees the route, selected character names, proposals and log**, even with scene channels enabled. Keep hidden identities and private stats out of labels, nodes and notes. A GM observing from outside the table has no access.

1. **Set up the track.** Only this table's keeper can use `GET /options` to read eligible characters, versions and weapons with tracked ammunition (`data.options`). Send `mode`, a finish line `finish` (1–50), `nodes` and 1–24 moving `units` to `POST /start`. Positions run from 0 to the finish line. Place at most one `barrier` or `hazard` per location. Its `at` value marks the location being entered.
2. **Group the participants.** Give each unit its own UUID `id`, `side` (`escape` or `pursue`), `label`, `kind` (`foot`, `vehicle`, `mount`), `position`, `mov`, `dex` and speed check `skill` (`con`, `drive`, `ride`, `pilot`). Use roster keys `investigator:{id}` or `npc:{id}` for `driver` and each member of `passengers`. Each person appears once. A runner leads their own unit with an empty passenger list. Up to 12 passengers can travel with each vehicle or mount without counting as separate moving units.
3. **Stay in sync.** Use `GET` on the chase root and refresh on room events. The root and both writes return `data.chase`, or `null` if no chase exists. Every write takes a UUID `operationId`. For `POST /commands`, also supply `chaseId`, the latest chase `version`, `action` and the fields for that action. Players can only act for their own characters marked `mine`. The keeper can act on their behalf.

**Guided mode (`guided`).** Units normally act in descending DEX order. Only the current unit may move or propose actions. The driver or keeper may check speed with `speed` and `unitId` once per unit or skip the roll. Add 1 to MOV for an extreme or critical success, subtract 1 for a failure or fumble (minimum 1), otherwise keep MOV. The action point limit per round is `max = 1 + speed - minSpeed`, where `minSpeed` is the slowest speed on the track. Remaining points (`actions`) refill at the start of a new round. A car fleeing from position 2 at speed 10 and a truck pursuing from 0 at speed 11 get 1 and 2 points respectively. If a player spends Luck on a separate skill check, the keeper can enter the adjusted speed without spending Luck again.

- **Move.** The driver or keeper sends `move` with `unitId` and `steps`, spending one point per space. If entering position 4 means taking a slippery bend, movement stops at 3. After adjudication, use `bypass: true` to pass the first node. Use `next` to pass the turn. After the last unit a new round begins.
- **Propose an action.** Send `propose` with `unitId`, the acting character's key `actor` and `kind` (`shoot`, `navigate`, `ram`, `intercept`), optionally a target unit `target` and a `note`. A driver spends one point. Each passenger has a separate opportunity once per round. The keeper uses `resolve` with `pendingId` and `accept` to approve or decline. **Approval spends no ammunition and deals no damage.**
- **Apply consequences.** Only the keeper can use `effect`, one character at a time. Refresh `/options` and supply `actor`, the latest `actorVersion` for that character and `damage`. For ammunition alone set damage to 0. To spend ammunition specify both the weapon `slot` and `shots`. The weapon must have a known magazine, enough rounds and no jam. If a passenger hits a pursuer, record ammunition for the shooter and damage for the victim separately, each with the latest chase version and its own operation ID.
- **Override the track.** The keeper can `adjust` position, speed, remaining points or DEX, `add` or `remove` a unit, edit the `route` or start a new `round`. Use `mode` to switch to `narrative` and ignore turn order, points and obstacles without changing who controls each character.

**Start combat at any time.** Catching up or reaching the finish line does not automatically trigger combat. The keeper can select combatants and call `POST /api/v1/coc7/scenarios/{id}/combat/start` without ending the chase, rolling speed or resolving every proposal first. On success the chase status becomes `combat`, pending proposals clear and HP and ammunition already spent carry over exactly once. If combat fails to start, refresh the chase and continue. To return to chat instead, the keeper can use `end` to discard pending proposals and end the chase. Archived chases are read-only.

If a response is lost, retry as the same user with the original operation ID and body to read the current view without rerolling or charging twice. Correct invalid input on `400 COC_CHASE_INPUT`. Hide restricted content on `403 COC_CHASE_FORBIDDEN` or `404 COC_CHASE_NOT_FOUND`. For `409 COC_CHASE_CONFLICT` or `COC_OPERATION_CONFLICT`, refresh and check the outcome before proceeding. Do not automatically retry with a new ID.

## Spells and tomes

With `coc7.mythos-v1`, use the following paths relative to `/api/v1/coc7`. Each write takes a UUID `operationId`. Retry a lost response with the same ID and body, not as a new attempt. The keeper may always adjudicate manually.

- **Personal library.** Only the owner can `GET /characters/{id}/mythos`. Entries are known to the owner, not public. Outside play, `progress` is empty. On an unlocked sheet, `POST` to the same path with `version`, `entryId` and `action` (`save` or `remove`). To save, supply an `entry` with matching `id`, `kind` (`spell` or `tome`) and `name`. Self-entered items await verification. Owners cannot edit or remove verified entries.
- **Table progress.** `GET /scenarios/{id}/mythos` returns `cards` for the keeper or just the caller's sheet. Read `progress` by `entryId` at this table only. Completed investigations return frozen data or an empty list if unavailable. All paths below are relative to `/scenarios/{id}/mythos`.
- **Keeper secrets.** Only this table's keeper may `GET /secrets` or `POST /secrets`. Send `characterId`, `entryId` and the relevant `trueName`, `hiddenCost`, `backlash` or `notes`. No sheet version is needed. Never put these fields in an entry or broadcast them.

For `POST /entries`, `POST /cast` and `POST /study`, include `characterId`, `entryId` and the current sheet `version`. Read the returned `card` and optional `result` before continuing.

1. **Grant or request.** The keeper uses `action: "grant"` and a matching `entry` to grant or verify it. The investigator can `request` a cast without payment or a lock. Either may `cancel` the request, not a payment. The keeper need not wait for a request.
2. **Cast.** The keeper submits `mpSpend`, `hpCost`, `powCost` and `sanCost` (a string such as `"0"` or `"1D6"`). The first attempt defaults to a Hard POW check. The keeper may set `decision` to `roll`, `success` or `failure`. Mastery removes the first-cast check; any opposed check is separate.
   - Replace missing MP with HP 1:1 (`confirmOverflow`) in addition to the spell's own HP cost. With 3 MP and 9 HP, spending 6 MP and no extra HP leaves 0 MP and 6 HP.
   - Spending exactly the remaining HP requires `confirmZero`. The server rejects higher costs even with confirmation. The keeper must revise the actual payment or rule manually.
   - A permanent POW cost requires `confirmPow` and must leave at least 1 POW.
3. **Push a failed cast.** The first attempt remains paid. For one more attempt, use `/cast` with `push: true`, a fresh ID and the new version. Review and pay the costs again. **Even a failed push takes effect and has serious consequences** (`passed: false`, `effective: true`, `severe: true`). It does not grant mastery. The keeper decides the consequences.
4. **Study.** The keeper chooses `stage` (`initial_read` or `full_study`), `gain` and `sanCost`. Mythos cannot exceed 99. An increase from 0 to 5 lowers `sanMax` from 99 to 94. Show actual `sanLoss` separately from `capLoss`, the reduction needed to fit the new maximum. Grant spells separately.

**Temporary NPC casting.** The keeper uses `POST /npc-cast` with `npcId`, the NPC's `version`, `mpSpend`, `hpCost`, `sanCost` and any required overflow or zero-HP confirmation. Fill missing resources in the NPC record first. No library entry or first-cast POW check is required.

On `400 COC_MYTHOS_INPUT`, correct the input. Respect `403 COC_MYTHOS_FORBIDDEN` and `404 COC_MYTHOS_NOT_FOUND`. On `409 COC_MYTHOS_CONFLICT` or `COC_OPERATION_CONFLICT`, reload the permitted view and reconcile before submitting another charge.

## Sanity and experience (1.47.0)

These optional sidebar tools do not replace free checks, manual adjustments or individual advancement. Paths below are relative to `/api/v1/coc7/scenarios/{id}` unless noted. Completed investigations use only their own snapshots, never today's sheets as a fallback.

- `coc7.sanity-v1`: `GET /sanity` shows your state or, for the keeper, the table's. `POST /sanity/prompts` does not spend SAN. The keeper confirms losses via `/sanity/settle` or `/whispers/{peerId}/sanity/settle` for private checks. Keep secrets out of public notes. Use `/characters/{cid}/madness` to manage bouts and `/characters/{cid}/reality-check` for reality checks. A condition does not take controls away from a player.
- `coc7.experience-v1`: `GET /experience` lists sources. The keeper can confirm, add or revoke marks via `PATCH /api/v1/coc7/characters/{id}/experience-marks`. Spending luck invalidates only the matching source, not other sources for the same skill.
- Batch growth results go to the keeper and the relevant investigator by whisper. The rolls are private even when the original skill check was public.
- The keeper advances this table's day via `POST /sanity/new-day` or resolves selected cards and skills via `POST /intermission/growth`. On a lost response retry the original `operationId` and body. Recover unfinished batches with `GET /intermission`. On a version conflict review the latest sheets and send a new ID, `resumeOf` and the conflicting card versions, not the successful cards.

## Opposed sessions and pushing a roll

Both tools are optional. You can still roll freely, link existing rolls, talk or start combat while someone is deciding. All paths below are relative to `/api/v1/coc7/scenarios/{id}`. Use a fresh UUID `operationId` per action. Retry a lost response with the identical ID and body.

- `coc7.opposed-rolls-v1`: use `GET /opposed` to refresh, `POST /opposed` to start with a title and two sides (`first`, `second`). Send commands with the current `version` to `POST /opposed/{opId}/commands`. Roll for your side, optionally spend luck on your eligible public check before confirming, then confirm. Treat hidden values as unknown. A keeper may reveal, break a tie, rule or cancel. Two failures do not force a winner.
- `coc7.push-roll-v1`: the investigator may `request` another attempt on an eligible failed skill or attribute check via `POST /rolls/{messageId}/push`. For a private exchange with the keeper, prefix this path with `/whispers/{peerId}`. The keeper may `reject` or `approve`, describe consequences and optionally roll immediately (`rollNow`); otherwise the investigator sends `roll` on the same parent. Luck is unavailable during approval or after a pushed roll. A pushed result cannot be pushed or adjusted with luck. Consequences are not applied automatically. Backpack changes are announced to the table: keep private reasons out of them.

## Linking existing rolls

An investigator rolls STR to grab a gun. The keeper rolls a single D100 for the guard. They can simply narrate the result or start combat. To record a ruling instead, the active table's keeper can link two public rolls in the same channel: non-combat skill or attribute checks and unmodified single D100s. A temporary target for a D100 stays local. Leave it blank for no comparison. Two failures never force a reroll. Closing the panel publishes nothing.

Discover `coc7.opposed-links-v1` (contract `1.45.0`) before using `POST /api/v1/coc7/scenarios/{id}/opposed-links`. Send a UUID `operationId`, `first` and `second` (each with the original `messageId` and current `value`), `outcome` (`first`, `second`, `unchanged`, `setback` or `custom`) and an optional public `note` (up to 500 characters). Do not send targets or a channel. Creation (`201`) and identical retries (`200`) return the same system message in the original channel. On a changed value, pending luck spend or expanded audience, refresh and review rather than automatically retrying with a new ID. The ruling records the values at the time without rerolling, locking rolls, changing resources or starting combat.

## Investigation lifecycle

Paths are relative to `/api/v1/coc7`. Discover each capability independently from contract `1.44.0` onward.

- **Resubmission** (`coc7.enrollment-v1`): during recruitment, the player whose card was returned can `POST /scenarios/{id}/resubmit` with scenario `version`, seated `characterId`, `cardVersion` and the revised full `profile`. The player keeps the seat with a new independently owned card pending review. It inherits growth and resources, not the portrait. Further growth at this table goes to the copy, not the original or other tables.
- **Vacating a seat**: during recruitment, this KP can `POST /scenarios/{id}/dismiss` with `{version,userId,characterId}`. Players should pass `{version,characterId}` to `POST /scenarios/{id}/leave`; older clients can still omit the body. Neither deletes a card. On conflict, reload and confirm the roster rather than retrying with a new version.
- **Completion** (`coc7.snapshots-v1`): for a completed investigation, `scenario.snapshotStatus=frozen` in `GET /scenarios/{id}/room` means `characters` contains frozen sheets under room permissions. Ordinary players see only their own. `unavailable` means no historical sheets and an empty list. Never treat a live sheet as historical when the field is absent.
- **Offline records** (`coc7.archive-v1`): `GET /scenarios/{id}/archive` returns a ZIP. Extract it, open `index.html` alongside `images/`, and check `missing.txt` for unavailable attachments. Channel permissions apply. No whispers during play; after completion the KP exports all whispers and players only their conversations. The lightweight `/export` remains available.
- **History** (`coc7.history-v1`): `GET /characters/page` and `GET /scenarios/page` return `{items,nextCursor}` inside `data`, newest first by creation time then ID. `limit` defaults to 30 (maximum 100); `q` matches a name or title, owner or KP name, or exact ID. Keep filters fixed and pass `nextCursor` unchanged as `cursor` until it is `null`. Both support `scope=all|mine`. Pass `scenarioId` for enrollment to list only your eligible cards, even as a platform GM. Scenarios also support `scope=keeper|player` and `status=recruiting|active|completed`.
- **Dashboard** (`coc7.statistics-v1`): `GET /statistics` counts owned `characters`, started investigations as KP (`hosted`) or player (`played`), and current player seats in recruitment (`enrolled`). `active` and `completed` cover both roles. `recent` shows up to six seats including recruitment, newest first by creation time and ID. Withdrawn or dismissed applications and observer or management access alone do not count.

On reconnect, follow `before` from the latest page back to the last confirmed message before merging. Keep channel filters fixed, deduplicate by ID and use `/messages/updates` for recalls and Luck changes to loaded history.

## Dice, speech and recall

Paths below are relative to `/api/v1/coc7/scenarios/{id}`. Bearer authentication and room membership are required. Writes require an active investigation. Generate a UUID `operationId` and retain the exact body and ID after an uncertain response; never silently reroll or debit using a new ID. Reusing an ID with different content returns 409; a replay may return the current projection.

| Method/path | Body and behavior |
| --- | --- |
| POST `/dice` | `{operationId,count,sides,purpose}`; 1–100 dice, D2–D1000. A `CocMessage` with `roll.kind=custom`, ordered `results` and `total`. First response 201, replay 200. |
| POST `/rolls/{messageId}/luck` | `{operationId,amount}`; spend the acting player's own investigator Luck 1:1 to reduce a skill, attribute or weapon check. Returns the changed message. |
| POST `/messages/{messageId}/retract` | `{operationId}`; recall own text/image, or public text/image as this scenario's KP. Keeps the ID and time with a placeholder. The image endpoint subsequently returns 404. |
| POST `/messages/updates` | `{ids:[UUID...]}`, at most 500; read-only lookup returning `{items:[CocMessage...]}` for changed known messages, including older history. |
| POST `/messages` | Existing body accepts optional `npcId`; only this KP may speak as an NPC belonging to this scenario. Players use character names; account IDs remain the authority. |
| POST `/images?npcId=UUID` | Existing multipart image upload accepts the same optional NPC identity. |

Prefix the first four paths with `/whispers/{peerId}` for a private conversation; responses use `Whisper`. Only its two participants can read it, including mutation lookups. KP cannot read third-party conversations through these APIs, but may recall either participant's text in a conversation they join. Luck notices stay private. After completion, KP exports all whispers; players export only their own. Recalled originals and image bytes are excluded from ordinary APIs and exports.

Luck cannot affect SAN, Luck, damage or pushed rolls, manufacture a 01 critical, or change a natural fumble or firearm malfunction. Submit one complete Luck adjustment per check. `roll.luck={operationId,amount,originalValue}` preserves the evidence; `growthEligible=false`. `tens/units/candidates` describe the original roll and must not overwrite the adjusted `value`. Combat Luck must precede that investigator's confirmation. It does not restore growth eligibility.

## Combat state machine

1. KP reads `GET /combat/options`. Incomplete actors return `eligible=false` and a reason. DEX, CON, HP/max, weapon chance and executable damage must be present.
2. KP posts `/combat/start`: `{operationId,mode,members,opening?,scene?}`. Each member has `{kind:investigator|npc,id,side,weapon,readyFirearm,attacks,armor?,defense,ammo}` with `ammo=[{slot,rounds,reserve}]`. Different sides are enemies. A new single-capacity firearm defaults to a full magazine and no reserve; KP must review this. See [firearms and maneuvers](#firearms-and-maneuvers) for multiple capacities and NPC build. Ammunition and malfunction persist on the source card. One active fight per scenario; one actor cannot fight concurrently in multiple rooms.
3. Members read `GET /combat` returning `{combat:null|Combat}`. A fight started in a scene reads `null` for players who are neither there nor in it. `combatId` identifies this fight; every state change increases `version`. Detailed weapons and defense skills are visible only to the owner and KP.
4. Post `/combat/commands` with `{operationId,combatId,version,action,...}`. On `COC_COMBAT_STALE`, refresh and reconcile the original receipt. Do not automatically replace an unknown command's ID/version.

| action | Parameters and authority |
| --- | --- |
| `attack` | Current actor's owner or KP; `target=investigator:UUID|npc:UUID`, weapon slot, `range=base|long|extreme|point_blank`, `bonus=-2..2`. A single shot spends one round before resolution. |
| `respond` | Defender's owner or KP; `defense=dodge|fight_back|dive|none`, optional counterattack weapon slot. Melee also supports `maneuver` with advanced combat. For guns, use `dive` or `none`. |
| `confirm` | Each side confirms its own result; KP may confirm both. This resolves ordinary attacks, not volleys. Diving forfeits the next attack. |
| `reload` | Current owner or KP; weapon slot, fills from finite reserve and consumes the action. |
| `aid` | Current owner or KP; any living combatant below maximum HP on any side, default self. One attempt per wound; success restores 1 HP only when HP is positive. The KP rules on fumbles and stabilization. |
| `medicine` | Current owner or KP; same targets as `aid`. Rolls the acting character's Medicine and ends the turn without using the First Aid attempt. Duration and effects are KP rulings; no automatic HP or condition change. |
| `pass` | Current owner or KP; optional reason, ends the action. |
| `mode` / `next` / `end` | KP only; switch mode, advance (optional `reason` as action log) or resume automation, end combat. Resolve or hand off pending attacks first. |
| `adjust` | KP only, even during defense or confirmation. Send `target`, a nonempty `reason` visible in the combat channel and changed fields only in `changes`. |
| `condition` | KP; target, normal/unconscious/dying/dead, mandatory reason. |
| `repair` | KP; target, optional weapon slot, mandatory reason; records a ruling that a firearm malfunction was cleared. |

With `coc7.combat-console-v1`, choose at start or switch during combat:

- `manual` (assisted): the KP controls NPCs, the system resolves actions. Taking over from `auto` preserves pending attacks and dice but returns NPC confirmation to the KP.
- `narrative`: use `GET /combat/options?mode=narrative` to include actors without a rollable weapon. Chat and free dice remain available. Only the KP controls combat; no automatic rolls, damage, NPC turns or victory. Warn before handing off an unresolved attack: this closes combat Luck and drops pending settlement without refunding prior costs or moving the turn. Switching back restores normal victory checks, not the old attack.
- `adjust` writes `hp`, NPC-only `hpMax`, `condition` and `major` to the source. HP and condition are separate rulings. `armor`, `dex`, `dodge` and `attacks` last only this fight; DEX affects the next ordering. Adjusting pauses `auto` but leaves pending attacks intact. Use `next` to resume.

Cross-side First Aid and Medicine require `coc7.combat-treatment-v1`. Medicine rolls, First Aid fumbles and successful First Aid at zero HP pause automatic NPC turns. The KP can set a condition with a reason before resuming with `next`. Autonomous NPCs still use First Aid only on themselves.

DEX descends, ready firearms gain +50; ties compare the selected combat skill, then KP's member-list order. Optional `opening={attacker,target,awareness:aware|unaware,advantage:bonus|automatic}` records a KP-adjudicated surprise. An unaware target cannot defend. KP may grant automatic melee success excluding fumbles; guns still roll. The surprising actor moves last in the first normal round.

`pending.phase=response` waits for defense. It then becomes `luck`, with available rolls open for adjustment and confirmation. An investigator diving for cover confirms that roll before the attack roll appears. Dodge ties favor the defender; fight-back ties favor the initiating attacker; two failures do no damage. Subsequent melee defenses apply outnumbering bonuses; KP sets monster attacks per round. Successful diving applies a firearm penalty die. Damage uses success level, impaling and armor and produces a damage/HP record.

### Firearms and maneuvers

With `coc7.advanced-combat-v1`, use the same start and command requests. These tools are optional. The keeper can still rule manually; autonomous NPCs do not initiate volleys or maneuvers.

- **Deployment and range.** On `/combat/start`, supply an NPC's `build` if known. Investigators use their sheets. For a slot with `capacities`, select `capacity` from that list and enter actual `rounds` and `reserve` in the member's `ammo`. Leaving it unconfirmed makes only that slot manual; do not pick the largest or refill by default. For `segments`, `attack` requires a zero-based `segment` alongside the usual `range`: `segment: 1` selects `2D6` from `4D6/2D6/1D6`. The keeper chooses the band; the client must not infer it from distance.
- **Tactics.** `action: "aim"` records an enemy `target` and a `reason` and consumes the action. `tactics` tags (`aim`, `quick_reload`, `cover`, `prone`, `build`, `melee`) are reminders, not automatic modifiers. Use `reload` to move ammunition. The keeper decides conflicting modifiers and any friendly fire.
- **Plan a volley.** On `attack`, explicitly choose `fireMode` and `shots` (1–100, no more than loaded). Default `groupSize` is 1 for `rapid`, 3 for `burst` and `max(3, floor(skill / 10))` for `full_auto`. Override it for at most 20 groups. Only `progressive: true` adds 0, 1, then 2 penalty dice, capped at 2 for later groups. The keeper checks whether the weapon supports the mode; `rate` alone does not authorize it. A `volleyOnly` slot cannot fire a single shot.
- **Resolve one group at a time.** Once `pending.attackRoll` appears, the keeper can send `action: "volley"` directly. Give players time to spend eligible Luck first. Player confirmation does not resolve the group. Send this group's `fired`, `hits` and optional `impales` (default 0), not running totals: `0 ≤ impales ≤ hits ≤ fired ≤ planned for this group`. Armor applies per hit. Only rounds actually fired are spent. A short group, `stop: true`, `jam: true` or a rolled malfunction ends the sequence. For example, with six shots in groups of three, confirming three rounds and then just one spends four, not six. Read `pending.groupIndex` (zero-based) and cumulative `pending.fired` from the returned combat before proceeding.
- **Fighting maneuvers.** Send `action: "maneuver"` with a melee slot, `target` and `intent`: `knockdown`, `restrain`, `disarm`, `advantage` or `custom` (requires `reason`). A defender can counter with `respond` and `defense: "maneuver"`. Subtract the acting character's build from the opponent's: zero or less adds no penalty, 1 or 2 adds that many penalty dice. At 3 or more, or if either build is unknown, `409 COC_MANEUVER_BUILD` leaves the ruling to the keeper. Winning a maneuver does not inflict ordinary weapon damage, remove equipment or transfer ownership. The keeper narrates the outcome.

### NPC automation and lines (1.19.0)

`tables.features.autoCombat` controls auto mode; manual combat remains available. This is **CoC7-specific automation**, not an additional book rule or a policy supplied to other modules. The platform only bounds the loop and helps resolve dialogue.

- NPCs rotate across eligible opposing sides in deployment order, then prefer lower current HP within the chosen side. Allies and incapacitated actors are excluded. A Keeper-designated surprise target takes precedence.
- In auto mode with participating investigators, combat ends when all of them are incapacitated even if multiple NPC sides remain. This extra condition does not apply to NPC-only or manual encounters. Pending responses or confirmations resolve first. Each request advances up to 40 steps before the Keeper resumes it.
- With `coc7.npc-combat-lines-v1`, the Keeper can edit five lines per NPC or select a preset from `GET /modules` → `npcLinePresets`. `combatLines` is optional on `POST /npcs` and `PATCH /npcs/{npcId}`. Omitting the object on edit preserves it; supplying it replaces it. Each line allows 200 characters. Missing cues use the first preset; an empty string silences that cue. Combat snapshots the lines at start; changes apply next encounter.
- `opening`, `halfHp` (first crossing to half HP or less), and `down` (first incapacitation) trigger at most once per encounter. Direct incapacitation triggers only `down`. `heal` and `attack` trigger on each attempt. Only triggered text is posted, as an NPC speech bubble in the combat's channel (the whole table unless it was started in a scene); player combat views exclude the configuration.

## Rules and automation boundaries

Based on the user-provided **COC.CORE.121**, indexed in the [source notes](../knowledge-base/coc7/README.md), with official [Combat](https://cthulhuwiki.chaosium.com/rules/combat.html) and [Game System](https://cthulhuwiki.chaosium.com/rules/game-system.html) cross-checks. KP still decides awareness, exact distance, environmental modifiers, special abilities, major-wound CON checks and death/dying care. Bows, thrown weapons, area effects and other `manualOnly` slots require manual rulings. They do not disable other slots or free rolls.

Damage expressions accept dice, integers, DB and 半DB with addition/subtraction, at most six terms and 20D100 per term. No functions, scripts, parentheses or evaluation. Examples: `2D3+DB`, `1D6+2`. Existing free-text NPC descriptions remain editable, but automatic combat requires a parsable expression.

## Updates, errors and verification

CoC uses HTTP polling. On reconnect fetch room, latest messages and combat, then query known message IDs through `/messages/updates` in batches; merge by `updatedAt` to prevent old history replacing Luck/recall changes. No combat history returns null. State changes and chat projections may arrive in separate reads; subsequent polls reconcile them. Conversations and investigation messages remain excluded from offline snapshots.

Typical errors: 403 `COC_KEEPER`, `COC_COMBAT_CONTROL`, `COC_LUCK_OWNER`; 409 `COC_OPERATION_CONFLICT`, `COC_COMBAT_STALE`, `COC_COMBAT_RULE`, `COC_LUCK_RULE`, `COC_LUCK_BALANCE`, `COC_LUCK_USED`, `COC_LUCK_CLOSED`, `COC_LUCK_PENDING`. Format is `{error:{code,message,details?}}`; invalid request bodies return 400. See the full contract for other statuses and codes.

`npm run verify:csharp-client` exercises both systems in an isolated MongoDB using direct C# HTTP: login, cards, joining, chat, completion, custom dice/replay, NPC speech, public/private recall, Luck debit/replay and combat response/confirmation. Server tests additionally cover permissions, image recall, damage grammar, restart recovery and private isolation. Native 0.4.0 adds public/private custom dice, Luck, recall, NPC speech and combat controls: deployment (sides, weapons, ready firearms, armor, NPC attacks/defense, ammo and surprise), attack/respond/confirm, reload/aid/pass and Keeper mode/next/condition/repair/end. Both clients use the same public contract and gate newer controls by server capabilities. Combat conflicts retain the displayed version and original request for explicit reconciliation.
