# 公开离线快照接口

[English](offline-snapshots.md) | **简体中文**

契约 **1.1.0**，可选能力 **`offline.snapshot-v1`**；最低客户端契约仍为 1.0.0。所有客户端均可用普通 Bearer 会话调用 `GET /api/v1/offline/snapshot?module=ta|coc7`，没有官方客户端专属凭证。旧 v1 服务器返回 404 时，禁用 CoC 持久离线阅读。

标准 `{data}` 中返回 `schemaVersion:1`、`module`、服务端核验的公开 `account`、`generatedAt`、`expiresAt`、`resources:[{path,value}]` 和 `policy:{readOnly:true,clearOnLogout:true,excluded:[...]}`。精确字段见 [OpenAPI](../contracts/openapi-v1.json)。`module` 必填，非法输入为 400，会话失效为 401；响应为 `Cache-Control: private, max-age=0, must-revalidate` 和 `Vary: Authorization`。

| 规则 | 快照 v1 资源键（`resources[].path`） | 权限与范围 |
| --- | --- | --- |
| TA | `/catalog`、玩家 `/characters/me` 或 GM `/gm/characters`、`/missions` | 卡片与在线 `/ta/...` 读权限一致；任务仅摘要，玩家仅已发布或已参加的任务。注：快照 `schemaVersion: 1` 为保持兼容沿用未带 `/ta` 前缀的资源键，不等同于在线 HTTP 路径 `/ta/...`。 |
| CoC7 | `/coc7/catalog`、`/coc7/characters`、`/coc7/scenarios` | 玩家本人卡、GM 可读取的全部卡；剧本仅公开摘要，不含参与者审核资料，`canStart:false` |

不包含聊天／私聊、GM／守密人任务笔记、NPC、受限档案、媒体、音乐凭证或音源。摘要不等同于完整在线任务对象。离线仅供查阅，不允许掷骰、伪造服务端结果或用过期状态提交写入。

有效期取 **24 小时与当前会话到期时间的较早者**。缓存按服务器／账号／规则／资源隔离，逐条保存有效期。退出或 401 时清除该账号的缓存及离线身份，撤销正在运行的缓存写入，避免迟到响应恢复数据。恢复网络后先用 `/auth/me` 核验身份，再启用写入。原生客户端重启后的离线查看要求用户选择“记住登录”、加密保存的令牌仍有效，且已有未过期的服务端快照；SQLite 不存令牌。

原 CoC 接口继续 `private, no-store`，不能据此快照权限保存其他响应。第三方客户端遵守同样约定；不合规客户端自行复制的本地文件无法由服务器远程擦除。

平台用 `npm run test:contract` 验证快照。按[客户端联调说明](desktop.zh-CN.md)设置 `AGENCY_WINUI_ROOT` 后运行 `npm run verify:csharp-client`，用独立 WinUI 客户端调用两套快照，并按公开契约校验响应。
