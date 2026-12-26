# Scenario Studio and personal backups

**English** | [简体中文](studio.zh-CN.md)

Open Scenario Studio from the hall, Generic Troupe overview or table list. Name the project and opening chapter. Recent projects show chapter counts and timestamps, with search above four entries. Reopening restores your last chapter, outline or appendix. Copies retain independent notes, branches and assets. Use the project menu to create, reopen, duplicate or export a project. Search the collapsible chapter list by number or title. Branches use stable chapter IDs. The editor has no chapter count limit. Browser storage and memory determine practical capacity.

Player preview includes public descriptions, dialogue, choices and resources explicitly made public in that chapter. It excludes the outline, appendix, host notes and staging cues. Cues are text, not executable events. Trying choices here does not advance a live table.

Use the chapter menu to exchange Markdown with co-authors, retaining the block headers and blank lines. This format includes secrets. For a full handover, export the complete project first. Plain Markdown import splits on level-one headings and treats prose as public. Public Markdown export includes descriptions and dialogue from **every chapter**, including spoilers.

## Project information and rules

Open 剧本信息与规则 from the directory or project menu. Author, work version, language and description are optional. Leave the rules empty or add module codes such as `coc7` or an uninstalled `future-game`, with optional names and editions. Select one primary rule; deleting it selects the first remaining entry. Apply to the draft, then save as usual. Cancel or Esc discards these edits. Once the editor has loaded, editing and full project exchange need neither a connection nor a login.

Up to 32 tags can describe the same work. Each module and edition pair must be unique. Codes start with a lowercase letter and contain lowercase letters, digits and separating hyphens (40 characters maximum). An unlisted release target produces a reminder only. Tags never select or enable a module, check editions, or bypass server capability and resource requirements.

Format 2 adds `formatVersion: 2`, `info` and `rules` to full project JSON. The file format, work version, rule edition and server revision are independent. Unversioned projects open with empty metadata and rules. Unsupported versions are rejected. Keep originals when working with older editors or shelves that may reject v2. Full project files, shelf copies and project sync include the new fields as well as resources and host secrets. Review them before sharing. Player previews, public Markdown and current private releases do not automatically include these fields.

## Link a resource and check the player view

1. Under Chapter resources (本章资源), add a map, character or clue, or link an existing entry from the local library. Unlinking does not delete the original. Reuse one character across chapters; editing the entry changes the description in **every** linked chapter.
2. New links are host-only. Check 本章玩家可见 only if players may read the ID, name, type and **entire description** here. Put secrets in host notes. Unlinking and relinking resets visibility to private. Check the player preview in each chapter. In a new copy of 雾港来信, chapters one and three reuse the guard, but the brass key is public only in chapter three.
3. For a playable map, select 导入地图工程 or 使用牢房示例, review the scenes, slots and events, then save. A description or illustration alone is not playable. Importing reads the file locally and replaces the attached setup on save, not the original file.

## Publish a private snapshot

Sign in, open 发布私有快照 and choose a module supported by this server. Opening the panel, switching modules and checking locally never upload the manuscript. Resolve any missing references, unsupported requirements or invalid maps. Project tags cannot enable a module.

Where available, 仅上传检查 explicitly sends the **whole manuscript, including host secrets**, to the server and selected module for validation. It does not save, replace, publish, open a table or confirm replacement for you. You can skip this step and publish directly. The server checks again either way. Under **发布到** choose:

- **First edition:** keep 新建个人草稿 and select 确认上传并发布.
- **Next edition of the same draft:** select your server draft by title, revision and ID. Confirm that the local manuscript will **replace the entire draft** and select 确认更新并发布. If the draft changed, use 重新读取个人草稿 and check the target again. Earlier releases and tables stay unchanged.

发布到 filters your 200 most recently updated drafts by module. To replay an older release, use 历史发布版 instead of creating another draft.

The upload includes host secrets, the entire library (even unlinked entries) and map setups with their PNG tiles. All hosts of a bound table, including successors, can read it. Separate PNG/JPEG/WebP illustrations stay local; keep a complete project export. Publishing neither shares the project nor opens a table. If only publication failed, select 重试发布 in the same panel to reuse the upload.

## Choose an edition for a new table

**Face the Abyss (CoC7):** publish to 直面深渊 and choose 用此版发起调查 on the receipt or in 历史发布版. This prefills the form once in this tab, expires in five minutes and **does not spend a hosting grant**. Write the public title and summary yourself; they are not copied from the manuscript. Only 发布调查启事 creates the recruitment notice. The keeper still decides when play starts.

Alternatively, choose 发布剧本 in CoC7 and expand 工作室剧本（选填） to select one of your releases or enter its ID. Leave it closed for ordinary free play. If a handoff expires, select again without losing your form or explicitly choose 改开普通桌. **Existing investigations cannot switch editions.** Republishing leaves old tables alone. Each new investigation starts on the selected edition's first chapter; resume the original table to continue. See [reading, retries and access](coc7-play.md#studio).

**Other module-managed tables** have their own launch flow. Choose 复制发布号 on the receipt or in 历史发布版. Return to that module with the same account to select the release or paste its ID. Studio does not open a generic table form. The module must support Studio and normal hosting permissions still apply.

**Generic tables (such as Generic Troupe):**

1. After publishing, choose 前往开桌表单. To reuse an earlier release without uploading again, select its draft, then 历史发布版 → 用此版开桌. Both actions only prefill the form in this tab. If the selection expires, select again; choose 改开普通桌 only if you want no manuscript.
2. Or open 发起新桌 → 私有剧本（选填） directly. Choose by title, revision and opening chapter. Use 加载更早版本 or 手填发布号 as needed; 不绑定剧本 clears the selection. On older Studio servers, paste the ID from 复制发布号 into 私有剧本发布号（选填）. Use the same account and module. Normal hosting permissions apply.
3. Submit the form. Hosts can check 本桌固定版本 under 当前章节. Each new table starts on that edition's first chapter; **resume the original table to continue**. Players see only the current public text and public resource descriptions after play starts. Never use a complete bookshelf file as a handout. [Two releases, three tables](scenario-resources.md#replay).
4. For maps, **before starting play** wait for players to join with cards. As host, open 发布地图与事件 → 当前章节, choose the map, assign a different card to each slot and review what will be replaced. Tick the confirmation and select 确认发布地图与事件. Neither opening a table nor changing chapters installs a map. See the [two-player jail walkthrough](scenario-resources.md).

## Local saves

Autosave checks for changes every ten seconds and stores changes locally in IndexedDB. Ctrl / Cmd + S saves manually. Switching projects saves the current draft. Local drafts are shared by users of the same site and browser profile. Export before clearing site data or changing devices or origins.

## Personal shelf and free scenario store

Upload a complete studio project and an optional cover in Profile → Bookshelf, or choose Export to bookshelf next to Project in the studio toolbar. Confirm completion, then select a cover or skip it. Download and import a local copy to edit the work again. Each upload creates a private entry. The GM enables storage and adjusts the default 50 MiB allowance per user in System Settings. Usage counts UTF-8 project bytes plus the normalized PNG. A single project may be up to 100 MiB plus a 2 MiB cover. Configure reverse proxy request limits accordingly. Reducing the quota preserves existing works. Disabling storage pauses private reads and community shares. Standalone maps stay local or in personal GitHub backups. Legacy platform snapshots are read-only.

Sharing requires a completed work, distribution permission, credit, summary and license. Signed-in users can download all resources and host secrets. Withdrawing a share cannot revoke downloaded copies. Export the submission ZIP for separate repository review. Opening a copy preserves the original. There are no payments.

Set `AGENCY_SCENARIO_STORE` to the root of a read-only checkout of `Slintchen/AgencyOS-Scenario-Store`. Each `scenarios/<slug>/` contains `manifest.json`, `project.json` and optionally `cover.png`. Missing or invalid covers show the centered platform logo. After updating the checkout, allow 30 seconds for catalog refresh. Without a configured checkout only local shares appear.

## Personal backups

- To use GitHub, [create an empty private repository](https://github.com/new). If the first write fails to initialize the branch, add a README. [Create a fine-grained token](https://github.com/settings/personal-access-tokens/new) with an expiry date, select only this repository, and grant Contents read and write with default Metadata access. In Profile or the sync panel, enter `owner/repository`, the token and a separate local passphrase of at least ten characters. Connect and save. The browser encrypts the token locally and requests GitHub directly. Unlock each time you open the panel. Configure the same repository on the next device to retrieve `AgencyOS/studio.json` and `AgencyOS/map.json`. The prototype limits each file to 32 MiB. Files are plaintext and Git history retains past versions. Keep the repository private. Removing a local connection neither revokes the token nor deletes files. Revoke exposed tokens on GitHub.

In a regular Edge window, open the HTTPS site or local preview and use the address bar installation action. The workspace also displays an install button when the browser offers one. The standalone window still needs access to the site on startup.

## Developer check: two releases, three tables

**Module-managed CoC7:** prepare a disposable local MongoDB instance, Python Playwright and Chromium. Leave port 5347 free. With project dependencies in place, run `node --import tsx scripts/verify-coc7-studio.mjs` from the repository root. It defaults to `mongodb://127.0.0.1:27017`; use `TEST_MONGODB_URI` for another local test port (no database name). The temporary source preview simulates a lost first launch response, checks the keeper, seated player and observing GM views, and tests 375/320 px layouts. Expect exactly three grants spent and no generic table. The script removes its random database and closes the preview on exit.

**CoC7 keeper handbook:** with the same prerequisites, leave port 5352 free and run `node --import tsx scripts/verify-coc7-studio.mjs --handbook`. Two tables share one frozen edition. Separate sessions for the keeper, two players and an observing GM check chapter changes, narration retries, NPC injuries and equipment, private receipts, table delivery and separate board confirmation. This includes 375/320 px layouts and night mode. Do not run the Python script directly against an existing investigation.

**Generic tables:**

Install the project dependencies and run `npm run build` at the repository root. Prepare a disposable local MongoDB instance, Python Playwright and Chromium. Leave port 5309 free. Set `TEST_MONGODB_URI` to `mongodb://127.0.0.1:PORT` for that test instance only, then run `node scripts/verify-studio.mjs`. Set `PYTHON` to override the default `python` executable.

The script uses a temporary database and separate browser sessions. The host publishes 雾港来信, advances table A and revises the same draft. At 320 px the script checks that 仅上传检查 still leaves replacement unconfirmed, then the host confirms publication and opens B and C. Expect A to retain r1 灯塔来信 (progress 1), B to open at r2 码头 (progress 0) and C to reopen r1 牢房醒来 (progress 0). It also checks the player view and a spent prefill link, then closes the preview and removes the temporary database.
