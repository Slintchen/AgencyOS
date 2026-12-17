# Scenario Studio and personal backups

**English** | [简体中文](studio.zh-CN.md)

Open Scenario Studio from the hall, Generic Troupe overview or table list. Name the project and opening chapter. Recent projects show chapter counts and timestamps, with search above four entries. Reopening restores your last chapter, outline or appendix. Copies retain independent notes, branches and assets. Use the project menu to create, reopen, duplicate or export a project. Search the collapsible chapter list by number or title. Branches use stable chapter IDs. The editor has no chapter count limit. Browser storage and memory determine practical capacity.

Player preview includes public descriptions, dialogue and choices. The outline, appendix, host notes, staging cues and linked resources stay in the editor. Staging cues are text only. Use the chapter menu to exchange Markdown with co-authors, retaining the block headers and blank lines. This format includes secrets. For a full handover, export the complete project first. Plain Markdown import splits on level-one headings and treats prose as public. Public Markdown export includes descriptions and dialogue from **every chapter**, including spoilers.

In a bound generic table, open Current chapter to read its public text. Only the current host sees the notes. Trying choices in the editor preview does not advance a live table. Never share a complete bookshelf file as a player handout.

Autosave checks for changes every ten seconds and stores changes locally in IndexedDB. Ctrl / Cmd + S saves manually. Switching projects saves the current draft. Local drafts are shared by users of the same site and browser profile. Export before clearing site data or changing devices or origins.

## Personal shelf and free scenario store

Upload a complete studio project and an optional cover in Profile → Bookshelf, or choose Export to bookshelf next to Project in the studio toolbar. Confirm completion, then select a cover or skip it. Download and import a local copy to edit the work again. Each upload creates a private entry. The GM enables storage and adjusts the default 50 MiB allowance per user in System Settings. Usage counts UTF-8 project bytes plus the normalized PNG. A single project may be up to 100 MiB plus a 2 MiB cover. Configure reverse proxy request limits accordingly. Reducing the quota preserves existing works. Disabling storage pauses private reads and community shares. Standalone maps stay local or in personal GitHub backups. Legacy platform snapshots are read-only.

Sharing requires a completed work, distribution permission, credit, summary and license. Signed-in users can download all resources and host secrets. Withdrawing a share cannot revoke downloaded copies. Export the submission ZIP for separate repository review. Opening a copy preserves the original. There are no payments.

Set `AGENCY_SCENARIO_STORE` to the root of a read-only checkout of `Slintchen/AgencyOS-Scenario-Store`. Each `scenarios/<slug>/` contains `manifest.json`, `project.json` and optionally `cover.png`. Missing or invalid covers show the centered platform logo. After updating the checkout, allow 30 seconds for catalog refresh. Without a configured checkout only local shares appear.

## Personal backups

- To use GitHub, [create an empty private repository](https://github.com/new). If the first write fails to initialize the branch, add a README. [Create a fine-grained token](https://github.com/settings/personal-access-tokens/new) with an expiry date, select only this repository, and grant Contents read and write with default Metadata access. In Profile or the sync panel, enter `owner/repository`, the token and a separate local passphrase of at least ten characters. Connect and save. The browser encrypts the token locally and requests GitHub directly. Unlock each time you open the panel. Configure the same repository on the next device to retrieve `AgencyOS/studio.json` and `AgencyOS/map.json`. The prototype limits each file to 32 MiB. Files are plaintext and Git history retains past versions. Keep the repository private. Removing a local connection neither revokes the token nor deletes files. Revoke exposed tokens on GitHub.

In a regular Edge window, open the HTTPS site or local preview and use the address bar installation action. The workspace also displays an install button when the browser offers one. The standalone window still needs access to the site on startup.
