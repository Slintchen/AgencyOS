# AgencyOS Documentation Index

**English** | [简体中文](README.zh-CN.md)

**Platform release**: `v1.1.0-beta.1` · **Public API contract**: `1.62.0` · **Module SDK**: `0.3.17` · **Theme format**: `1`

This index covers repository documentation for deployers, module and theme authors, and client developers. It does not include local working notes or private deployment records.

---

## 1. Getting Started & Deployment

| Document | Summary | 简体中文 |
| --- | --- | --- |
| [Studio and backups](studio.md) | Blocks, Markdown, local saves, cloud transfers and app installation | [中文指南](studio.zh-CN.md) |
| [Project README](overview.md) | Platform overview, features and quick start | [项目说明](../README.md) |
| [Development & Deployment Guide](development.md) | Local setup, environment variables, MongoDB and dev scripts | [开发与部署指南](development.zh-CN.md) |
| [Linux Deployment](deployment.md) | New installations: small-group and full systemd/nginx setups | [Linux 部署](deployment.zh-CN.md) |
| [Packaged Linux Updates](packaged-deployment.md) | Tarball release updates and rollback for existing systemd hosts | [打包更新与回滚](packaged-deployment.zh-CN.md) |
| [Table music](music-library.md#english) | Licensed library, anonymous NetEase search and import, direct playback and rollback | [桌内配乐](music-library.md) |
| [Legacy CoC7 Music Service](coc7-music.md) | Optional local NetEase Cloud Music API service setup (Chinese) | — |
| [Keeper NetEase Cookie Login](music-cookie.md) | Server-side encryption key setup and VIP audio boundaries | [守密人网易云 Cookie 登录](music-cookie.zh-CN.md) |

---

[Triangle Agency branches, company sites and migration](ta-branches.md)

## 2. Extension SDKs (Modules & Themes)

| Document | Summary | 简体中文 |
| --- | --- | --- |
| **[Module SDK Guide](module-sdk.md)** | `@agencyos/module-sdk` (`0.3.17`) manifest, generic tables, Studio adapters, sheets, context services, OpenAPI contract and security boundaries | **[模块 SDK 指南](module-sdk.zh-CN.md)** |
| [Dice bridge](../examples/modules/dice-chat/DICE-BRIDGE-README.md) | Standalone Dice!, OneBot v11 and table integration | [外部骰娘](../examples/modules/dice-chat/DICE-BRIDGE-README.zh-CN.md) |
| [Tactical maps](tactical-map.md) | Set up a table, bind sheets, split parties and integrate modules | [战棋地图](tactical-map.zh-CN.md) |
| **[Platform Theme SDK Guide](themes.md)** | `theme.json` (`format: 1`) home/hall layouts, palettes, stylesheets and validation | **[平台主题 SDK 指南](themes.zh-CN.md)** |
| [`@agencyos/module-sdk` Package README](../packages/module-sdk/README.md) | In-repo package forwarding and license boundary | [包说明](../packages/module-sdk/README.zh-CN.md) |
| [Sample Module (`dice-chat`)](../examples/modules/dice-chat/README.md) | Complete reference module with generic tables, custom templates/backgrounds/widget styling, bookshelf and slash commands | [示例规则模块](../examples/modules/dice-chat/README.zh-CN.md) |
| [Example Theme (`coc7-clue-board`)](../examples/themes/coc7-clue-board/README.md) | Complete theme customizing home page, clue-board hall, workspace shell and stylesheet | [示例主题](../examples/themes/coc7-clue-board/README.zh-CN.md) |
| [Character Sheet Migration (SDK `0.3.0`)](sheet-migration.md) | Upgrading from SDK `0.2.x` to module-owned sheet storage and dry-run report | [角色卡迁移说明](sheet-migration.zh-CN.md) |

---

## 3. Public API Contract & Third-Party Clients

| Document | Summary | 简体中文 |
| --- | --- | --- |
| [Third-Party Client Tutorial](client-development.md) | End-to-end guide from sign-in and capability discovery to realtime sync | [第三方客户端开发教程](client-development.zh-CN.md) |
| [Scenario resources](scenario-resources.md) | Private releases, chapter visibility and installing a tactical setup at a table | [剧本资源](scenario-resources.zh-CN.md) |
| [Public API Compatibility Policy](api-compatibility.md) | Versioning rules, deprecation windows and compatibility guarantees | [公开 API 版本兼容约定](api-compatibility.zh-CN.md) |
| [API Change Log](api-changelog.md) | Contract history from `1.0.0` through `1.60.0`, including the [table music protocol](client-development.md#table-music) | [API 变更日志](api-changelog.zh-CN.md) |
| [Public Offline Snapshots](offline-snapshots.md) | Offline snapshot structure, permissions and expiry | [公开离线快照接口](offline-snapshots.zh-CN.md) |
| [OpenAPI 3.1 Snapshot](../contracts/openapi-v1.json) | Bundled contract snapshot; target server OpenAPI also includes its installed-module routes | — |
| [Runnable HTTP Example](../examples/client/README.md) | Dependency-free end-to-end HTTP integration example | [HTTP 示例](../examples/client/README.zh-CN.md) |
| [Independent PowerShell 7 Client](../examples/powershell/README.md) | Non-JavaScript independent client used by CI contract verification | [独立 PowerShell 客户端](../examples/powershell/README.zh-CN.md) |

---

## 4. Built-in Modules & Client References

| Document | Summary | 简体中文 |
| --- | --- | --- |
| [Triangle Agency API Reference](../apps/server/API.md) | Detailed `ta` module endpoints and data models (Chinese) | — |
| [CoC7 API Reference](../apps/server/COC7_API.md) | Detailed `coc7` module endpoints and data models (Chinese) | — |
| [CoC7 Play & Combat API](coc7-play.md) | [Keeper handbook](coc7-play.md#handbook), dice, Luck, NPC speech, spells and tomes, chases, combat turns, volleys and maneuvers | [CoC7 调查掷骰与战斗接口](coc7-play.zh-CN.md) |
| [CoC7 Excel Sheet Support List](coc7-xlsx-support.md) | Supported `.xlsx` templates, imported fields and safety checks (Chinese) | — |
| [Windows client status](desktop.md) | Use the web app on Windows. The standalone client is not currently public. | [Windows 客户端现状](desktop.zh-CN.md) |
| [Knowledge Base Index](../knowledge-base/README.md) | Rule summaries, pinned source revisions and design decisions (Chinese) | — |
| [Software, Art & Third-Party Licenses](../SOFTWARE_LICENSE.md) | AGPL, MIT, CC BY-SA 4.0 and third-party material boundaries (Chinese) | — |

---

## 5. Releases, Verification & Historical Records

- **Release notes**:
  - [2027-01-01 · `v1.1.0-beta.1` (Public Beta)](releases/2027-01-01-beta.md) ([中文](releases/2027-01-01-beta.zh-CN.md))
  - [2026-12-26 · `v1.0.1-rc.3` (Scenario Store & Session Handoffs)](releases/2026-12-26-scenario-store.md) ([中文](releases/2026-12-26-scenario-store.zh-CN.md))
  - [2026-12-14 · `v1.0.1-rc.2` (Token Catalog & Walking Tokens)](releases/2026-12-14-token-catalog.md) ([中文](releases/2026-12-14-token-catalog.zh-CN.md))
  - [2026-12-14 · `v1.0.1-rc.1` (Tactical Maps)](releases/2026-12-14-tactical-maps.md) ([中文](releases/2026-12-14-tactical-maps.zh-CN.md))
  - [2026-12-05 · `v1.0.0-rc.4` (Generic Troupe Hub)](releases/2026-12-05-generic-troupe-hub.md) ([中文](releases/2026-12-05-generic-troupe-hub.zh-CN.md))
  - [2026-11-26 · `v1.0.0-rc.3` (CoC Parchment)](releases/2026-11-26-coc-parchment.md) ([中文](releases/2026-11-26-coc-parchment.zh-CN.md))
  - [2026-11-24 · Web Redesign & Dialog Drafts](releases/2026-11-24-agency-web.md) ([中文](releases/2026-11-24-agency-web.zh-CN.md))
  - [2026-11-16 · CoC7 Play & Combat](releases/2026-11-16-coc7-play.md) ([中文](releases/2026-11-16-coc7-play.zh-CN.md))
- **Verification & archives**:
  - [Initial Acceptance Scenarios](acceptance.md) · [TA Verification](verification.md) · [CoC7 Verification](coc7-verification.md) (Chinese)
  - [Windows Client P0 Acceptance](windows-client-p0-acceptance.md) ([中文](windows-client-p0-acceptance.zh-CN.md)) · [WinUI Status](windows-client-status.md)
  - [Electron Prototype Archive](desktop-electron-archive.md) ([中文](desktop-electron-archive.zh-CN.md)) · [Historical Electron Verification](desktop-verification.md)
- **Design references & terminology (Chinese)**:
  - [Platform visual standard and module art](visual-direction.md) · [Reference Field Mapping](reference-fields.md) · [Terminology Migration](terminology-migration.md)
