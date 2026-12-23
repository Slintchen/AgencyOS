# Scenario Studio and personal backups

**English** | [简体中文](studio.zh-CN.md)

Open Scenario Studio from the hall, Generic Troupe overview or table list. Name the project and opening chapter. Recent projects show chapter counts and timestamps, with search above four entries. Reopening restores your last chapter, outline or appendix. Copies retain independent notes, branches and assets. Use the project menu to create, reopen, duplicate or export a project. Search the collapsible chapter list by number or title. Branches use stable chapter IDs. The editor has no chapter count limit. Browser storage and memory determine practical capacity.

Player preview includes public descriptions, dialogue, choices and resources explicitly made public in that chapter. It excludes the outline, appendix, host notes and staging cues. Cues are text, not executable events. Trying choices here does not advance a live table.

Use the chapter menu to exchange Markdown with co-authors, retaining the block headers and blank lines. This format includes secrets. For a full handover, export the complete project first. Plain Markdown import splits on level-one headings and treats prose as public. Public Markdown export includes descriptions and dialogue from **every chapter**, including spoilers.

## Link a resource and check the player view

1. Under Chapter resources (本章资源), add a map, character or clue, or link an existing entry from the local library. Unlinking does not delete the original. Reuse one character across chapters; editing the entry changes the description in **every** linked chapter.
2. New links are host-only. Check 本章玩家可见 only if players may read the ID, name, type and **entire description** here. Put secrets in host notes. Unlinking and relinking resets visibility to private. Check the player preview in each chapter. In a new copy of 雾港来信, chapters one and three reuse the guard, but the brass key is public only in chapter three.
3. For a playable map, select 导入地图工程 or 使用牢房示例, review the scenes, slots and events, then save. A description or illustration alone is not playable. Importing reads the file locally and replaces the attached setup on save, not the original file.

## Publish a private snapshot, then install separately

1. Sign in, open 发布私有快照, and choose the module. Fix missing references, unsupported requirements or invalid maps. Checking does not upload the manuscript. **确认上传并发布** creates a new private draft and freezes a read-only edition. This neither shares it nor opens a table. If only the second step failed, use 重试发布 in the same panel to reuse the uploaded draft.
2. The upload includes host secrets, the entire library (even unlinked entries) and map setups including their PNG tiles. All hosts of a bound table, including successors, can read this material. Separately attached PNG/JPEG/WebP illustrations stay out of this upload. Keep a full project export as your backup.
3. Copy the release ID (复制发布号). Select 前往开桌表单 and paste the ID into 私有剧本发布号（选填） under the same account and module. Normal hosting permissions apply. After play starts, members can read the current public text and public resource descriptions under Current chapter. Never use a complete bookshelf file as a player handout.
4. To use the map, **before starting play** wait for players to join with cards. As host, open 发布地图与事件 → 当前章节, choose the map, assign a different player card to each slot and review what will be replaced. Tick the confirmation and select 确认发布地图与事件. Changing chapters will not reload a map. See the [two-player jail walkthrough and API](scenario-resources.md).

## Local saves

Autosave checks for changes every ten seconds and stores changes locally in IndexedDB. Ctrl / Cmd + S saves manually. Switching projects saves the current draft. Local drafts are shared by users of the same site and browser profile. Export before clearing site data or changing devices or origins.

## Personal shelf and free scenario store

Upload a complete studio project and an optional cover in Profile → Bookshelf, or choose Export to bookshelf next to Project in the studio toolbar. Confirm completion, then select a cover or skip it. Download and import a local copy to edit the work again. Each upload creates a private entry. The GM enables storage and adjusts the default 50 MiB allowance per user in System Settings. Usage counts UTF-8 project bytes plus the normalized PNG. A single project may be up to 100 MiB plus a 2 MiB cover. Configure reverse proxy request limits accordingly. Reducing the quota preserves existing works. Disabling storage pauses private reads and community shares. Standalone maps stay local or in personal GitHub backups. Legacy platform snapshots are read-only.

Sharing requires a completed work, distribution permission, credit, summary and license. Signed-in users can download all resources and host secrets. Withdrawing a share cannot revoke downloaded copies. Export the submission ZIP for separate repository review. Opening a copy preserves the original. There are no payments.

Set `AGENCY_SCENARIO_STORE` to the root of a read-only checkout of `Slintchen/AgencyOS-Scenario-Store`. Each `scenarios/<slug>/` contains `manifest.json`, `project.json` and optionally `cover.png`. Missing or invalid covers show the centered platform logo. After updating the checkout, allow 30 seconds for catalog refresh. Without a configured checkout only local shares appear.

## Personal backups

- To use GitHub, [create an empty private repository](https://github.com/new). If the first write fails to initialize the branch, add a README. [Create a fine-grained token](https://github.com/settings/personal-access-tokens/new) with an expiry date, select only this repository, and grant Contents read and write with default Metadata access. In Profile or the sync panel, enter `owner/repository`, the token and a separate local passphrase of at least ten characters. Connect and save. The browser encrypts the token locally and requests GitHub directly. Unlock each time you open the panel. Configure the same repository on the next device to retrieve `AgencyOS/studio.json` and `AgencyOS/map.json`. The prototype limits each file to 32 MiB. Files are plaintext and Git history retains past versions. Keep the repository private. Removing a local connection neither revokes the token nor deletes files. Revoke exposed tokens on GitHub.

In a regular Edge window, open the HTTPS site or local preview and use the address bar installation action. The workspace also displays an install button when the browser offers one. The standalone window still needs access to the site on startup.
