# AgencyOS v1.0.1-rc.2

**English** | [简体中文](2026-12-14-token-catalog.zh-CN.md)

This release candidate brings a per-account token catalog and walking tokens to tactical maps, redesigns the character generator, and gives hosts a right-click menu and spawn point groups.

## Tokens and tools

- **Token catalog** in the sidebar keeps each account's own tokens: up to 50 generated and 10 uploaded, counted separately. Cards walk on hover. The detail view plays every direction, picks single frames, and lets you rename, edit, replace, export and delete. Uploaded sprite sheets show every frame before saving. The token binding dialog lists your own tokens.
- **Redesigned character generator**: a stage with direction, playback and speed controls sits beside tabbed parts and colours. The workshop page, the map editor, the table room and the catalog share it.
- **Map editor** opens from the sidebar as a workspace page in the workspace's day, night and hall themes. The standalone page keeps its dark look.

## At the table

- **Walking tokens**: tokens with a walking sprite sheet walk their route on grid moves instead of jumping. Moves by other people walk too, and several tokens can walk at once. Portals, group transfers and deployment still jump. Players see another token walk only when its starting cell is in their sight.
- **Host right-click menu**: a host's right-click on a map cell opens the platform's own menu instead of the browser's. From it the host can hide objects or reveal them to everyone or one player, block sight, place a temporary prop, and set a light or a spawn point. Submenus mark what the cell already has. 场景格设置… opens the full dialog. The menu also works from the keyboard.
- **Spawn point groups**: the map editor's spawn point panel lists each group with its colour and count. Hosts can pick a group to place into, rename it, or delete the whole group (undoable). Each point shows its group colour and name on the map. The table map shows hosts the same colours and names, and the group transfer panel highlights the chosen group.

## Fixes

- The spawn point group field was squeezed to a sliver with no visible text. It now has its normal width and the label 分组.
- In CoC rooms, the map dialogs' buttons had dark ink on a dark fill. They are readable again.

## API and upgrading

- **Public API contract `1.22.0`** adds `tokens.library-v1` (the `/tokens` catalog) and an optional `from` field on tactical tokens so clients can play walks. Both are additive, and older clients need no changes. [API changelog](../api-changelog.md) · [Tactical map integration](../tactical-map.md)
- Upgrading from `v1.0.1-rc.1` needs no data migration. Existing tables and maps work as before.
