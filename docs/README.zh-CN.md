# AgencyOS 文档总览

[English](README.md) | **简体中文**

**平台版本**：`v1.1.0-beta.1` · **公开 API 契约**：`1.62.0` · **模块 SDK**：`0.3.17` · **主题格式**：`1`

本索引汇总面向开发者、部署者、模块与主题作者及客户端开发者的仓库文档，不收录本地工作笔记或私有部署记录。

---

## 1. 入门与部署

| 文档 | 说明 | English |
| --- | --- | --- |
| [剧本工作室与个人备份](studio.zh-CN.md) | 内容块、Markdown、本地保存、云同步与应用安装 | [Guide](studio.md) |
| [项目说明](../README.md) | 平台概览、功能简介和快速启动 | [README](overview.md) |
| [开发与部署指南](development.zh-CN.md) | 本地开发环境、环境变量、MongoDB 与运行命令 | [Guide](development.md) |
| [Linux 部署](deployment.zh-CN.md) | 首次安装：简易方案与 systemd/nginx 完整方案 | [Linux Deployment](deployment.md) |
| [Linux 打包更新与回滚](packaged-deployment.zh-CN.md) | 现有 systemd 服务器的打包升级与一键回滚 | [Packaged deployment](packaged-deployment.md) |
| [桌内配乐](music-library.md) | 授权曲库、网易云匿名搜索与导入、直连播放及回退 | [Table music](music-library.md#english) |
| [旧版调查背景音乐部署](coc7-music.md) | 可选网易云 API Enhanced 本地服务搭建 | — |
| [守密人网易云 Cookie 登录](music-cookie.zh-CN.md) | 服务端加密密钥配置与 VIP 音源边界 | [Music cookie](music-cookie.md) |

---

[三角机构分公司、官网与旧数据升级](ta-branches.zh-CN.md)

## 2. 扩展开发 SDK（模块与主题）

| 文档 | 说明 | English |
| --- | --- | --- |
| **[模块 SDK 指南](module-sdk.zh-CN.md)** | `@agencyos/module-sdk`（`0.3.17`）清单、通用桌、工作室适配器、角色卡、上下文服务、OpenAPI 契约与安全边界 | **[Module SDK](module-sdk.md)** |
| [外部骰娘](../examples/modules/dice-chat/DICE-BRIDGE-README.zh-CN.md) | 独立 Dice!、OneBot v11 和桌内接入 | [Dice bridge](../examples/modules/dice-chat/DICE-BRIDGE-README.md) |
| **[平台主题 SDK 指南](themes.zh-CN.md)** | `theme.json`（`format: 1`）首页/大厅布局、配色、样式表规范与校验方法 | **[Theme SDK](themes.md)** |
| [战棋地图](tactical-map.zh-CN.md) | 通用团开局、角色卡绑定、分场景视野与模块接入 | [Tactical maps](tactical-map.md) |
| [`@agencyos/module-sdk` 包说明](../packages/module-sdk/README.zh-CN.md) | 仓库内包解析方式与许可边界 | [Package README](../packages/module-sdk/README.md) |
| [示例规则模块（通用团 `dice-chat`）](../examples/modules/dice-chat/README.zh-CN.md) | 含通用桌、自定义样板/背景图/统一控件外观、书架与斜杠骰令的完整参考模块 | [Sample module](../examples/modules/dice-chat/README.md) |
| [示例主题（深渊线索板 `coc7-clue-board`）](../examples/themes/coc7-clue-board/README.zh-CN.md) | 同时定制首页、线索板大厅、工作区外框与样式表的完整主题示例 | [Example theme](../examples/themes/coc7-clue-board/README.md) |
| [角色卡迁移说明（SDK `0.3.0`）](sheet-migration.zh-CN.md) | 从 SDK `0.2.x` 迁移到模块自有角色卡存储与干跑报告 | [Sheet migration](sheet-migration.md) |

---

## 3. 公开 API 契约与第三方客户端

| 文档 | 说明 | English |
| --- | --- | --- |
| [第三方客户端开发教程](client-development.zh-CN.md) | 从登录、协议协商到实时推送的完整接入步骤 | [Tutorial](client-development.md) |
| [剧本资源](scenario-resources.zh-CN.md) | 私有发布版、章节可见范围与实桌沙盘工程部署 | [Scenario resources](scenario-resources.md) |
| [公开 API 版本兼容约定](api-compatibility.zh-CN.md) | 版本号规则、弃用窗口与兼容保证 | [Compatibility](api-compatibility.md) |
| [API 变更日志](api-changelog.zh-CN.md) | 公开契约 `1.0.0` 至 `1.60.0` 历次版本变更记录，含[桌内配乐协议](client-development.zh-CN.md#table-music) | [Changelog](api-changelog.md) |
| [公开离线快照接口](offline-snapshots.zh-CN.md) | 离线快照结构、权限与过期策略 | [Offline snapshots](offline-snapshots.md) |
| [OpenAPI 3.1 快照](../contracts/openapi-v1.json) | 内置契约快照；目标服务的运行时 OpenAPI 还包含选装模块路由 | — |
| [可运行 HTTP 示例](../examples/client/README.zh-CN.md) | 无外部依赖的端到端 HTTP 集成示例 | [HTTP example](../examples/client/README.md) |
| [独立 PowerShell 7 客户端](../examples/powershell/README.zh-CN.md) | CI 契约验真使用的非 JavaScript 独立客户端 | [PowerShell client](../examples/powershell/README.md) |

---

## 4. 内置规则模块与客户端参考

| 文档 | 说明 | English |
| --- | --- | --- |
| [三角机构 API 参考](../apps/server/API.md) | `ta` 模块接口与数据模型详细说明 | — |
| [CoC7「直面深渊」API 参考](../apps/server/COC7_API.md) | `coc7` 模块建卡、审卡、NPC 与调查接口说明 | — |
| [CoC7 调查掷骰与战斗接口](coc7-play.zh-CN.md) | [主持手册](coc7-play.zh-CN.md#handbook)、掷骰、燃运、NPC 发言、法术与典籍、追逐、战斗轮、分组射击与战技 | [CoC7 play](coc7-play.md) |
| [CoC7 Excel 人物卡支持列表](coc7-xlsx-support.md) | `.xlsx` 人物卡模板识别、字段覆盖与安全限制 | — |
| [Windows 客户端现状](desktop.zh-CN.md) | 独立客户端暂不对外开放，Windows 用户请使用网页版。 | [Windows client status](desktop.md) |
| [规则知识库索引](../knowledge-base/README.md) | 规则摘要、来源固定版本与设计决策 | — |
| [软件、美术与第三方材料许可](../SOFTWARE_LICENSE.md) | AGPL、MIT、CC BY-SA 4.0 与第三方规则书权利边界 | — |

---

## 5. 发布记录、历史验收与设计备忘

- **发布记录**：
  - [2027-01-01 · `v1.1.0-beta.1`（公开测试）](releases/2027-01-01-beta.zh-CN.md)（[EN](releases/2027-01-01-beta.md)）
  - [2026-12-26 · `v1.0.1-rc.3`（剧本商店与跨夜续团）](releases/2026-12-26-scenario-store.zh-CN.md)（[EN](releases/2026-12-26-scenario-store.md)）
  - [2026-12-14 · `v1.0.1-rc.2`（棋子目录与行走动画）](releases/2026-12-14-token-catalog.zh-CN.md)（[EN](releases/2026-12-14-token-catalog.md)）
  - [2026-12-14 · `v1.0.1-rc.1`（沙盘与调查沙盘）](releases/2026-12-14-tactical-maps.zh-CN.md)（[EN](releases/2026-12-14-tactical-maps.md)）
  - [2026-12-05 · `v1.0.0-rc.4`（通用团工作台）](releases/2026-12-05-generic-troupe-hub.zh-CN.md)（[EN](releases/2026-12-05-generic-troupe-hub.md)）
  - [2026-11-26 · `v1.0.0-rc.3`（CoC 羊皮纸主题）](releases/2026-11-26-coc-parchment.zh-CN.md)（[EN](releases/2026-11-26-coc-parchment.md)）
  - [2026-11-24 · Web 界面重制与弹窗草稿](releases/2026-11-24-agency-web.zh-CN.md)（[EN](releases/2026-11-24-agency-web.md)）
  - [2026-11-16 · CoC7 调查与战斗](releases/2026-11-16-coc7-play.zh-CN.md)（[EN](releases/2026-11-16-coc7-play.md)）
- **历史验收与存档**：
  - [首版验收场景](acceptance.md) · [TA 本地验证记录](verification.md) · [CoC7 本地验证记录](coc7-verification.md)
  - [Windows 客户端 P0 验收记录](windows-client-p0-acceptance.zh-CN.md)（[EN](windows-client-p0-acceptance.md)）· [WinUI 历史状态](windows-client-status.md)
  - [Electron 原型存档](desktop-electron-archive.zh-CN.md)（[EN](desktop-electron-archive.md)）· [Electron 历史验收](desktop-verification.md)
- **设计参考与术语**：
  - [「AgencyOS风格」平台视觉规范与模块美术](visual-direction.md) · [参考图字段与实现映射](reference-fields.md) · [语雀译本术语对照](terminology-migration.md)
