# Scenario Studio and personal backups

**English** | [简体中文](studio.zh-CN.md)

Open Scenario Studio from the module hall. Use the project menu to create, reopen, duplicate or export a project. Search the collapsible chapter list by number or title. Branches use stable chapter IDs. The editor has no chapter count limit. Browser storage and memory determine practical capacity.

Player preview includes public descriptions, dialogue and choices. The outline, appendix, host notes, staging cues and linked resources stay in the editor. Staging cues are text only. Use the chapter menu to exchange Markdown with co-authors, retaining the block headers and blank lines. This format includes secrets. For a full handover, export the complete project first. Plain Markdown import splits on level-one headings and treats prose as public. Public Markdown export includes descriptions and dialogue from **every chapter**, including spoilers.

Autosave checks for changes every ten seconds and stores changes locally in IndexedDB. Ctrl / Cmd + S saves manually. Switching projects saves the current draft. Local drafts are shared by users of the same site and browser profile. Export before clearing site data or changing devices or origins.

The studio cloud button and the map project dialog offer manual transfers. Each destination holds the latest studio snapshot and the latest map snapshot, including private notes and all project assets. Upload only authorized materials. Confirm before replacing an existing backup. Restoring creates a new local script or stages a map for review. The prototype does not merge edits or automatically upload on save.

- Platform GMs can enable private storage under System Settings. It defaults to off, with a 12 MiB request limit including JSON overhead. Disabling it retains snapshots and suspends access. Operators may be able to read stored data.
- To use GitHub, [create an empty private repository](https://github.com/new). If the first write fails to initialize the branch, add a README. [Create a fine-grained token](https://github.com/settings/personal-access-tokens/new) with an expiry date, select only this repository, and grant Contents read and write with default Metadata access. In Profile or the sync panel, enter `owner/repository`, the token and a separate local passphrase of at least ten characters. Connect and save. The browser encrypts the token locally and requests GitHub directly. Unlock each time you open the panel. Configure the same repository on the next device to retrieve `AgencyOS/studio.json` and `AgencyOS/map.json`. The prototype limits each file to 32 MiB. Files are plaintext and Git history retains past versions. Keep the repository private. Removing a local connection neither revokes the token nor deletes files. Revoke exposed tokens on GitHub.

In a regular Edge window, open the HTTPS site or local preview and use the address bar installation action. The workspace also displays an install button when the browser offers one. The standalone window still needs access to the site on startup.
