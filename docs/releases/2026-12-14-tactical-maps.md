# AgencyOS v1.0.1-rc.1

**English** | [简体中文](2026-12-14-tactical-maps.zh-CN.md)

This release candidate brings opt-in tactical maps to Generic Troupe and CoC7, alongside a map editor, character tools, and platform GM settings.

## Tactical maps

- **Generic Troupe** supports free play, shared rounds, and ordered turns. Character-sheet templates can bind a token’s movement, vision, resources, and downed conditions. The drawer, floating panel, and separate window follow the Troupe’s day and night themes.
- **CoC7 investigation maps** let keepers prepare scenes and deploy investigators and NPCs during recruitment. Investigator tokens follow the character sheet’s MOV and health status. Keepers can delegate NPC control, approve carried lights, and advance map rounds independently of CoC7 combat rounds.
- **Visibility and split parties** support party-wide, individual, and faction fog of war. Maps can block sight with walls, retain explored terrain, selectively reveal hidden objects, and move split groups between scenes.

## Map and token creation

- **Map editor** supports up to 256 cells per side, layers, autotiles, multi-scene projects, and full-image imports. Hosts can position tokens on a grid or enable free movement.
- **Character generator and artist workspace** support LPC and chibi pixel art. Token designs can also use standard PNG sprite sheets. [Original investigation tiles](https://github.com/Slintchen/AgencyOS/releases/tag/assets-investigation-v1.0.0)

## Platform administration and module integration

- **Platform GM settings** cover module hosting policies, user and platform GM accounts, outgoing mail, and confirmation before installing complete SDK module packages.
- **Independent table features** let modules opt into chat, rulebooks, clue boards, tactical maps, and NPC automation. Generic Troupe provides shared rulebooks, a clue board, and sheet templates with customizable backgrounds and widgets.
- **Public API contract `1.21.0` and module SDK `0.3.2`** add `tables.tactical-v1` and the `table:tactical` notification. Clients use the current account to fetch their own view. [API changelog](../api-changelog.md) · [Tactical map integration](../tactical-map.md)

## Upgrading

Hosts turn on tactical maps per table or scenario. Existing tables continue through their usual workflows. For the first upgrade from an SDK `0.2.x` deployment, read the character-sheet migration and rollback guide. [Sheet migration](../sheet-migration.md) · [Packaged deployment](../packaged-deployment.md)
