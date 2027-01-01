# AgencyOS · TRPG Platform

[简体中文](../README.md) | **English**

**Platform package** `v1.1.0-beta.1` · **Public API contract** `1.62.0` · **Rules module SDK** `0.3.17` · **Theme manifest format** `1`

**[Public beta](releases/2027-01-01-beta.md):** If a button is hard to find, an action takes too many steps, or something looks off, [open an issue](https://github.com/Slintchen/AgencyOS/issues/new). You don't need to diagnose a bug or propose a fix.

AgencyOS is an independent tabletop role-playing platform with a Web app and a standalone API. It ships **Triangle Agency** and **Call of Cthulhu 7th Edition** (*Face the Abyss*) and can load third-party rules modules. Official and independent clients use the same public `/api/v1` and event protocol.

**On Windows, open your server’s address in a browser to join a session.** The standalone Windows client is not currently available to the public. The older Flutter version lacks many features of the current web app.

[Quick start](#quick-start) · [Deployment](#deployment) · [Documentation](#documentation)

![AgencyOS home page](verification/homepage.jpg)

## Features

| Area | Highlights |
| --- | --- |
| Platform | Module lobby, themes, profiles, and a shortcut to the most recently visited table if it is still accessible. |
| Triangle Agency · built in | [Private branches and company sites](ta-branches.md), one agent per player per company, company mail and announcements, mission recruitment, room chat, server dice and QA, individual reports and GM settlement. |
| Face the Abyss · built in | Multiple investigators, [Excel import](coc7-xlsx-support.md), Keeper review, an optional [Keeper handbook](coc7-play.md#handbook), [rule suggestions and personal recaps](coc7-play.md#studio-suggestions), private chat and rolls, NPCs, [combat](coc7-play.md) and optional BGM. |
| Scenario Studio | [Write chapters and branches](studio.md), preview the player view, and publish a private snapshot. A full project contains Keeper notes and spoilers. |
| Second screen | Sign in to the same server and account on both devices. In a supported session, open the phone’s second-screen view to follow the map or check a sheet. It starts read-only and respects seat permissions. |
| Generic tables · optional | Platform-managed hosting, seats, start and end, with optional declarative sheets and [private scenario releases and chapter resources](scenario-resources.md). |
| Shared table components | Generic and module-managed tables can opt into chat and roll history, PDF / Markdown rulebooks, a shared clue board, [tactical maps](tactical-map.md) and NPC automation independently. |
| Generic Troupe (`dice-chat`) · optional playable module and SDK example | Reusable character-sheet templates, a built-in sample, backgrounds and widget styling, and supported Dice! commands. This module enables peer hosting by default. |

Modules share accounts, **not** character resources or campaigns. Each module implements its own rules; complex or unresolved rulings stay with the GM or Keeper.

### Try Generic Troupe before writing a module

[Generic Troupe (`dice-chat`)](../examples/modules/dice-chat/README.md) is both a runnable SDK example and a full-featured generic module you can use for actual sessions. It already brings together hosting and joining tables, chat and dice, reusable custom character-sheet templates, a personal sheet bookshelf, shared rulebooks, a clue board and multi-scene tactical maps. If you do not need a dedicated rules implementation, try it first. If it is close to what you need, use it as the base for your own module instead of starting from scratch.

## Related repositories

The [main repository](https://github.com/Slintchen/AgencyOS) is enough to self-host. The [D&D 5e module](https://github.com/Slintchen/AgencyOS-DND) and [Scenario Store catalog](https://github.com/Slintchen/AgencyOS-Scenario-Store) are optional and have their own terms. To build a mobile client, combine this repository’s Web sources with [AgencyOS-Mobile](https://github.com/Slintchen/AgencyOS-Mobile) and the native [Android](https://github.com/Slintchen/AgencyOS-Android) or [HarmonyOS](https://github.com/Slintchen/AgencyOS-HarmonyOS) host.

## Quick start

Requirements: Node.js **22+**, npm and MongoDB. Run from the repository root. Windows:

```powershell
npm ci
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm run db:setup
npm run db:start
npm run dev
```

Web: **http://localhost:5173**. API: **http://127.0.0.1:3001/api/v1**. On other operating systems, provide MongoDB yourself or use `docker compose up -d mongodb`. Start only one database on port 27017.

There is no default administrator password. Use an unregistered email address and the [server CLI](development.md#create-a-gm) to create the first platform GM; public registration creates players. Then open **Module hall → System settings** to manage hosting per module, create GMs, reset accounts, configure SMTP and [install declarative or executable SDK packages](module-sdk.md#14-where-to-put-modules-on-a-server). See [development](development.md) for instructions, configuration and required source files, and [Deployment](#deployment) below to run the platform on a server.

Table music is off by default. Operators can enable [a licensed library, anonymous public NetEase access, or both](music-library.md#english). Set `AGENCY_MUSIC_NETEASE=public` for NetEase search and playlist import. Neither source requires a music account or Cookie. Listeners stream directly; a search result does not guarantee playback.

Legacy CoC7 music is optional. Follow [music setup](coc7-music.md); `npm run dev` does not start that separate service. Keepers may optionally [sign in with their own NetEase Cookie](music-cookie.md) to request tracks permitted by their account, including entitled VIP tracks. Cookie storage requires a private server encryption key; credentials are never sent to players. Unset `COC7_NETEASE_API_URL` if you do not deploy the service; the labelled public-link fallback does not guarantee every song is playable.

Custom dice, Luck spending, recall, NPC speech and combat rounds are covered by the [CoC7 play guide](coc7-play.md).

To try the optional troupe module or theme, add the relevant setting to the server's `.env` and restart:

```dotenv
AGENCY_MODULES=./examples/modules/dice-chat/index.ts
AGENCY_THEMES=./examples/themes/coc7-clue-board
```

## Deployment

- **New server:** [Linux installation](deployment.md) covers a small-group setup and a full systemd/nginx setup.
- **Existing packaged systemd installation:** use [packaged updates and rollback](packaged-deployment.md). When upgrading from before Module SDK `0.3.0`, read [sheet migration and rollback](sheet-migration.md) first.
- **Third-party rules modules:** see [where to put server modules](module-sdk.md#14-where-to-put-modules-on-a-server).

Use HTTPS and keep MongoDB and the API listener private. Proxy `/api/` and `/socket.io/` and expose only the built Web files. Keep the pinned rules data on the server: copying just `dist/` is not sufficient.

## Documentation

| I want to… | Start here |
| --- | --- |
| Develop or self-host | [Development guide](development.md), [Linux deployment](deployment.md) |
| Write a server-side rules module | [Rules module SDK](module-sdk.md), [Generic Troupe: use it or build on it](../examples/modules/dice-chat/README.md) |
| Design a platform theme | [Theme SDK](themes.md), [clue-board example](../examples/themes/coc7-clue-board/README.md) |
| Build a Web, desktop or CLI client | [Client tutorial](client-development.md), [JavaScript example](../examples/client/README.md), [PowerShell example](../examples/powershell/README.md) |
| Check an API, capability or version | [Bundled OpenAPI snapshot](../contracts/openapi-v1.json), [error codes](../contracts/errors-v1.json), [changelog](api-changelog.md), [compatibility policy](api-compatibility.md) |
| Browse rules, clients and release notes | [Documentation index](README.md) |

Use `GET /api/v1/protocol` for the target server's capabilities and `GET /api/v1/openapi.json` for installed-module routes, which are not all in the bundled snapshot. The client examples are not production SDKs.

## Repository and validation

```text
apps/server/       Fastify, MongoDB and TA Socket.IO server
apps/web/          React / TypeScript / Vite client
packages/module-sdk/ Rules module SDK forwarding package (@agencyos/module-sdk)
contracts/         Reviewed OpenAPI, error-code and theme JSON Schema snapshots
examples/modules/  Runnable sample rules module (dice-chat)
examples/themes/   Runnable sample theme (coc7-clue-board)
examples/powershell/ Independent non-JavaScript HTTP client
examples/client/   Dependency-free HTTP integration example
docs/              Development, SDK, integration, release and verification docs (docs/README.md)
knowledge-base/    Rule summaries, references and design decisions
sources/           Pinned server-side material; contains spoilers
scripts/           Database, music and knowledge-base utilities
```

```powershell
npm run build
npm run test:web
npm run test:contract
npm run api:check
npm run kb:validate
```

Tests require MongoDB and use disposable, separately named test databases. Platform CI checks rule snapshots, the public API and the independent PowerShell client. Developers with access to the WinUI project can also run the [C# integration check](desktop.md#c-reference-client).

## Contributors

[Doby (@doby00221-hub)](https://github.com/doby00221-hub) built the original [standalone Dice! bridge](../examples/modules/dice-chat/DICE-BRIDGE-README.md) and redrew the base body and modular layers for [AgencyOS-64px](../apps/server/assets/character-packs/README.md).

[All contributors](https://github.com/Slintchen/AgencyOS/graphs/contributors)

## License and attribution

Original program code is **AGPL-3.0-or-later** with [additional terms](../apps/web/public/licenses/AGPL-ADDITIONAL-TERMS.txt) on attribution, origin and names: [LICENSE](../LICENSE). Anyone may use, fork and earn money with it; whoever distributes a modified version, or lets others use one over a network, must offer those users its complete source. The [example clients](../examples) stay under the [MIT License](../examples/LICENSE). The site's art design, including the AgencyOS logo, is © [亚楠观光团团长](https://space.bilibili.com/14678542) under **[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)**. Official art resources come from the official Triangle Agency third-party resource library and remain © Haunted Table, LLC. Scope of each: [software, art and third-party boundaries](../SOFTWARE_LICENSE.md). Fonts, rulebooks, translations and other third-party materials retain their own rights and licenses. HarmonyOS Sans attribution appears in the application's About page; [original font license](../apps/web/public/fonts/harmonyos-sans/LICENSE.txt).

Triangle Agency is by Haunted Table and relevant authors; Call of Cthulhu belongs to Chaosium and relevant rights holders. This project is not affiliated with either publisher. Source priority and pinned revisions are recorded in the [knowledge base](../knowledge-base/README.md). Do not relicense third-party rules as software or expose server-only source material to clients.
