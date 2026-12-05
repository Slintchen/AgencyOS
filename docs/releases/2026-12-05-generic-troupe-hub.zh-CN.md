# AgencyOS v1.0.0-rc.4

[English](2026-12-05-generic-troupe-hub.md) | **简体中文**

本候选版整合了通用多模块平台基础设施、中立模块大厅与账号会话体系，以及升级后的通用团选装模块（`dice-chat` `0.4.0` / SDK `0.2.6`），带来 GM 与玩家平级开桌及样板库、总览工作台、已持有角色卡书架与单立绘组件校验。

## 平台与公开 API（`1.4.0` → `1.14.0`，SDK `0.2.6`）

- **规则模块架构与通用桌。** 新增 `GET /modules`（`modules.v1`、`modules.card-v1`）支持内置与 `AGENCY_MODULES` 安装模块，新增平台托管通用桌与桌内聊天（`tables.generic-v1`、`tables.chat-v1`）、模块声明角色卡（`sheets.v1`）及全接口字段白名单视图。
- **平台掷骰、主持授权与按桌推送。** 新增平台掷骰服务（`dice.v1`）、临时主持授权与可选多 GM 模式（`grants.v1`）、CoC7 私人剧本（`coc7.private-scenarios`）、三角机构 `/api/v1/ta` 前缀路由（`ta.prefixed-routes`，旧无前缀路径保留至 `2027-06-01`）以及按桌实时推送频道（`tables.push-v1`、`coc7.push-v1`）。
- **浏览器会话恢复与账号资料。** 新增可选 `keepSignedIn` HttpOnly Cookie 会话恢复（`auth.browser-session-v1`），新增 `PATCH /auth/me` 修改昵称/签名与 `POST /auth/password` 修改密码（`auth.profile-v1`）。
- **模块 SDK `0.2.6`。** 清单 `tables` 新增可选 `peerHosting`（允许模块独立于全局 `OPEN_HOSTING` 将 GM 与玩家置于平级开桌地位），`ModuleDice` 新增 `actorStats(actorId)` 返回单账号按模块统计的掷骰概况。详见[API 变更日志](../api-changelog.zh-CN.md)。

## Web 工作区与通用团工作台（`dice-chat` `0.4.0`）

- **中立模块大厅与账号体验。** 新增 `/workspace` 模块大厅（支持模块自定义卡面材质与封面）、全站夜间模式、独立模块外壳、保持登录会话恢复及个人资料与密码设置页，同时保持各规则模块懒加载边界（R6）。
- **通用团 GM 与玩家平级开放。** 在 `dice-chat` 中取消 GM/授权门槛，所有登录用户均可自由创建可复用角色卡样板并发起新桌，创建者即成为该桌的桌级 GM。
- **总览工作台。** 通用团默认进入个人总览工作台，集中展示参团数、已持有角色卡数（含带立绘统计）、带团数、自建样板数、个人掷骰统计（总次数、大成功/大失败次数与比率、最近掷骰时间）以及近期活跃桌、角色卡与样板快捷入口。
- **已持有角色卡书架。** 侧边栏新增「已持有角色卡」标签，以书架形式跨桌展示本人拥有的全部通用团角色卡：有立绘的以立绘为封面，无立绘的使用默认精装封面，封面标题显示所属团标题，支持只读弹窗查阅与直达所属桌。
- **像素风样板编辑器与 Dice! 骰令。** 支持二维拖拽拼装与有框/无框卡面样式；前后端统一限制每张角色卡最多包含 **1 个立绘组件**；支持桌内样板发布版本保护、每桌独立默认骰面（`1–1000`）以及 `/r`、`/ra`、`/rh`、`/st` 骰令（含 `_pendingDice` 原子提交与提交后系统消息补发）；修复像素主题下 `.p-tabs` 出现多余竖向滚动条的问题。

## 部署与验证

- 公开 API 契约为 **1.14.0**（最低客户端契约 **1.0.0**），模块 SDK 为 **0.2.6**。从 `v1.0.0-rc.3` 升级无需手动迁移数据库。
- 服务器升级请使用附件中的完整部署包（`triangle-agency-platform-v1.0.0-rc.4.tar.gz`）及对应 SHA-256 校验文件。参见[打包部署](../packaged-deployment.zh-CN.md)。
- 已完整通过 `format:check`、`lint`、`kb:validate`、`test:release`、`build`、`test:web`（28/28）、`api:check`、全量严格契约测试（`test:contract`，178/178）及独立 PowerShell 客户端验证（`verify:independent-client`，10/10 流程、74 项接口响应校验）。
