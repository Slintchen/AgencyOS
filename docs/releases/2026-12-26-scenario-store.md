# AgencyOS v1.0.1-rc.3

**English** | [简体中文](2026-12-26-scenario-store.zh-CN.md)

This candidate separates leaving for the night from closing a table. To try it out, download the test scenario *The Fourth Ferry Bell* (第四声渡铃), open a generic table, take a break in chapter two and return to the same table to choose an ending.

## Taking a break and closing a table

- Hosts of generic, Triangle Agency and CoC7 tables can leave a local reminder for their most recent table. It is not sent to chat, does not pause other players and does not follow the host to another device.
- Before closing, hosts see what happens to chat, rulebooks, maps and exports for that type of table. Completed CoC7 tables are visible only to the keeper and players seated at closure.

## Writing, sharing and running a scenario

- Studio supports chapters, branches, editable map sources and multiple rulesets. Export separate host notes and player handouts to Markdown, editable Word or PDF via the print dialog.
- The free store separates local sharing from cross-site submissions. Authors can prepare a submission, update an existing entry or request removal. A repository maintainer reviews changes. If the edition or license changes before download, refresh and review it again.
- CoC7 hosts can open a table from a frozen release. Players can join with their original investigator or a copy. Keepers can switch chapters and maps, read aloud and distribute clues. Map events suggest changes; the keeper decides whether to apply them.

## API and deployment

- Public API contract `1.57.0`, module SDK `0.3.13`. Clients can discover edition checks via `storage.scenario-repository-v1`. [API changelog](../api-changelog.md)
- To list repository entries, set `AGENCY_SCENARIO_STORE` to the read-only repository root containing `scenarios/`. Complete projects include host notes and spoilers. [Studio and store](../studio.md) · [Upgrades and rollback](../packaged-deployment.md)
