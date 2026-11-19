# AgencyOS · Triangle Agency Platform

**English** | [简体中文](README.zh-CN.md)

A non-official **Triangle Agency** tabletop platform with a separate **Call of Cthulhu 7th Edition** module, *Face the Abyss*. Independent API server, Web client and a native **C# / WinUI 3 Windows client under development**. Third-party clients use the same versioned API. The Electron prototype has been retired.

The native Windows client is maintained in **[triangle-agency-client-winui](https://github.com/Slintchen/triangle-agency-client-winui)**, with [English](https://github.com/Slintchen/triangle-agency-client-winui/blob/main/README.md) and [简体中文](https://github.com/Slintchen/triangle-agency-client-winui/blob/main/README.zh-CN.md) guides. This platform repository retains a Windows compatibility-validation snapshot during migration. The separate [Qt client](https://github.com/Slintchen/triangle-agency-client-qt) has its own implementation and documentation.

![Corporate landing page](docs/verification/homepage.jpg)

## Features

- Corporate homepage, onboarding, separate GM login, dashboards, internal mail, announcements and permission-filtered archives.
- Triangle Agency: one character per player, ARC abilities, QA, portraits, work/life tracks, document unlocks and GM grants; mission recruitment, room chat, server dice, individual reports and GM settlement.
- Face the Abyss: multiple investigators, five attribute sets, point-buy scenarios, XLSX import, occupation templates, assets, inventory and mandatory card review before opening.
- CoC investigations: private NPCs and local OCR, percentile dice, growth, state announcements, private conversations and private rolls, exports, selectable Keeper narration and NetEase API Enhanced BGM.

The modules share accounts, **not** character resources or campaigns. Narrative and unresolved rules require GM/Keeper adjudication. This is not a generic rules engine or complete automation of either rulebook.

## Quick start

Requirements: Node.js **22+**, npm and MongoDB. Run from the repository root. Windows:

```powershell
npm ci
Copy-Item .env.example .env
npm run db:setup
npm run db:start
npm run dev
```

Web: **http://localhost:5173**. API: **http://127.0.0.1:3001/api/v1**. On other operating systems, provide MongoDB yourself or use `docker compose up -d mongodb`. Start only one database on port 27017.

There is no default administrator password. Create GM accounts with the server CLI; public registration creates players. See [development](docs/development.md) for instructions, configuration, required source files and deployment.

BGM is optional. Follow [music setup](docs/coc7-music.md); `npm run dev` does not start that separate service. Keepers may optionally [sign in with their own NetEase Cookie](docs/music-cookie.md) to request tracks permitted by their account, including entitled VIP tracks. Cookie storage requires a private server encryption key; credentials are never sent to players. Unset `COC7_NETEASE_API_URL` if you do not deploy the service; the labelled public-link fallback does not guarantee every song is playable.

Custom dice, Luck spending, recall, NPC speech and combat rounds are covered by the [CoC7 play guide](docs/coc7-play.md).

## Excel character sheets (CoC7)

Players import investigators from `.xlsx` character sheets (up to 4 MB). Supported templates:

| Template | Recognized by | Read through |
| --- | --- | --- |
| COC七版半自动人物卡 v1.9.5（移动端） | 人物卡 sheet layout | Fixed cells |
| COC七版规则空白卡 18.11.1 | 更新说明 version 18.11.1 | Dice-bot `.st` command, skill table headers and labels |
| COC七版规则空白卡 CY23 Plus Final | 建卡 sheet mentions CY23 | Same as above |
| 洛版空白卡 v10（洛儿 2025/10/10） | 忠诚伙伴 sheet or Luo'er credit | Same as above |
| Any other sheet with a computed `.st` command | — | Same as above (generic) |

- Attributes, Luck, HP/MP/SAN, identity, skills with their occupation/personal/growth split, specialties, background, story, items and weapons are imported; coverage varies by template.
- The occupation follows the sheet's occupation index (366 occupations, including the 18.11.1 supplements and Luo v10 extensions); the sheet's occupation cell becomes the investigator's own occupation title.
- Blank or out-of-range values are listed for the player to fill in by hand. Skill allocation is checked against the occupation and new-card rules; the results are advisory and kept for the Keeper's card review. Attributes above 99 are imported and highlighted in red during review.
- Only saved formula results are read; macros, encrypted files and oversized content are rejected.

Full details: **[Excel character sheet support list](docs/coc7-xlsx-support.md)** (Chinese).

## Documentation

| Guide | English | 简体中文 |
| --- | --- | --- |
| Project | [README](README.md) | [项目说明](README.zh-CN.md) |
| Development | [Guide](docs/development.md) | [开发指南](docs/development.zh-CN.md) |
| Third-party clients | [Tutorial](docs/client-development.md) | [接入教程](docs/client-development.zh-CN.md) |
| Runnable HTTP example | [Example](examples/client/README.md) | [示例说明](examples/client/README.zh-CN.md) |

Detailed existing references (Chinese): [TA API](apps/server/API.md), [CoC7 API](apps/server/COC7_API.md), [knowledge base](knowledge-base/README.md), [TA verification](docs/verification.md), [CoC verification](docs/coc7-verification.md), [Excel character sheet support list](docs/coc7-xlsx-support.md). [Public OpenAPI 3.1](contracts/openapi-v1.json) provides the versioned field and file contract, also served at `GET /api/v1/openapi.json`. [Compatibility policy](docs/api-compatibility.md) · [Desktop guide](docs/desktop.md) · [Independent PowerShell client](examples/powershell/README.md).

## Repository and validation

```text
apps/server/       Fastify, MongoDB and TA Socket.IO server
apps/web/          React / TypeScript / Vite client
apps/windows/      Native C# / WinUI 3 client, shared stores and detachable windows
apps/desktop/      Retired Electron prototype; excluded from release dependencies
contracts/         Reviewed OpenAPI and error-code snapshots
examples/powershell/ Independent non-JavaScript HTTP client
examples/client/   Dependency-free HTTP integration example
docs/              Development, integration and verification
knowledge-base/    Rule summaries, references and design decisions
sources/           Pinned server-side material; contains spoilers
scripts/           Database, music and knowledge-base utilities
```

```powershell
npm run build
npm test
npm run kb:validate
```

Tests require MongoDB and use disposable, separately named test databases. Latest feature verification when preparing this documentation: **50 server tests passed** (baseline); the Windows P0 candidate passes **90 Core assertions** and validates **64 real public response operations** through independent C# workflows. See the [Windows acceptance record](docs/windows-client-p0-acceptance.md) for native UI, performance and remaining physical checks; no CI status or production deployment is implied.

## License and attribution

Original program code is **GPL-3.0-or-later**: [LICENSE](LICENSE), [software and third-party boundaries](SOFTWARE_LICENSE.md). Fonts, rulebooks, translations and other third-party materials retain their own rights and licenses. HarmonyOS Sans attribution appears in the application's About page; [original font license](apps/web/public/fonts/harmonyos-sans/LICENSE.txt).

Triangle Agency is by Haunted Table and relevant authors; Call of Cthulhu belongs to Chaosium and relevant rights holders. This project is not affiliated with either publisher. Source priority and pinned revisions are recorded in the [knowledge base](knowledge-base/README.md). Do not relicense third-party rules as software or expose server-only source material to clients.
