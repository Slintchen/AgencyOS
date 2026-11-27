# API change log

**English** | [简体中文](api-changelog.zh-CN.md)

## 1.6.0 — 2026-11-27 — Platform dice service (additive)

- New capability `dice.v1`. Dice are now a platform service: a request names dice as `XdN` and the platform returns only the faces and the total, never success or failure. Expressions support `XdN`, `khK` / `klK` (keep the K highest or lowest dice), integer constants and `+` / `-`, for example `6d4`, `1d100`, `1d6+1d4+2`, `2d20kh1`. Limits: at most 100 dice per term, 2 to 1000 sides, at most 10 terms.
- `POST /dice/rolls` with `{expression, tableId, purpose?, visibility}` makes a free roll. It is allowed only at a table the caller plays at or hosts and that has started and not ended; for now `tableId` is a mission id or a scenario id. Whether free rolls are open is up to the table's rules module: Triangle Agency does not allow them (`403 DICE_FREE_ROLLS_DISABLED`); CoC7 allows them during an investigation. `visibility` is `table` (everyone at the table), `hosts` (the GM or keeper) or `private` (only the roller). A CoC7 free roll with `table` visibility also appears in the scenario chat as a roll message in the existing custom-dice shape (`roll.kind` `custom`: count, sides, results, total, expression), so clients that already show custom dice show it unchanged: every face in order, the total and the expression. `CustomDice` gains optional fields for such a roll: `diceRollId`, `terms` (which dice count), `modifier` and `purpose`; `sides` is 0 when the dice differ in size. A free roll is admitted only while the investigation is open, checked in the same write that sealing checks, so none appears after the seal notice. While a rules module is unavailable, the dice routes answer `503` for its tables and records, like that module's own routes. The request has no operation id: do not retry it automatically, or the dice are rolled again.
- `GET /dice/rolls/{id}` returns one record (`DiceRoll`: id, module, tableId, actorId, expression, terms `[{sign, count, sides, keep, faces, kept}]`, modifier, total, purpose, visibility, createdAt, adjustments). The roller can always read it; others only as its visibility allows. A record the caller may not read answers `404 DICE_ROLL_NOT_FOUND`, the same as a missing one.
- Every roll either module makes now goes through the service and is recorded once in the shared `diceRolls` collection: Triangle Agency's standard 6d4, and CoC7's checks (bonus and penalty dice are extra tens d10s chosen by the module), damage, custom dice, growth checks, sanity recovery and attribute generation. Records are never changed. A later change, a Triangle Agency QA spend or a CoC7 Luck spend, is appended as an entry in the record's `adjustments`. Rules checks are still made by the modules on the server; a client cannot choose a result or reroll.
- Existing endpoints answer exactly as before. Faces are still drawn with `crypto.randomInt`, and Triangle Agency rolls keep `algorithm: "crypto.randomInt/standard-6d4"`.
- New errors: `DICE_EXPRESSION` (400), `DICE_TABLE_NOT_FOUND` (404), `DICE_FREE_ROLLS_DISABLED` (403), `DICE_TABLE_NOT_ACTIVE` (409), `DICE_ROLL_NOT_FOUND` (404), and `COC_END_PENDING` (409: sealing found free rolls still being written; retry). Older clients can ignore the new routes.
- A record is written only when the operation that uses the roll takes effect: a module stores the roll with its own write and records it right after, so a replay that loses to the original operation, or a combat step that loses the version check, leaves no record. A roll that has been published is never reported as failed: if its record cannot be written at once, the request still answers with the roll and the record is retried in the background, by a replay of the operation or at the next start. A Luck spend or QA change records the original roll before anything is charged. The id a free roll returns reads back at once, also while its record is still being written. A Luck spend that has started is finished by repeating the same request (same operation id), even after the investigation has been sealed; a new spend after sealing is still refused.
- Web: the CoC7 chat shows a free roll's dice by term, with dice dropped by `kh` / `kl` dimmed. Older Web builds and the Flutter, Android and HarmonyOS clients show it as custom dice.

## 2026-11-27 — Too-large upload errors (compatible)

- Uploads over their size limit now answer an error code of their own instead of the generic `REQUEST_ERROR`: `IMAGE_TOO_LARGE` for `POST /media`, and the new codes `COC_XLSX_TOO_LARGE` for `POST /coc7/imports`, `COC_IMAGE_TOO_LARGE` for `POST /coc7/scenarios/{id}/images` and `COC_NPC_IMAGE_TOO_LARGE` for `POST /coc7/scenarios/{id}/npcs/import-image`. The upload plugin used to reject the file before the route could check its size.
- The three new codes are listed in `contracts/errors-v1.json` with status 413. `COC_XLSX`, `COC_IMAGE` and `COC_NPC_IMAGE` keep their existing statuses and meanings. Clients that don't know a new code still treat it as a failure and show the server's message.
- The HTTP status stays 413, so clients that only look at the status are unaffected. Size limits, endpoints and schemas are unchanged.

## Rate limits per account and rules module (compatible)

- Signed-in requests are now counted per account, with a separate allowance of 180 per minute each for Triangle Agency, CoC7 and the shared platform endpoints (mail, announcements, notifications and so on). `GET /offline/snapshot` counts towards the module named in its `module` parameter. CoC7 polling no longer uses up the Triangle Agency allowance, and players behind one network address no longer share one allowance.
- Anonymous requests are still counted per network address, 180 per minute. Each network address also has a ceiling of 1000 requests per minute. It is checked before the session lookup, so requests with invalid tokens count towards it too.
- Exceeding a limit still returns 429 `REQUEST_ERROR` with `Retry-After`. The error format and the contract are unchanged.

## Electron prototype retirement

The API no longer automatically allows the Electron-specific browser origin `agency://app`. Web calls the same origin, and the standalone WinUI client uses the public HTTP and Socket.IO contracts.

## 1.5.0 — 2026-11-26 — CoC7 investigator portraits (additive)

- New capability `coc7.portrait-v1`. `POST /coc7/characters/{id}/portrait` uploads or replaces a card's portrait (multipart `file`, at most 4 MB, PNG, JPEG, WebP or GIF checked by signature) and returns the card with `201`. `DELETE` on the same path removes it and returns the card. `GET` returns the image bytes with their own media type and `Cache-Control: private, no-store`, or `404 COC_PORTRAIT_NOT_FOUND` when there is none.
- `CocCharacter` gains a required, nullable `portrait` ({id, mimeType, size, updatedAt}). Each upload gets a new `id`, so clients can cache the image by it. Offline snapshots carry this reference but not the image.
- The portrait follows the card's access: only its owner and GMs can read or change it. Changing it does not change the card `version`, so a keeper's approval of the sheet stays valid, and it is allowed while the card is enrolled in a scenario.
- New errors: `COC_PORTRAIT` (no file, or not a supported image), `COC_PORTRAIT_TOO_LARGE` (413), `COC_PORTRAIT_RETRY` (409: the upload took so long that its picture was cleaned up before the card could use it; the card keeps its previous picture and the upload can simply be repeated). Older clients can ignore the field and routes.
- Web: the investigator page shows the portrait in the photo frame, with buttons to upload, change and remove it; photos larger than 1.5 MB or 1600 px are scaled down in the browser first. A new card can choose a portrait before it is saved. The dossier list shows the portraits; cards without one keep the drawn silhouette.

## 1.4.0 — 2026-11-20 — Mail and announcement notifications (additive)

- New capability `notifications.feed-v1`. Each new mail creates one notification per recipient, and each new announcement one per user who had an account when it was published. The sender or author is never notified. Replaying a send or publish with the same operationId does not create duplicates.
- New endpoints: `GET /notifications/pending` returns the caller's notifications not yet shown, oldest first (`limit` 1–50, `{items,total}`). `POST /notifications/delivered` takes `{ids}` and reports them shown; it only affects the caller's own notifications, is idempotent, and returns `{delivered}`. The new `Notification` schema has id, kind (`mail`|`announcement`), sourceId, title, actor, level and createdAt, and no message body.
- New Socket.IO server event `notification:created(Notification)`, sent only to the recipient's own connections, which join automatically on connect. Delivery is at most once: fetch the pending list after every connect and de-duplicate by id.
- Marking a notification shown does not mark mail read or acknowledge an important announcement. Older clients are unaffected and can ignore the new event and endpoints.
- Web: new mail and announcements pop up as red toasts in the bottom-right corner; clicking one opens that mail or announcement. On sign-in, notifications that arrived while offline pop up in order.

## 2026-11-20 — Dashboard intermission time fix (compatible)

- `GET /dashboard` now returns the character's `timeBudget` (the intermission time still available to spend) as `character.timeRemaining`, instead of subtracting `timeSpent` from it. Spending time already lowers `timeBudget`, so the old calculation subtracted spent time twice and the dashboard showed too little. The field and contract are unchanged; the value now matches the API documentation, which describes it as the non-negative balance of intermission time available to spend.

## 1.3.0 — 2026-11-19 — CoC7 multi-template Excel import (additive)

- `POST /coc7/imports` now accepts the 18.11.1 rule blank sheet, CY23 Plus Final and Luo v10 templates, plus any workbook carrying a calculated dice-bot `.st` command, in addition to the v1.9.5 mobile sheet. See the [Excel sheet support list](coc7-xlsx-support.md) (Chinese).
- Import previews gain an optional `template` field (the recognized template name), and `/protocol` advertises `coc7.xlsx-multi-template`. Confirmation, request fields and the character shape are unchanged; older clients can ignore the new field.
- Workbooks with external-workbook links are no longer rejected. Links are never opened; only saved values are read, and a warning explains this. Macros, encryption and oversized content are still rejected.
- Imports accept attributes from 1 to 999. Values above 99 produce a preview warning, and the Keeper card-review dialog highlights them in red and lists them at the top.
- `GET /coc7/catalog` adds `statDescriptions` (source, range rule, `beyondHumanAbove`, `beyondHumanTemplate` and per-attribute `bands:[{anchor,max,text}]`). Descriptions come from the sheets' 属性注释 table; values above 90 read "beyond human" (超越人类的〈属性〉). Clients look up the first band whose `max` is not below the value; older servers without the field simply show no description.
- Error messages now name the attribute and value (for example, STR not filled in). Error codes are unchanged.
- v1.9.5 fix: weapon lines in the legacy possessions text include the weapon name and no longer include the fixed unarmed row or the "please choose a type" placeholder.
- Manual fill (capability `coc7.import-manual-fill`, 2026-11-20): with `POST /coc7/imports?allowMissing=true`, blank or out-of-range values no longer reject the sheet. The preview lists them in `missing` (`ImportField`: field, label, kind, required, min, max, sheetValue, hint, value); an unrecognized occupation is a required `occupationId` field. Players fill only those fields with the new `PATCH /coc7/imports/{id}` (`{values}`, `null` clears) or with optional `values` on confirm. Confirm rejects unfilled required fields with `COC_IMPORT_MISSING`; invalid or non-missing fields return `COC_IMPORT_FIELD`. While a field is unfilled, the matching preview value is a placeholder (0, or age 15). Without `allowMissing`, behaviour is unchanged except that the rejection lists all missing values at once.
- Previews add `skillChecks` (`SkillCheck`: level `error`|`notice`, code, message, skillIds), recomputed after every fill: occupation and personal point budgets, the occupation's credit-rating range and skill list, and the platform's new-card rules. Checks never block the import. Skill-related notes (custom, duplicate, `.st` mismatch) moved from `warnings` to `skillChecks`.
- The occupation catalog grows from 114 to 366 entries, numbered by the sheets' occupation index (`occ-N` = index N): 2–115 unchanged, 116–230 supplement occupations from the 18.11.1/CY23 list and 231–367 from the Luo v10 list. New optional fields `book` (source) and `kpConsent` (the sheet says Keeper approval is required). Existing ids, templates and the template version are unchanged. Imports now pick the occupation by the sheet's occupation index.
- Profiles gain optional `occupationTitle` (max 60 characters): the investigator's actual occupation, while `occupationId` only selects the skill-point template. Imports fill it from the sheet's occupation cell (left empty when it equals the template name); create and update accept it. Characters gain `occupationDisplay`: the title when set, otherwise the occupation name; clients should show it wherever an occupation is displayed. Older cards read the title as an empty string.
- Imported characters gain optional `importAudit` (template, values filled manually or computed, import-time skill checks); the Keeper review shows it.

## 1.2.0 — 2026-11-16 — CoC7 play and combat (additive)

Added public/private custom dice, Luck, recall/mutation lookup, character/NPC speech and a separate combat state machine with ammunition and damage. See [operations and boundaries](coc7-play.md). Minimum contract remains 1.0.0; clients should tolerate new roll.kind values/optional fields and discover capabilities before exposing controls.

## 2026-11-16 — CoC7 image response hotfix (compatible)

- Fix authenticated room-image downloads returning HTTP 200 with an empty body: explicitly extract bytes from MongoDB BSON `Binary` before sending them. Existing uploaded images require no migration or re-upload.
- Image responses now use `Cache-Control: private, no-store`, `Vary: Authorization` and `nosniff`; room membership checks and URLs are unchanged. Refresh pages holding old broken image blobs; this does not require a client contract upgrade.
- Regression checks compare downloaded PNG bytes with the upload for both its sender and the Keeper, and retain non-member rejection checks. All 50 server tests and the server build pass.
- Verified the existing Edge investigation page after reload/history loading: both original images decoded successfully (328×200 and 1280×1280).

## 1.1.0 — 2026-11-15

- Add optional `offline.snapshot-v1` and `GET /offline/snapshot?module=ta|coc7`. Explicit resource whitelist, role filtering, no private streams or GM notes, and a maximum 24-hour/session-bound lifetime.
- Existing CoC `no-store` responses remain unchanged. Clients clear snapshots and cached identity on logout and reject expired exports.
- Native WinUI replaces the Electron prototype. Independent C# verifies both complete workflows, real Socket.IO and both snapshot exports. Minimum client contract remains 1.0.0; existing clients need no upgrade for ordinary v1 operations.

## 1.0.0 — 2026-11-15

- Establish the first reviewed `/api/v1` contract baseline. Existing business paths, authentication and persisted user data remain compatible.
- Add public `/protocol` discovery and explicit support for the packaged desktop origin `agency://app` with the same bearer authorization as all clients.
- Publish complete request/response models, binary responses and Socket.IO recovery rules. Share request validation definitions with handlers.
- Validate both complete workflows with an independent PowerShell 7 client and actual-response schema checks.
- Require public interface parity for Web, Electron and third-party clients. No routes are deprecated; no migration is required for existing clients.
