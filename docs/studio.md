# Scenario Studio and personal backups

**English** | [简体中文](studio.zh-CN.md)

Open Scenario Studio from the hall, Generic Troupe overview or table list. Name the project and opening chapter. Recent projects show chapter counts and timestamps, with search above four entries. Reopening restores your last chapter, outline or appendix. Copies retain independent notes, branches and assets. Use the project menu to create, reopen, duplicate or export a project. Search the collapsible chapter list by number or title. Branches use stable chapter IDs. The editor has no chapter count limit. Browser storage and memory determine practical capacity.

Player preview includes public descriptions, dialogue, choices and resources explicitly made public in that chapter. It excludes the outline, appendix, host notes and staging cues. Cues are text, not executable events. Trying choices here does not advance a live table.

Use the chapter menu to exchange Markdown with co-authors, retaining the block headers and blank lines. This format includes secrets. For a full handover, export the complete project first. Plain Markdown import splits on level-one headings and treats prose as public. Public Markdown export includes descriptions and dialogue from **every chapter**, including spoilers.

## Project information and rules

Open 剧本信息与规则 from the directory or project menu. Author, work version, language and description are optional. **No rule tag is needed to export documents.** When adding a rule, a name such as “Call of Cthulhu” is enough. Edition and module code are optional; a code alone also works. Select one primary rule; deleting it selects the first remaining entry. Apply to the draft, then save as usual. Cancel or Esc discards these edits. Once the editor has loaded, editing and full project exchange need neither a connection nor a login.

Up to 32 tags can describe the same work. Each code and edition pair must be unique. With no code, the key is the name (up to 80 characters) and edition. A name and a code with the same spelling are distinct. Optional codes start with a lowercase letter and contain lowercase letters, digits and separating hyphens (40 characters maximum). Changing an identifier or edition leaves the original notes detached; use 恢复标记 to restore them.

Format 2 adds `formatVersion: 2`, `info` and `rules` to full project JSON. The file format, work version, rule edition and server revision are independent. Unversioned projects open with empty metadata and rules. Unsupported versions are rejected. Keep originals when working with older editors or shelves that may reject v2. Full project files, shelf copies and project sync include the new fields as well as resources and host secrets. Review them before sharing. Player previews, public Markdown and current private releases do not automatically include these fields.

### One story, several rule systems

Choose 工程 → 新建多规则示例 · 铁门与看守 for a separate local example. The gate has one public description with different notes for CoC7 `7e` and D&D 5e `2014` and `2024`. Examples do not imply the modules are installed.

1. Add a rule tag and open 规则适配 on a block to enter a check, difficulty and success/failure notes. Characters have separate multiline stats for each edition. After staging a change with 暂存此版到人物, save the character to apply it to every linked chapter. Cancel discards pending changes.
2. Common fields work offline. When signed in, use 读取模块声明 to pick a module by name for the exact edition's text, number, choice and boolean fields. This neither uploads the manuscript nor selects a release target. Unknown versions and extensions stay read-only, not validated. Removing a tag keeps the notes. Deleting an adaptation requires separate confirmation.
3. Saving your first adaptation upgrades the project to **format 4**, which also supports editable maps. Opening older work or adding tags alone does not upgrade it. Back up first: older editors and shelves may reject it. Full projects and shelf copies retain every edition, including untagged notes. Whole-chapter text omits adaptation values. Move the `@` marker with its block; missing or duplicate markers prevent applying edits.
4. GM exports omit adaptations by default. Optionally include one edition for selected chapters and linked characters. Player previews, handouts and public Markdown exclude adaptations, even for public characters. Secrets written into public prose remain public.

## Link a resource and check the player view

1. Under Chapter resources (本章资源), add a map, character or clue, or link an existing entry from the local library. Unlinking does not delete the original. Reuse one character across chapters; editing the entry changes the description in **every** linked chapter.
2. New links are host-only. Check 本章玩家可见 only if players may read the ID, name, type and **entire description** here. Put secrets in host notes. Unlinking and relinking resets visibility to private. Check the player preview in each chapter. In a new copy of 雾港来信, chapters one and three reuse the guard, but the brass key is public only in chapter three.
3. For maps, 本章玩家可见 also exposes only those text fields, not the editable map, table setup or illustration. Public Markdown excludes map projects. This visibility setting does not decide whether a release includes a table setup.

## Make a player handout or GM manuscript

Open 工程 and choose 文档出版 under 导入与导出. The default is a **player handout for the current chapter only**. Switching audiences resets the selection to that chapter. Check additional chapters as needed; they appear in manuscript order. For a multi-chapter handout, 全选章节 (select all) requires 确认全选 (confirm). Select at least one chapter and check 文档预览 before exporting. If there’s no preview, check the selection and resource permissions.

- **Player handout (玩家讲义).** Includes only the selected chapter titles, public descriptions, dialogue, choice text and the names and descriptions of resources linked and marked 本章玩家可见 in each chapter. It omits project details, GM notes, staging cues, branch destinations and internal IDs. The handout uses a generic title, but **chapter titles are public**. Check for spoilers before sharing: secrets, URLs or IDs you type into titles or public fields remain as literal text.
- **GM manuscript (主持稿). Never give this to players.** It opens with a confidentiality warning. Even a single chapter includes project details, rules, the outline and appendix, plus the chapter’s GM notes, staging cues, branch destinations and linked resource catalog. Selecting every chapter also includes unlinked resources.

Choose 导出 Markdown or 导出 Word to download an editable `.md` or `.docx` file. For PDF, use 打印 / 另存 PDF rather than printing the editor page. In the browser’s print dialog, select A4 and Save as PDF. Turn off headers and footers and check the preview for a page title or URL.

Once Studio loads, keep the page open to work offline. Export requires no sign-in and does not upload the manuscript. All three formats are text-only: they embed no images, editable maps or table setups and fetch no external links. These documents cannot restore a project. Export the full project JSON separately for backup.

## Make a map in a chapter

1. In Web Studio, open 关联资源 → 新建本地资源, choose a map and fill in its name and description. Select 新建地图 to start from scratch or 导入地图工程 to read an `.agency-map.json` file. The editor fills the current page. Import leaves the file untouched. Reopen an editable map from its resource form or export it separately for the standalone editor or another manuscript. The copies do not sync.
2. Choose 保存并返回… to save **the map design, the resource form and all pending manuscript changes** locally. You return to the chapter on success; there is no second resource save. Reopen the map to edit scenes, layers and event nodes. Calibrate a background when importing it with 导入整图. The project retains the original image, horizontal and vertical grid spacing, and offsets. Movement and variable values from a test run do not change the design.
3. Confirm cancellation to discard this map edit and return to the form without replacing the original or leaving an empty map. Studio never overwrites the standalone editor’s draft. Manuscript autosave does not capture unconfirmed map edits. If saving fails, stay in the editor and retry or export the map separately. If another tab saved first, export your map before reopening the latest manuscript to compare changes.

**Share or fork?** If chapters one and three link to the same customs house, editing the shared resource changes the map, name and description in both chapters. If the building collapses only in chapter three, choose 另存副本，仅替换本章 there. The new copy is host-only by default. Chapter one keeps the original.

**Older projects.** The first successful save of an editable map upgrades the complete `.agency-studio.json` project from format 2 to 3. Older editors and shelves cannot read format 3. Choose 备份升级前原稿 first. Opening a project, editing text or cancelling a new map does not upgrade it. There is no automatic downgrade. You can still reuse a setup-only map (仅有实桌模板), edit its description and publish it. Tiles cannot reconstruct the original background, tile sheets or event layout. If you have the original map file, import it as a new resource or review the intended use and all linked chapters before confirming replacement of the old setup.

**Before going offline**, select 准备地图离线编辑 and wait for 地图离线编辑已就绪. If assets are missing, reconnect and select 重试准备. Keep this page open to reopen local projects, edit, test, save and exchange files offline. Do not refresh: launching Studio from scratch without a connection is not guaranteed.

### Include a map in a release

- **Create a map or import it as a new resource (导入为新资源).** The default is 创作参考 (reference only). The private manuscript includes the resource text and explicit dependencies but no playable map. A description or illustration alone is not playable either. Choose 随稿生成实桌模板 to include a table setup.
- **Replace an existing source (导入并替换源稿).** The resource keeps its current 源稿用途 (intended use), including 随稿生成实桌模板 if already selected. To use the replacement only as a reference, switch to 创作参考 before importing. When you select 保存并返回, review the intended use and affected chapters before confirming the replacement. Cancelling the save keeps the map editor open and leaves the original source and its use unchanged.

Confirming a replacement saves it locally. You must still explicitly confirm publication in 发布私有快照. When preparing a release copy, Studio generates one temporary setup per shared resource marked 随稿生成实桌模板 from its current design. This changes neither the source nor existing releases or tables.

A design can be saved even if it cannot be deployed. Interaction triggers, variable watchers, repeatable events and starting pieces off the grid center prevent conversion. If conversion fails, publication stops rather than reusing an old setup. Fix the reported issue or explicitly switch to 创作参考 before publishing.

<a id="map-effects"></a>

### CoC7 map event suggestions

1. Add a rule tag under 剧本信息与规则. Link a map with an event to a chapter. For an editable map, choose 随稿生成实桌模板; a reference-only map keeps its effects in the project, not the published copy.
2. Open 地图事件联动 → 添加联动 for the chosen edition. Pick an event, the step to complete (including steps inside a branch), and a suggestion: sanity check, item award or status change. Target reliable witnesses or a specific player slot. A slot can only narrow a sanity check's audience: the investigator must have witnessed the event.
3. Choose 暂存联动, return and **save the map resource**. Every chapter using it shares these edits. Importing a replacement source removes the previous map's links across all editions; import it as a new resource to keep the original.

Publish the selected adaptation to CoC7 with `coc7.studio-suggestions-v1`. The server validates references against the included setup. A skipped branch creates no suggestion. The [keeper decides what actually changes](coc7-play.md#studio-suggestions); writing dice commands in prose has no effect. Complete project backups include even untagged links, so keep them private.

## Publish a private snapshot

Sign in, open 发布私有快照 and choose the module you will play in. **The source project need not specify or match its code.** For example, import a project tagged only “Call of Cthulhu” and choose the CoC7 module and the desired notes. Only the upload copy uses the selected module ID. The resulting release belongs to that module; publish again to use another. Opening the panel, switching modules and checking locally never upload the manuscript. Resolve missing references, unsupported requirements or invalid maps before publishing.

If the project has adaptations (even untagged ones) or the destination draft contains them, explicitly select one supported, still-tagged edition or 纯文本 (plain). No edition is inferred from a primary tag. An omitted edition is not `7e`. If there is no match, return to editing or select plain. **Plain excludes rule adaptations and map suggestions**, not GM secrets, resources or included maps. Clearing an existing draft's adaptations requires replacement confirmation. Local data and frozen releases are unchanged. Server checks and publication use the same selection. Only current hosts can read the notes at the table. Notes never roll dice or change characters.

Where available, 仅上传检查 explicitly sends the **entire release copy, including host secrets but not editable map sources**, to the server and selected module for validation. It does not save, replace, publish, open a table or confirm replacement for you. You can skip this step and publish directly. The server checks again either way. Under **发布到** choose:

- **First edition:** keep 新建个人草稿 and select 确认上传并发布.
- **Next edition of the same draft:** select your server draft by title, revision and ID. Confirm that the local manuscript will **replace the entire draft** and select 确认更新并发布. If the draft changed, use 重新读取个人草稿 and check the target again. Earlier releases and tables stay unchanged.

发布到 filters your 200 most recently updated drafts by module. To replay an older release, use 历史发布版 instead of creating another draft.

Both validation uploads and publication include the entire library (even unlinked entries). Setups can include events, variables and PNG tiles. Neither operation sends editable map sources, editor layouts or separate illustrations. Hosts of a bound table, including successors, can read the snapshot during recruitment and play. Publishing neither shares the project nor opens a table. If only publication failed, select 重试发布 in the same panel to reuse the upload.

Each setup is limited to 12 MiB, with at most 10,000,000 characters of encoded images and 1.5 MiB of events and variables combined. **The whole private manuscript request is limited to 8 MiB.** Passing the individual map check is not enough. Reduce background resolution, remove scenes or switch maps you do not need at the table to reference only. Unlinking a resource does not remove it from the manuscript.

## Choose an edition for a new table

**Face the Abyss (CoC7):** publish to 直面深渊 and choose 用此版发起调查 on the receipt or in 历史发布版. This prefills the form once in this tab, expires in five minutes and **does not spend a hosting grant**. Write the public title and summary yourself; they are not copied from the manuscript. Only 发布调查启事 creates the recruitment notice. The keeper still decides when play starts.

Alternatively, choose 发布剧本 in CoC7 and expand 工作室剧本（选填） to select one of your releases or enter its ID. Leave it closed for ordinary free play. If a handoff expires, select again without losing your form or explicitly choose 改开普通桌. **Existing investigations cannot switch editions.** Republishing leaves old tables alone. Each new investigation starts on the selected edition's first chapter; resume the original table to continue. See [reading, retries and access](coc7-play.md#studio).

**Other module-managed tables** have their own launch flow. Choose 复制发布号 on the receipt or in 历史发布版. Return to that module with the same account to select the release or paste its ID. Studio does not open a generic table form. The module must support Studio and normal hosting permissions still apply.

**Generic tables (such as Generic Troupe):**

1. After publishing, choose 前往开桌表单. To reuse an earlier release without uploading again, select its draft, then 历史发布版 → 用此版开桌. Both actions only prefill the form in this tab. If the selection expires, select again; choose 改开普通桌 only if you want no manuscript.
2. Or open 发起新桌 → 私有剧本（选填） directly. Choose by title, revision and opening chapter. Use 加载更早版本 or 手填发布号 as needed; 不绑定剧本 clears the selection. On older Studio servers, paste the ID from 复制发布号 into 私有剧本发布号（选填）. Use the same account and module. Normal hosting permissions apply.
3. Submit the form. Hosts can check 本桌固定版本 under 当前章节. Each new table starts on that edition's first chapter; **resume the original table to continue**. Players see only the current public text and public resource descriptions after play starts. Never use a complete bookshelf file as a handout. [Two releases, three tables](scenario-resources.md#replay).
4. For maps, **before starting play** wait for players to join with cards. As host, open 发布地图与事件 → 当前章节, choose the map, assign a different card to each slot and review what will be replaced. Tick the confirmation and select 确认发布地图与事件. Neither opening a table nor changing chapters installs a map. See the [two-player jail walkthrough](scenario-resources.md).

## Stopping for the night vs. ending a table

While a table is active, the Generic Troupe host, CoC7 Keeper or Triangle Agency field host can choose 今晚先停. Check your role, title and table suffix. Leave an optional note (400 characters) and either stay or return to the lobby. **This is a bookmark, not a pause command.** Players can still act, and timers and presentations keep running. Save other edits first. An unsent main chat draft blocks this exit. If local storage fails, copy the note manually.

On the same site, account and browser profile use 继续上次跑团 or re-enter the original table from the list. While still host, open 续团提示 · 今晚先停 to see the note. Save it empty to clear it. It is not sent to players or stored on the server. Each account has one recent table. Visiting another resumable table replaces it. Do not store secrets on shared devices.

Ending a table does not end a campaign. Check the live module and deployment settings before confirming:

- Generic tables retain read-only chat and rolls by permission, without a full-table export. Maps become read-only; hosts can still clear the clue board. Rulebooks are deleted by default. With `AGENCY_KEEP_RULEBOOKS_AFTER_END=true` they remain readable and hosts can delete them. Back them up if an older server does not report the policy.
- Only the final Keeper and seated players can revisit a sealed CoC7 investigation. Live exports exclude whispers. After sealing, the Keeper can export all whispers; players only their own conversations. Text exports exclude image files. Use the offline ZIP where supported. See [CoC7 play](coc7-play.md).
- Ending a Triangle Agency field mission makes the room read-only. Authorized TXT and JSON exports reference images rather than embedding them. Reports and review precede settlement; ending the mission does not grant awards.

## Local saves

Autosave checks for changes every ten seconds and stores changes locally in IndexedDB. Ctrl / Cmd + S saves manually. Switching projects saves the current draft. Local drafts are shared by users of the same site and browser profile. Export before clearing site data or changing devices or origins.

**A full project is not a player handout.** Full exports, shelf copies, store shares and GitHub manuscript backups include host secrets and editable map sources, even for reference-only or unlinked maps. These can contain original backgrounds, unused custom tiles, events and variables. Standalone map exports also carry original assets and events. Check secrets and distribution rights before sharing.

Each map project is limited to 96 MiB. Full manuscript limits count UTF-8 bytes: 100 MiB per shelf project subject to remaining quota, and 32 MiB per file for GitHub sync. The shelf rejects maps with generic module actions and their parameters, preset controllers or private cells assigned to specific users. If an upload exceeds the limit or an older shelf rejects the format, you can still export a full local copy.

## Personal shelf and free scenario store

Upload a complete studio project and an optional cover in Profile → Bookshelf, or choose Export to bookshelf next to Project in the studio toolbar. Confirm completion, then select a cover or skip it. Download and import a local copy to edit the work again. Each upload creates a private entry. The GM enables storage and adjusts the default 50 MiB allowance per user in System Settings. Usage counts UTF-8 project bytes plus the normalized PNG. A single project may be up to 100 MiB plus a 2 MiB cover. Configure reverse proxy request limits accordingly. Reducing the quota preserves existing works. Disabling storage pauses private reads and community shares. Standalone maps stay local or in personal GitHub backups. Legacy platform snapshots are read-only.

Sharing requires a completed work, distribution permission, credit, summary and license. Signed-in users can download all resources and host secrets. Withdrawing a share cannot revoke downloaded copies. Export the submission ZIP for separate repository review. Opening a copy preserves the original. There are no payments.

### Submit, update or withdraw across sites

1. In your shared book's 管理 dialog, choose 导出 GitHub 投稿包. Check credit, license and summary and confirm cross-site distribution rights. Send the ZIP to the repository maintainer for review. No upload is automatic. Keep the listing slug.
2. Upload and share the new manuscript separately. Choose 更新收录 and enter the old listing's slug. After checking ownership and rights, the maintainer replaces that whole directory, removing any obsolete cover. The ID stays the same. Even a license-only change requires readers to refresh. Imported copies and live tables do not update.
3. Choose 下载下架申请 on a repository listing to generate a text request without the manuscript. Supply proof of rights and send it to the maintainer. After verification they remove the listing directory. **Withdraw local shares separately.** Changes reach each site when it updates its checkout, not retroactively in downloads or Git history.

Set `AGENCY_SCENARIO_STORE` to the root of a read-only checkout of `Slintchen/AgencyOS-Scenario-Store`. Each `scenarios/<slug>/` contains `manifest.json` (`format: 1`, `author`, `summary`, `license`), `project.json` and optionally `cover.png`. Use 1–64 lowercase ASCII letters, digits or hyphens. Missing or invalid covers show the centered logo. Refresh the store after updating the checkout. Unchanged metadata may be reused for up to 30 seconds. Without a checkout only local shares appear.

Store cards show up to two title lines and three summary lines. Open the details for the full title, license and summary. The visible store refreshes every five minutes and on returning to the tab, without replacing an open edition. Operators may enable the separate [five-minute repository sync](../scripts/store-sync/README.md) to follow reviewed `main` commits and keep the last good catalog on failure.

### Short story walkthrough (RC-01 / STORE-01)

Use [The Fourth Ferry Bell](../examples/studio/fourth-bell.agency-studio.json), a Chinese project with two endings for 1–3 players. Build the server and Web app and provide local MongoDB, Python Playwright and Chromium. Set `TEST_MONGODB_URI=mongodb://127.0.0.1:27017` and `AGENCY_VALIDATE_CONTRACT=1`, then run `node scripts/verify-studio.mjs --rc-store`. This uses a random database, a temporary checkout and loopback port 5367.

2026-12-26 built Web run: four isolated accounts; 50 MiB default, 64 MiB GM override, unauthorized quota and share attempts refused. The fallback logo was centered at 320, 768 and 1366 pixels. A license-only change invalidated the previous download; same-ID updates, local withdrawal and simulated repository removal were independent. The host published a copy to Generic Troupe. The player received the ticket before the logbook. An unsent draft blocked exit; the host returned via the lobby to chapter two and a new player message. Ending at 灯火靠岸 preserved read-only chat and removed the test rulebook as configured. This did not exercise the keep setting, alternative ending, other modules, live players or an actual repository submission.

## Personal backups

- To use GitHub, [create an empty private repository](https://github.com/new). If the first write fails to initialize the branch, add a README. [Create a fine-grained token](https://github.com/settings/personal-access-tokens/new) with an expiry date, select only this repository, and grant Contents read and write with default Metadata access. In Profile or the sync panel, enter `owner/repository`, the token and a separate local passphrase of at least ten characters. Connect and save. The browser encrypts the token locally and requests GitHub directly. Unlock each time you open the panel. Configure the same repository on the next device to retrieve `AgencyOS/studio.json` and `AgencyOS/map.json`. The prototype limits each file to 32 MiB. Files are plaintext and Git history retains past versions. Keep the repository private. Removing a local connection neither revokes the token nor deletes files. Revoke exposed tokens on GitHub.

In a regular Edge window, open the HTTPS site or local preview and use the address bar installation action. The workspace also displays an install button when the browser offers one. The standalone window still needs access to the site on startup.

## Developer check: document export

Run `npm run build --workspace @triangle-agency/web` at the repository root. With Python Playwright, Chromium and Python assertions enabled, run `node scripts/verify-studio-documents.mjs`. It briefly uses `127.0.0.1:5317` to check offline chapter selection, handout privacy and all three formats. No API, database or account is needed. Set `PYTHON` to select the interpreter. Optionally set `STUDIO_OFFICE_PYTHON` to an interpreter with `python-docx` and `pypdf` to edit and reopen Word files and cross-check PDFs.

## Developer check: two releases, three tables

**Module-managed CoC7:** prepare a disposable local MongoDB instance, Python Playwright and Chromium. Leave port 5347 free. With project dependencies in place, run `node --import tsx scripts/verify-coc7-studio.mjs` from the repository root. It defaults to `mongodb://127.0.0.1:27017`; use `TEST_MONGODB_URI` for another local test port (no database name). The temporary source preview simulates a lost first launch response, checks the keeper, seated player and observing GM views, and tests 375/320 px layouts. Expect exactly three grants spent and no generic table. The script removes its random database and closes the preview on exit.

**CoC7 keeper handbook:** with the same prerequisites, leave port 5352 free and run `node --import tsx scripts/verify-coc7-studio.mjs --handbook`. Two tables share one frozen edition. Separate sessions for the keeper, two players and an observing GM check chapter changes, narration retries, NPC injuries and equipment, private receipts, table delivery and separate board confirmation. This includes 375/320 px layouts and night mode. Do not run the Python script directly against an existing investigation.

**Generic tables:**

Install the project dependencies and run `npm run build` at the repository root. Prepare a disposable local MongoDB instance, Python Playwright and Chromium. Leave port 5309 free. Set `TEST_MONGODB_URI` to `mongodb://127.0.0.1:PORT` for that test instance only, then run `node scripts/verify-studio.mjs`. Set `PYTHON` to override the default `python` executable.

The script uses a temporary database and separate browser sessions. The host publishes 雾港来信, advances table A and revises the same draft. At 320 px the script checks that 仅上传检查 still leaves replacement unconfirmed, then the host confirms publication and opens B and C. Expect A to retain r1 灯塔来信 (progress 1), B to open at r2 码头 (progress 0) and C to reopen r1 牢房醒来 (progress 0). It also checks the player view and a spent prefill link, then closes the preview and removes the temporary database.
