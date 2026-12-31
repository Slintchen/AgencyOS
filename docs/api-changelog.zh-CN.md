# API 变更日志

[English](api-changelog.md) | **简体中文**

## 1.62.0 — 2026-12-31 — 好友邀请与非公开桌

- 仅当服务端公告 `social.invitations-v1` 时提供非公开选项，不得降级为公开重试。通用桌和 CoC7 仅在创建时接受 `visibility: unlisted`，不叠加密码。公共列表对主持本人也隐藏；通过 `/tables` 或 `/coc7/scenarios/page` 的 `scope=mine` 找回。三角机构仍使用分公司邀请码。
- 登录、重连或收到 `social:changed` 空通知后调用 `GET /social`。`POST /friends` 仅接受固定动作。主持通过 `POST /tables/{id}/invitations` 定向邀请，或通过 `POST /tables/{id}/invite-code` 更换、关闭非公开桌邀请码。双方通过 `POST /table-invitations/{id}/dismiss` 撤回或忽略邀请。
- `POST /table-admissions/preview` 只接受 `invitationId`、`code` 二选一。返回的 `admission` 只留内存，CoC7 选卡通过请求头 `X-Table-Admission` 传递，原报名接口通过请求体 `admission` 提交。预览不占座，不代替密码、选卡和审核。定向邀请和房间码有效期 24 小时，预览最多 10 分钟。多实例及重启须共用并持久化同一份私密的 32 字节 `AGENCY_SOCIAL_KEY_FILE`（默认首次使用自动创建 `~/.agencyos/social.key`）；更换密钥会使原房间码失效。

## 1.61.0 — 2026-12-31 — 注册邮箱验证

- 服务端公告 `auth.registration-email-v1` 时，客户端可在登录前通过 `GET /auth/registration-policy` 读取注册策略。`emailVerification` 为真时，向 `POST /auth/register/code` 提交 `email` 申请验证码，再向 `POST /auth/register` 提交六位数字字符串 `code`；重发前需等待 `retryAfterSeconds` 秒。缺少验证码返回 `409 EMAIL_VERIFICATION_REQUIRED`，验证码无效返回 `400 REGISTRATION_CODE_INVALID`。验证关闭时仍可使用原注册请求。
- 限流和服务不可用分别返回 `429 REGISTRATION_RATE_LIMIT` 和 `503 REGISTRATION_UNAVAILABLE`。`humanVerification` 当前为 `off`；`humanToken` 为预留字段，校验失败对应 `400 HUMAN_VERIFICATION_FAILED`。
- 平台 GM 可通过 `GET /admin/registration-stats` 查看发信与注册汇总，通过 `PUT /admin/registration-policy` 提交 `emailVerification` 和本人密码 `currentPassword` 修改策略。开启验证须先启用 SMTP，否则返回 `409 SMTP_REQUIRED`。

## 1.60.0 — 2026-12-30 — 网易云公开曲目

公告 `tables.music-netease-v1` 的实例允许进行中桌的主持人通过 `POST /tables/{id}/music/netease` 搜索、预览单曲或公开歌单，再通过 `PATCH /tables/{id}/music`（`action: import`）一次追加 1～30 个编号。预览不改变播放状态。每位听众直接向音源站请求公开音频，不保证每首都能播放。SDK 仍为 `0.3.17`。见[兼容说明](api-compatibility.zh-CN.md#1600)。

## 1.59.0 — 2026-12-30 — 桌内配乐与公开曲库

- SDK `0.3.17` 新增默认关闭的 `tables.features.music` 开关。公告 `tables.music-v1` 的实例提供 [8 项 HTTP 操作和仅在席成员可收的摘要事件](client-development.zh-CN.md#table-music)。`tables.music-library-v1` 表示使用[管理员维护的公开曲库](music-library.md)。
- CoC7 `1.25.0` 的新旧面板共用原有歌单和操作回执。调查封存后，旧入口也拒绝取源。见[兼容说明](api-compatibility.zh-CN.md#1590)。

## 1.58.0 — 2026-12-29 — CoC7 外部骰娘与角色卡单向同步

新增 `coc7.dice-bridge-v1`，守密人可在桌内切换骰娘。`tables.dice-bridge-sheets-v1` 让独立版 Dice! 在执行指令前接收发起人 CoC7 或通用团角色卡的合规数值。`POST /dice-bridge/tables/{tableId}/sheet` 可预约全量重同步本人的卡。OneBot v11 不自动同步。详见[连接器兼容说明](api-compatibility.zh-CN.md#1580)。

CoC7 `1.24.0` 与通用团 `0.8.0` 均使用 SDK `0.3.16`。`GET /dice-bridge/tables/{tableId}/sheet` 只返回本人同步状态和字段数（`data.state`、`data.count`）。

## 1.57.0 — 2026-12-26 — 剧本商店跨站收录

新增 `storage.scenario-repository-v1`。收录编号不随改稿而变化；工程、署名、许可、简介或有效封面改变时更新版本。列表和下载接口的增量字段见[兼容说明](api-compatibility.zh-CN.md#1570)。本站分享与独立仓库分别撤回，不代为推送 Git。

## 1.56.0 — 2026-12-26 — CoC7 规则建议与结团复盘

- CoC7 `1.23.0` 新增 `coc7.studio-suggestions-v1`，支持可选 `adaptation.mapEffects` 和 `GET`、`POST /coc7/scenarios/{id}/studio/suggestions` 的 [KP 裁定](client-development.zh-CN.md#studio-suggestions)。SDK `0.3.13` 增加可选的[地图实演步骤只读接口](module-sdk.zh-CN.md#studio-executions)。
- `coc7.studio-recap-v1` 为封存房间增加可选 `studioRecap`，TXT 与 ZIP 同步按身份提供复盘。**已结算调查仅结团时的 KP 和在席玩家可见**，未绑定工作室的桌也一样。见[兼容说明](api-compatibility.zh-CN.md#1560)。

## 1.55.0 — 2026-12-26 — 剧本规则适配

- `tables.scenario-rules-v1` 为草稿和发布版增加可选私有 `adaptation`，草稿摘要可带 `hasAdaptation`，接入模块提供 `studio.rules`。见[客户端约定](client-development.zh-CN.md#studio-rules)和[兼容说明](api-compatibility.zh-CN.md#1550)。
- [SDK `0.3.12`](module-sdk.zh-CN.md#studio-rules) 新增 `studioRules` 和主持专用当前章投影。CoC7 `1.22.0` 声明 `coc7.scenario-rules-v1`，不新增桌内动作。

## 1.54.0 — 2026-12-26 — CoC7 复制报名与章节地图

- CoC7 `1.21.0` 为 `POST /coc7/scenarios/{id}/join` 增加 `coc7.copy-enrollment-v1`，可选[复制报名](coc7-play.zh-CN.md#copy-enrollment)，默认仍用原卡。
- `coc7.chapter-maps-v1` 和 `tables.chapter-maps-v1` 支持通过 `GET` 和 `POST /tables/{id}/chapter-maps` [预览并确认换图](client-development.zh-CN.md#chapter-maps)。SDK `0.3.11` 增加可选[换图钩子](module-sdk.zh-CN.md#studio-map-switch)。见[兼容与重试约定](api-compatibility.zh-CN.md#1540)。

## 1.53.0 — 2026-12-26 — CoC7 主持手册与线索板只新增操作

- CoC7 `1.20.0` 新增 `coc7.studio-handbook-v1`，支持[读取已发线索、朗读当前章、发放线索及关联或新建 NPC](client-development.zh-CN.md#coc7-handbook)。SDK `0.3.10` 新增[仅主持可用的当前章读取](module-sdk.zh-CN.md#studio-current)。章节进度接口不变。
- `tables.board-put-once-v1` 为线索板 `put` 增加可选的 `onlyIfAbsent: true`。把全桌线索放上共享板须另行确认。见[兼容与重试约定](api-compatibility.zh-CN.md#1530)。

## 1.52.0 — 2026-12-25 — CoC7 可选工作室发布版

- CoC7 `1.19.0` 使用 SDK `0.3.9`，声明 `coc7.scenario-studio-v1`。`POST /coc7/scenarios` 支持带操作号绑定私有发布版；符合资格的用户可根据可选标记 `hasScenario`，通过现有桌接口读取当前章。见[兼容与重试约定](api-compatibility.zh-CN.md#1520)。
- `PATCH /coc7/scenarios/{id}` 仍忽略 `operationId` 和 `scenarioReleaseId`，不会改绑或改变章节进度。若传入 `scenarioReleaseId`，成功响应新增提示头 `Agency-Ignored-Fields: scenarioReleaseId`。

## 1.51.0 — 2026-12-25 — 剧本工作室适配器

- `tables.scenario-adapters-v1` 为 `GET /modules` 新增可选 `studio.launch`，并提供只检查、不保存的 `POST /scenario-studio/check`。SDK `0.3.9` 允许自管桌直接绑定私有发布版，无需转为通用桌。见[客户端兼容约定](api-compatibility.zh-CN.md#1510)和[模块接入](module-sdk.zh-CN.md#studio-adapter)。

## 1.50.0 — 2026-12-25 — CoC7 追逐

- CoC7 `1.18.0` 新增 `coc7.chase-v1`，支持徒步、载具和骑乘追逐。伤害与耗弹由 KP 另行确认，任意阶段均可直接开战。见[客户端兼容约定](api-compatibility.zh-CN.md#1500)。

## 1.49.0 — 2026-12-25 — CoC7 法术与典籍

- CoC7 `1.17.0` 新增 `coc7.mythos-v1`：个人条目、本桌进度与 KP 机密分开保存，支持施法付费、施法孤注、典籍研读和 NPC 临时施法。见[客户端兼容约定](api-compatibility.zh-CN.md#1490)。

## 1.48.0 — 2026-12-25 — CoC7 枪械与战技

- CoC7 `1.16.0` 新增 `coc7.advanced-combat-v1`：选择弹匣规格与伤害段、由 KP 逐组确认射击、辅助裁定近战战技。见[客户端兼容约定](api-compatibility.zh-CN.md#1480)。

## 1.47.0 — 2026-12-25 — CoC7 理智与成长

- 新增可选的本桌理智与疯狂、技能成长来源、可复办批次。见[兼容约定](api-compatibility.zh-CN.md#1470)。

## 1.46.0 — 2026-12-25 — CoC7 标准对抗与孤注一掷

- 可选标准对抗会话与失败检定孤注申请。见[兼容约定](api-compatibility.zh-CN.md#1460)。

## 1.45.0 — 2026-12-25 — CoC7 事后关联对抗

- 本桌 KP 可选两条已有骰，在原频道发布裁定。见[兼容约定](api-compatibility.zh-CN.md#1450)。

## 1.44.0 — 2026-12-24 — CoC7 调查生命周期

- 新增保位重提、KP 清退、结团卡面快照、带图片的离线记录包、剧本与调查员分页、个人统计。见[兼容约定](api-compatibility.zh-CN.md#1440)。

## 1.43.0 — 2026-12-24 — CoC7 战斗控制台

- `coc7.combat-console-v1`：KP 可战中调整属性、接管 NPC，并在开战或战中选择纯口胡。见[客户端兼容约定](api-compatibility.zh-CN.md#1430)。

## 1.42.0 — 2026-12-24 — CoC7 战斗救治

- `coc7.combat-treatment-v1`：急救和医学可以选择任意阵营的伤者。见[客户端兼容约定](api-compatibility.zh-CN.md#1420)。

## 1.41.0 — 2026-12-24 — CoC7 第一阶段规则加固

- 增加公开检定和 NPC 检定幂等重试、守密人战后恢复裁定、专长成长锁定、武器槽隔离、枪械分类，以及找掩体确认后才掷攻击骰。
- 更新 CoC7 公开投影和恢复裁定接口。见[客户端兼容约定](api-compatibility.zh-CN.md#1410)。

## 1.40.0 — 2026-12-24 — 由主持决定是否允许兼职

- `tables.multiclass-v1`：支持此规则的模块允许主持在开桌时设置 `allowMulticlass`。见[客户端兼容约定](api-compatibility.zh-CN.md#1400)。

## 1.39.0 — 2026-12-24 — SDK 包升级

- `admin.sdk-upgrade-v1`：确认升级时须回传预览中的 `upgradeFrom`。若加载失败，可恢复上一版模块包，不回滚业务数据。见[客户端兼容约定](api-compatibility.zh-CN.md#1390)。

## 1.38.0 — 2026-12-24 — SDK 随包网页

- `admin.sdk-web-v1` 支持一次上传服务端和[独立网页](module-sdk.zh-CN.md#14-服务器上的模块放置位置)，以及为同版包补装网页。预览新增可选 `web`、`addWeb`，含网页的确认请求须传 `trustWeb: true`。

## 1.37.0 — 2026-12-24 — 按桌选择规则版与建卡引导

- `tables.rule-sets-v1` 与[模块 SDK 0.3.7](module-sdk.zh-CN.md#rule-sets) 支持同一模块提供多套规则。`GET /modules` 返回 `sheets.kinds[].ruleSet`。仅声明规则版的模块要求 `POST /tables` 传入 `ruleSet`。选定的规则版显示在桌视图中，并参与开桌幂等校验。
- Web 让主持开桌选版，按版筛选玩家卡和 NPC 卡。服务端拒绝无效的开桌选择（`400 TABLE_RULE_SET`）和不匹配的角色卡（`400 TABLE_RULE_MISMATCH`）。入座请求格式和剧本发布版选择不变。见[客户端兼容约定](api-compatibility.zh-CN.md#1370)。
- `sheets.creation-v1` 为 `GET /modules` 新增可选 `sheets.kinds[].creation`，提供建卡字段和预设。`POST /sheets` 与服务端字段校验不变。

## 1.36.0 — 2026-12-23 — 选用私有发布版重新开桌

- `tables.scenario-releases-v1` 新增 `GET /scenario-studio/releases?module={id}`。作者可分页查询本人的发布版摘要，按需用 `draftId` 限定同一稿，无需下载正文。发布和 `POST /tables` 请求不变。见[两版开三桌示例](scenario-resources.zh-CN.md#replay)。
- 修正章节权限：未开团就直接结团时，玩家的 `hasScenario` 仍为假，也不能通过 `GET /tables/{id}/scenario` 读取章节。

## 1.35.0 — 2026-12-23 — 章节资源与实桌演出

- `tables.scenario-resources-v1` 为工作室私有草稿和发布版新增可选 `library`。章节按 ID 复用地图、人物和线索。仅本章 `publicResources` 中的资源说明对玩家公开。服务端检查引用、必要能力和地图工程。
- `tables.tactical-setup-v1` 新增 `PUT /tables/{id}/tactical-setup`。招募中的桌由主持逐一绑定玩家卡，安装便携工程或绑定发布版的本章地图。地图 `version` 与事件 `revision` 一起递增。开桌和换章都不会自动安装地图。
- `enter_scene` 新增可选的 `ids`，可等指定棋子到齐再触发。通用桌开团时复查事件引用；若玩家退桌导致事件引用的棋子失效，开团会被拒绝（`409 TACTICAL_EVENT_REFERENCE`）。
- 新增暗角渐退 `weather.effect: "fade"` 与模块授权的 `manage.exhaust`，后者仅耗尽本回合移动额度，不扣角色卡资源。模块 SDK **0.3.6**，通用团 **0.7.1**。
- 收紧玩家事件可见范围：迟到不补发，历史不回放。只呈现获准的 `currentStep`；跳过演出仍结算状态变化。见[章节资源与双人牢房示例](scenario-resources.zh-CN.md)。

## 1.34.0 — 2026-12-17 — 每桌沙盘事件状态

- 新增 `tables.tactical-events-v1` 及每桌事件定义、预演、读取、手动触发与步骤控制接口。
- 沙盘回合、区域进入与传送触发和地图状态在同一乐观锁写入中提交。触发条件记录、分支锁和步骤状态按桌隔离并可重连恢复。
- 事件定义支持有序嵌套条件链。新增主持人专用变量读写接口，变量分全局与地图作用域，按类型校验并按桌持久化；内置沙盘回合与可配置 UTC 偏移时间。
- 新增服务端事件投影。玩家接口只返回触发时授权的演出文本，主持备注、动作负载与未触发事件不会进入玩家响应。
- 规则模块事件动作使用稳定幂等键，由模块按其规则提交真实状态；skip 跳过演出但保留状态动作结算。
- 预演会在内存中结算条件、变量和平台战棋动作，不写入状态，也不调用模块动作钩子。单次预演超过 4,096 个结算步骤时返回 `409 TACTICAL_EVENT_LIMIT`；目击者范围使用配置场景，不要求触发器也携带场景。
- 新增 `wait` 定时等待步骤（`durationMs` 50–30,000 毫秒）以及 `tactical_action` 移动后的自动动画时长等待（以主持可见的 `waitUntil` 持久化并精准定时唤醒）；`skip` 与 `preview` 都会跳过等待，但只有实桌操作写入真实状态。
- 新增 `enter_scene` 玩家进入场景触发器、`lockMovement` 演出期间锁定玩家移动（`TacticalView.movementLocked`）、`move` 调速参数（`speed` 0.25–4，自动同步服务端等待时长与前端走步速度）、`emotion` 角色纵坐标震惊跳跃（`jump: true`）与可调时长全屏白光渐变闪光（`weather.durationMs` 50–5,000 毫秒，默认 200 毫秒）。

## 1.33.0 — 2026-12-17 — 开桌选骰与连接管理

新增 `tables.dice-bot-setup-v1`。支持聊天且声明 `<模块 ID>.dice-bridge-v1` 的通用桌模块可在 `POST /tables` 传入 `diceBotId`，省略即使用内置掷骰。只可选用自己的个人骰娘或平台级骰娘。`PATCH /dice-bridge/bots/{botId}` 接收 `{name,description}`。个人连接由所有者编辑和撤销，平台级连接由平台 GM 管理。原有桌绑定接口保留。

## 1.32.0 — 2026-12-17 — 剧本工作室与章节权限

通用团首接 `tables.scenario-studio-v1` 与 `<模块 ID>.scenario-studio-v1`。新增个人剧本、只读发布版和桌进度接口。桌视图的 `hasScenario` 表示当前用户可读取本桌章节。玩家只能获得当前章节的标题、编号与公开文本。参见[接入说明](client-development.zh-CN.md#scenario-studio)。

## 1.31.0 — 2026-12-17 — 个人剧本书架与共享商店

`storage.scenario-shelf-v1` 增加 `/bookshelf` 与 `/scenario-store`，仅接收完整剧本。`PUT /admin/cloud-storage` 支持可选的 `quotaMiB`。旧版 `/cloud/{kind}` 保留读取，写入返回 410。

## 1.30.0 — 2026-12-17 — 个人工程备份

新增 `storage.private-backups-v1`，用于登录用户手动备份地图、剧本及素材。平台 GM 默认关闭。详见[兼容约定](api-compatibility.zh-CN.md)。不改变桌内可见性。

## 1.29.0 — 2026-12-17 — 公司内部通讯

- 新增 `ta.company-comms-v1`。内部邮件、公告与通知使用 `X-TA-Branch`，工作台预览和通讯录以本公司身份为准。Socket.IO 通知连接使用 `auth.taBranchId`，缺省为总公司，`null` 关闭通知。
- 旧通讯数据归入总公司。公告可在员工加入前发布，邮件收件人按发送时的成员名单固定。见[分公司说明](ta-branches.zh-CN.md)。

## 1.28.0 — 2026-12-17 — 三角机构分公司与平台首页

- `ta.branches-v1` 新增公司列表、创建、邀请加入及官网编辑。三角机构业务请求增加 `X-TA-Branch`。无此请求头的旧客户端使用总公司，未入职账号须先接受邀请。
- `mission:updated` 收窄到外勤房间，任务列表改用 REST 刷新。旧卡和历史任务原位归入总公司。升级前请阅读[迁移与回退说明](ta-branches.zh-CN.md)。
- 首页主题增加 `platform` 布局，原 `agency` 官网可通过 `triangle-agency` 主题主动选择。

## 1.26.0 — 2026-12-16 — 地图棋子使用内置素材

- 新增 `tables.dice-bridge-channels-v1`：全桌、场景、阵营按虚拟群分发，`botPrivate:true` 私聊骰娘，`builtin:true` 继续使用通用团内置骰。请同步更新连接器及宿主。
- 新增 `tables.pack-pawns-v1`。棋子的 `sprite` 可以是内置素材包的配方 `pack1:agencyos-64px:{体型}:{部件}[:{配色}]`，最长 160 字符，发布场景时的棋子和 `design` 都接受。视图原样返回。写法和画法见[棋子外观](tactical-map.zh-CN.md#棋子外观)。
- 服务端只检查写法和素材包 ID，不检查包里有没有这些部件。写错或用了其他素材包时返回 `409 TACTICAL_RULE`。用其他素材包做的形象照旧以 PNG 精灵图经 `design` 提交。
- 沙盘棋子目录不变，`POST /tokens` 仍只接受 `lpc1:` 和 `mini1:` 配方。
- 追加式更新，已有地图无须迁移。不认识这种配方的客户端画自己的普通棋子，并原样保留该值。旧服务端会以 `409 TACTICAL_RULE` 拒绝这种配方，发布前请先检查能力。

## 1.25.0 — 2026-12-16 — 场景与阵营频道

- 新增 `tables.scene-chat-v1`。沙盘设置增加 `sceneChat`（默认关闭，主持可在开团前后随时开关）。开启后每个场景有自己的聊天频道，全桌频道保留。`TacticalView.supports.sceneChat` 表示本桌模块是否参与，省略 `settings.sceneChat` 的旧客户端不会改变它。
- 同一设置还让沙盘上的每个阵营拥有跨场景的频道，玩家分属两个以上阵营时才开放。玩家的阵营以自己角色的棋子为准，没有时以移交给他的棋子为准。
- `GET /tables/{id}/channels` 返回调用者现在能用的频道 `{sceneChat, scenes: [{id, name, players}], factionChat, factions: [{name, players}]}`。玩家只得到自己可见棋子所在的场景，`players` 为 `null`；能读取桌内秘密的人得到所有场景和在场玩家。收到 `table:tactical` 或重连后重新读取。`sceneChat` 为 false 时 `scenes` 仍会列出场景，因为那里之前的消息还能读到；只有 `sceneChat` 为 true 时才能把场景作为发送目标。`factions` 对玩家只含自己所属的阵营，对能读取桌内秘密的人含所有有玩家的阵营；只有 `factionChat` 为 true 时才能把阵营作为发送目标。`sceneChat` 关闭时 `factions` 为空。
- 消息与掷骰增加 `scene` `{id, name}` 或 `faction`（阵营名），全桌内容两者均为 `null` 或不带。发送时可带 `scene` 或 `faction`：`POST /tables/{id}/messages`、`POST /dice/rolls`、卡面动作、通用团指令与卡面快捷骰，以及 CoC7 的消息、图片（查询参数）、各类检定和自定义骰。开始战斗只接受 `scene`。两者最多带一个，都省略即发到全桌。
- 读取 `GET /tables/{id}/messages`、`GET /tables/{id}/rolls` 和 CoC7 消息时，可用 `channel=table`、`scene={id}` 或 `faction={名称}` 筛选。不筛选时返回自己能读的全部频道。
- **谁能读到。** 玩家只读到自己**现在**所在场景里、**说出时自己在场**的内容；后来者读不到之前的内容，离开后不再返回，回到场景可继续读取。在场以棋子为准，与是否在线无关。阵营同理：只读到自己属于该阵营时说出的内容，而且现在仍属于该阵营。桌结束后，各人可回看自己听到过的内容。历史、游标、掷骰记录、单条掷骰、图片、导出和推送使用同一规则；自己掷出的骰子始终可按 ID 读取。关闭设置不会放宽已有消息的读者。
- 新增错误 `409 SCENE_CHAT_OFF`、`403 SCENE_CHAT_FORBIDDEN`、`404 SCENE_NOT_FOUND`、`403 FACTION_CHAT_FORBIDDEN`、`409 FACTION_CHAT_OFF`（其他阵营没有玩家，或该阵营没有玩家）、`400 CHANNEL_AMBIGUOUS`（同时带了 `scene` 和 `faction`）。被拒绝的内容不会改发全桌，请让用户重新选择频道。
- CoC7 的状态、成长、背包和幸运记录发到该调查员所在场景。在场景内开始的战斗带 `scene`，`GET /coc7/scenarios/{id}/combat` 对既不在场也未参战的玩家返回 `null`。私聊不受影响。
- 旁观的平台 GM 也可以调用 `POST /coc7/scenarios/{id}/messages/updates`，与读取消息一致；此前返回 403。
- SDK `0.3.4` 新增 `tables.features.sceneChat`（默认随聊天与沙盘开启，可单独关闭）和 `ctx.tactical.scenes`。通用团 `0.7.0`、CoC7 `1.9.0` 参与。三角机构没有沙盘，保持不变。
- 追加式更新，默认关闭。未适配的客户端照常收发全桌消息，也只会收到自己能读的场景消息。

## 1.24.0 — 2026-12-16 — 外部骰娘

- 新增 `tables.dice-bridge-v1`，平台提供 `/dice-bridge` 下的连接器、个人与全局骰娘、桌内选用、收件箱和回执 API。通用团声明 `dice-chat.dice-bridge-v1`，外部暗骰指令公开，私聊结果仅发起人可读。旧客户端仍可使用公开聊天。详见[双模式接入说明](../examples/modules/dice-chat/DICE-BRIDGE-README.zh-CN.md)。

## 1.23.0 — 2026-12-15 — 角色素材包

- 新增 `tokens.character-packs-v1`。登录后可 `GET /character-packs` 读取清单与分享开关、`GET /character-packs/{id}` 下载 ZIP。平台 GM 可 `POST /admin/character-packs`（multipart `file`，201）、`DELETE /admin/character-packs/{id}` 和 `PUT /admin/character-packs/sharing`（`{sharing: boolean}`，默认关闭）。个人包与角色卡离线传输，旧客户端不受影响；仅成品走原有上传棋子接口。[制作规格](artist/character-packs.zh-CN.md)

- 目录内置 CC0-1.0 素材包 `agencyos-64px`。GM 不能覆盖或下架该保留 ID（409 `CHARPACK_RESERVED`）。

## 1.22.0 — 2026-12-14 — 沙盘棋子目录

- 新增 `tokens.library-v1`：每个账号保存自己的战棋棋子外观。`GET /tokens` 按新到旧列出，附 `counts` 和 `limits`。`POST /tokens {kind, name, sprite}` 保存一个（201）：`generated` 为生成器配方（`lpc1:…` 或 `mini1:…`），`uploaded` 为 3 列 5 行精灵图的 PNG data URL（`96×160` 或 `192×320`，不超过 300 KB）。每个账号最多保留 50 个生成的和 10 个上传的棋子，两类互不占用（`409 TOKEN_LIMIT`）。
- `PATCH /tokens/{tokenId} {name?, sprite?, version?}` 改名或替换外观，外观必须仍是同一类（`400 TOKEN_KIND`），`version` 过期返回 `409 TOKEN_VERSION`。`DELETE /tokens/{tokenId}` 删除并释放名额。别人的棋子一律 `404 TOKEN_NOT_FOUND`。
- 上传的精灵图从 `imageUrl` 读取，即 `GET /tokens/{tokenId}/image?v={sha256}`：一年内不变，`ETag` 为哈希，`If-None-Match` 命中时返回 `304`；`v` 过期返回 `409 TOKEN_STALE`。用到桌上时仍走原有的 `design` 操作，提交配方或精灵图的 data URL。
- 战棋视图的棋子可带 `from` `{x, y}`，即它上一次网格移动的出发格，供客户端播放行走动画。传送点、集体传送和部署会清除它。他人的棋子只在出发格处于玩家视野内时才带。忽略它的客户端照旧把每次移动显示为瞬移。
- 追加式更新，不显示棋子目录或行走动画的客户端无需修改。

## 1.21.0 — 2026-12-14 — 战棋地图

- 新增 `tables.tactical-v1`、`GET/POST /tables/{id}/tactical` 以及失效通知 `table:tactical`。请求、响应与冲突处理见[战棋地图](tactical-map.zh-CN.md)。按当前身份重取个人视图，禁止向其他用户复用。
- SDK `0.3.2` 开放 `tables.features.tacticalMap`，新增 `tables.tactical` 和 `tables.tacticalCards`。通用团 `0.6.0` 和 CoC7 `1.8.0` 分别按桌和剧本启用。CoC7 直接使用剧本 ID，保留原有审卡、战斗与线索板，未启用自定义规则书。三角机构保持不变。
- 追加式更新，旧模块默认关闭，旧客户端可忽略新能力。无须迁移已有桌或角色卡。

## 1.20.0 — 2026-12-13 — 平台 GM 系统设置

- `admin.settings-v1`：新增仅限平台 GM 的 `/admin` 接口，提供开桌策略、账号目录、创建 GM、重置密码、SMTP 设置与测试、声明式模块包安装。`GET /modules` 的 `tables.openHosting.policy` 为可选覆盖值；未设置时保留已有清单、部署与授权行为。开桌以 `GET /auth/me` 的 `canLaunch` 为准。已开的桌不转移主持权。
- `auth.temporary-password-v1`：重置会注销该账号的旧会话。临时密码有效期 30 分钟，普通登录返回 `409 TEMPORARY_PASSWORD`，原登录请求增加 `newPassword` 后才能获得会话。旧客户端可在 Web 完成首次改密；其他登录不变。
- `admin.sdk-packages-v1`：完整 SDK ZIP 上传只返回 202 预览，须由平台 GM 明示信任、核对摘要、输入本人密码后另行确认。`GET /admin/settings` 新增 `sdkModules`。声明式安装仍返回 201。

## 1.19.0 — 2026-12-13 — 独立桌内组件

- 新增 `tables.features-v1`、`tables.auto-combat-v1`。`GET /modules` 的 `tables.features` 为解析后的开关。旧的 `tables.chat`、`tables.rulebooks`、`tables.board` 同步保留；未声明时原有通用桌行为不变。自管桌按需启用，沿用相同的桌 ID、权限、HTTP 接口和事件。未启用的组件仍返回对应的 404，不要根据 `generic` 判断。
- 三角机构、CoC7 仅启用线索板，不接入自定义规则书，保留各自聊天。SDK 0.3.1 将 NPC 自律驱动独立提供给模块。CoC7 的手操、数据、路由不变；关闭该组件后请求自动模式返回 `409 COC_AUTO_COMBAT_DISABLED`。战棋和平台音乐未开放。无需迁移。
- `coc7.npc-combat-lines-v1`：NPC 档案可选 `combatLines`，`GET /modules` 提供 `npcLinePresets`。CoC7 自律轮换敌对阵营，有调查员参战时全员失能即在当前应对结算后结束。SDK 不提供 CoC7 战斗规则，其他模块须自行实现。

## 1.18.0 — 2026-12-10 — 通用桌线索板

兼容新增。不显示线索板的客户端无需修改。

- **线索板**，新能力 `tables.board-v1`。每张通用桌（`GET /modules` 对使用通用桌流程的模块新给出 `tables.board`: true）有一块全桌共享的白板。坐标范围是两个方向的 -1000 到 1000（x 向右、y 向下），客户端打开时以 (0, 0) 为中心。`GET /tables/{id}/board` 返回 `BoardChange`（`tableId`、`seq`、`locked`、`reset`、`objects`、`deleted`），能读这张桌的人都能读，桌结束后也可以：不带 `?since=`（或 `since` 早于最近一次清空、或大于当前编号）时 `reset` 为 true，`objects` 是整块板；带 `since` 时是那之后的变化：对象现在的样子和删掉的 id。`seq` 给板的每次变化编号 1、2、3……（还没画过时为 0）。
- **对象**（`BoardObject`，按 `kind` 区分，都有 `id`、`createdBy`、`createdAt`、`updatedBy`、`updatedAt`、`seq`）：`stroke`（笔迹：`x`、`y`，`points` 是从 (x, y) 起的 `[dx, dy, 压力]` 三个一组，最多 1500 个点，`pressure` 为 true 表示压力来自压感笔，`color`，`width` 1–48）、`rect`（方框：`x`、`y`、`w`、`h`、`color`、`width`，`fill` 为颜色或 null）、`arrow`（箭头：`x`、`y`、`dx`、`dy`、`color`、`width`）、`text`（文字：`x`、`y`，`w` 40–800，`text` 最多 2000 字，`size` 10–96，`color`）、`card`（钉住的线索卡：`x`、`y`，`w` 120–480，`h` 80–480，`title` 一行最多 80 字，`body` 最多 1000 字，`color` 为纸色；图钉在上边中点往下 10 处）和 `link`（红线：`from`、`to` 为两张不同的线索卡，`color`）。`stroke`、`rect`、`arrow`、`text` 可以带 `erase`：最多 64 条橡皮路径 `{w, p}`（橡皮宽度 1–400，`p` 是从对象 `x, y` 起的 `[dx, dy]` 点，合计最多 2000 个点）。把每条路径按宽 `w`、圆头圆角的线遮住其下的部分（SVG 蒙版即可），擦掉的地方随对象移动。颜色为小写 `#rrggbb`。除红线外都必须在坐标范围内。每块板最多 3000 个对象。不认识的种类不画。
- **绘制。**`POST /tables/{id}/board/ops {ops}` 按顺序应用 1–200 个操作，算一次变化：`{op: "put", object}`（完整对象，id 由客户端生成 UUID；没有就放上，有就整个替换）、`{op: "patch", id, set}`（改 `x`、`y`、`w`、`h`、`dx`、`dy`、`text`、`size`、`title`、`body`、`color`、`width`、`fill`、`erase` 中的几项，改后仍须合规；`erase` 给出全部路径，`[]` 表示不再擦）、`{op: "erase", id, paths}`（橡皮擦过的地方：把 `paths` 加到对象的 `erase` 上；线索卡和红线不能擦，`BOARD_KIND`）、`{op: "delete", id}`（已经不在的当作已删）和 `{op: "restore", object}`（把删掉的对象按原样放回，用于撤销；作者不变，只有作者和主持人可以；对象还在时等同 `put`）。删除线索卡时连在上面的红线一起删除。主持人和玩家可以画；每人只能改删自己放的对象，主持人可以改删全部。不能应用的操作被跳过，列在 `rejected` 里（`index`、`id`、`code`、`message`；代码 `BOARD_NOT_OWNER`、`BOARD_OBJECT_NOT_FOUND`、`BOARD_KIND`、`BOARD_INVALID`、`BOARD_OUT_OF_RANGE`、`BOARD_FULL`、`BOARD_LINK_TARGET`，以及橡皮路径超过上限时的 `BOARD_ERASE_LIMIT`：请整个删除），其余照常应用。返回这次变化（`BoardOpsResult`）；全部跳过时 `seq` 不变。`put`、`patch`、`delete`、`restore` 可以重复发送，重试是安全的；`erase` 重发会把同样的路径再加一次（看起来不变，但占用上限）。删掉的 id 不能再 `put`，只能 `restore`。笔画画完再发送。
- **主持人**用 `PUT /tables/{id}/board/lock {locked}` 锁定线索板（锁定后只有主持人能改），用 `DELETE /tables/{id}/board` 清空（桌结束后也可以；这次变化 `reset` 为 true）。
- **推送。**每次变化以 `table:board`（`BoardChange` 加 `module`）发给这张桌的频道。`seq` 比你手里的大一时应用；更旧的忽略；跳号时读取 `GET /tables/{id}/board?since={你的 seq}`。（重新）加入频道后按你的 `seq` 读取一次。
- **错误。**`403 BOARD_WRITE_FORBIDDEN`（旁观者）、`404 TABLE_BOARD_UNSUPPORTED`（自己经营桌的模块）、`409 BOARD_LOCKED`、`409 BOARD_BUSY`（约 5 秒内拿不到线索板，请重试）、`409 TABLE_STATUS`（桌结束后绘制或锁定）、`403 TABLE_HOST_REQUIRED`（锁定、清空）。

## 1.17.0 — 2026-12-10 — 通用桌规则书

兼容新增。不显示规则书的客户端无需修改。

- **规则书**，新能力 `tables.rulebooks-v1`。在通用桌上（`GET /modules` 对使用通用桌流程的模块新给出 `tables.rulebooks`: true），主持人为全桌添加规则书：PDF（`POST /tables/{id}/rulebooks/pdf`，multipart 一个文件，最大 50 MB，可加 `?title=`，否则用文件名）或 Markdown 文档（`POST /tables/{id}/rulebooks/markdown {title, markdown}`，UTF-8 最大 200 KB）。每张桌最多 10 本，合计最多 100 MB（`size` 之和；超出为 `409 RULEBOOK_STORAGE_FULL`，PDF 上传到超出处即答）。`GET /tables/{id}/rulebooks` 按添加顺序列出（`Rulebook`：`id`、`tableId`、`kind` 为 `pdf` 或 `markdown`、`title`、`size`、`sha256`、`version`、`contentUrl`、`createdBy`、`createdAt`、`updatedBy`、`updatedAt`），能读这张桌的人（主持人、玩家、旁观的平台 GM）都能读。主持人用 `PATCH /tables/{id}/rulebooks/{rulebookId} {title?, markdown?, version?}` 改名（两种都可以）或改写 Markdown（`version` 过期为 `409 RULEBOOK_VERSION`），用 `PUT /tables/{id}/rulebooks/{rulebookId}/file` 替换 PDF 的文件，用 `DELETE /tables/{id}/rulebooks/{rulebookId}` 删除。桌结束时服务端删除这张桌的规则书和文件（列表变空，频道收到 `table:rulebooks`）。部署者可以用 `AGENCY_KEEP_RULEBOOKS_AFTER_END=true` 改为保留，这时 `GET /modules` 给出 `tables.rulebooksKept`: true；保留的规则书在桌结束后仍可阅读，主持人仍能删除。无论哪种，桌结束后的其他修改都是 `409 TABLE_STATUS`，上传期间桌已结束的 PDF 替换不会生效。
- **按哈希取内容，只下载一次。**`contentUrl` 是 `GET /tables/{id}/rulebooks/{rulebookId}/content?v={sha256}`：这个版本的内容，`Cache-Control: private, max-age=31536000, immutable`，`ETag` 为哈希（带 `If-None-Match` 返回 `304`）。`v` 已不是这本书的哈希时 `409 RULEBOOK_STALE`（重新读取列表）；不带 `v` 时以 `no-cache` 返回当前内容。客户端按 id 和 `sha256` 保存每本书，只在列表给出另一个哈希时重新下载。PDF 为 `application/pdf`；Markdown 为 `text/markdown; charset=utf-8`，换行统一为 `\n`。文件的前 1 KB 内含有 `%PDF-` 才被当作 PDF 接受。
- **推送。**每次变化向这张桌的频道发 `table:rulebooks {tableId, module}`：请重新读取列表。（重新）加入频道后读取一次。
- **错误。**`400 RULEBOOK_FILE`（没有文件）、`400 RULEBOOK_KIND`（给 PDF 发 Markdown，或给 Markdown 文档发文件）、`404 RULEBOOK_NOT_FOUND`、`404 TABLE_RULEBOOKS_UNSUPPORTED`（自己经营桌的模块）、`409 RULEBOOK_LIMIT`、`409 RULEBOOK_STALE`、`409 RULEBOOK_STORAGE_FULL`、`409 RULEBOOK_VERSION`、`413 RULEBOOK_TOO_LARGE`、`413 RULEBOOK_MARKDOWN_TOO_LARGE`、`415 RULEBOOK_TYPE`。

## 1.16.0 — 2026-12-06 — 平台主题

兼容新增。不绘制主题的客户端无需修改。

- **主题**，新能力 `themes.v1`。主题改变平台首页、模块大厅或两者的外观；模块卡片保持其模块声明的样式。`GET /themes`（无需登录，缓存 5 分钟）返回 `{format, default, themes}`：清单格式（1）、用户选择之前显示的主题 id、全部已安装的主题（`Theme`：`id`、`name`、`version`、`description`、`author`、`bundled`、`stylesheet`、`home`、`hall`），内置的在前，其中每个文件名都换成了服务端上的网址。`GET /themes/{id}/files/{name}`（无需登录）原样提供主题的文件；主题或文件不存在时 `404 THEME_FILE_NOT_FOUND`。主题为每个页面选一种平台绘制的布局：首页 `agency` 或 `sections`（区块 `hero`、`features`、`quote`、`text`、`callout`），大厅 `grid`、`dossier` 或 `board`；大厅主题的 `shell` 让工作区的侧边栏和顶栏与之一致，工作区的其他页面放在大厅的纸张上。客户端把不认识的布局或区块当作不存在。`stylesheet` 只供官方 Web 客户端使用，其他客户端忽略。
- **安装主题。**平台自带 `standard`（平台首页和 `dossier` 大厅，默认）和 `simple`（平台首页和 `grid` 大厅）。部署者用 `AGENCY_THEMES`（主题文件夹，逗号分隔）安装更多主题，用 `AGENCY_DEFAULT_THEME` 设置默认主题。主题是数据（`theme.json` 和它的文件），安装主题不会在服务端运行任何代码。读不了或不符合 schema 的主题会被拒绝，原因写在服务端日志里。清单的 JSON Schema 是 [contracts/theme-v1.schema.json](../contracts/theme-v1.schema.json)；格式见 [docs/themes.zh-CN.md](themes.zh-CN.md)，完整示例见 [examples/themes/coc7-clue-board](../examples/themes/coc7-clue-board/README.zh-CN.md)。

## 1.15.0 — 2026-12-06 — 角色卡归规则模块、NPC 入座、桌结束时留卡；模块 SDK 0.3.0

对客户端，本版本是兼容新增，另有下列三处行为变化。对规则模块，SDK 0.3.0 是不兼容的版本。

- **NPC 入座**，新能力 `sheets.npc-seats-v1`。`SheetKind.hostSeat`（布尔）表示主持人能否把自己这种卡放到自己主持的桌上。`POST /tables/{id}/sheets {sheetId}` 放上一张（只有主持人，只能是本人的 `hostSeat` 卡，桌未结束；已在桌上时原样返回这张桌），`DELETE /tables/{id}/sheets/{sheetId}` 拿下一张（任一主持人；对它进行中的修改和动作先完成；不在桌上时原样返回这张桌）；两者都返回 `Table`。`Table.npcs` 按放上的顺序列出 `{sheetId, owner}`，结束后保留。`GET /tables/{id}/sheets` 先列玩家的卡，再列 NPC。NPC 的字段和玩家的卡一样按 `see` 过滤；主持人改它的 `host`、`both` 字段，执行 `host`、`both` 动作；卡主主持这张桌时也能执行 `owner` 动作。每张桌最多 50 张。一张卡在一张桌上只坐一处：把玩家带来的卡再放成 NPC，或带着已作为 NPC 坐在桌上的卡（例如以前主持时放的）报名，都是 `409 TABLE_SHEET_SEATED`。原样返回优先，桌结束后也是；否则桌已结束 `409 TABLE_STATUS`。新错误 `400 TABLE_NPC_INVALID`、`409 TABLE_NPC_LIMIT`、`409 TABLE_SHEET_SEATED`。
- **桌结束时留卡**，新能力 `sheets.snapshots-v1`。通用桌结束时，规则模块把桌上每张卡（玩家的和 NPC）按当时的样子留一份。已经结束的桌的 `GET /tables/{id}/sheets` 把这些副本只读地给结束时的主持人（主持它的平台 GM、有授权的临时主持人、多 GM 模式下发起它的玩家）：`Sheet.snapshot` 为 `{tableId, takenAt}`，`editable` 和 `tables` 为空，字段按主持人能看的 `see` 过滤。之后对卡的修改不会出现在副本里。其他能读这张桌的人得到 `[]`；本版本之前结束的桌没有副本，对所有人都返回 `[]`。结束时没能留下副本（数据库出错）时，下一次读取时补留；补留也失败时返回 `503 SHEET_UNAVAILABLE`（稍后重试），不会返回缺了副本的列表。
- **新字段：**`SheetKind.hostSeat`、`Table.npcs`、`Sheet.tables[].seat`（`player` 或 `npc`）、`Sheet.snapshot`（正常的卡为 null）。客户端照常忽略不认识的字段；要用新功能的客户端先检查能力。
- **行为变化：**（1）已经结束的桌的 `GET /tables/{id}/sheets` 对结束时的主持人返回留下的副本（以前是 `[]`）。（2）所属模块已不再安装的卡，`GET /sheets/{id}` 返回 `404 SHEET_NOT_FOUND`（以前是 `503 SHEET_UNAVAILABLE`）；已安装但未运行的模块仍是 `503`。（3）`POST /sheets` 的操作编号在每个模块内各自唯一，而不是跨模块唯一：两个模块用同一个编号会建出两张卡（以前返回 `409 SHEET_OPERATION_CONFLICT`）。`POST /tables/{id}/end`、`GET /sheets`、`POST /sheets`、`GET` 与 `PATCH /sheets/{id}` 以及卡上动作的说明写明了这些，其余没有变化。
- **卡存在哪里。**每个规则模块现在保存自己的卡；平台提供同样的接口，把每个请求交给模块处理。以前平台保存的卡（集合 `sheets`）在模块启动时复制到模块自己的集合，id 和版本不变，所以入座、链接和缓存都仍然有效。见 [docs/sheet-migration.zh-CN.md](sheet-migration.zh-CN.md)（`npm run sheets:dry-run` 试运行、在副本上演练、回退）。
- **模块 SDK 0.3.0（对模块不兼容）。**1.0 之前服务端只运行与它 SDK minor 相同的模块，所以声明 `sdk: "0.2.x"` 的模块会被拒绝（`MODULE_SDK_UNSUPPORTED`，见 `GET /modules`）；它的卡原样保留，直到装上适配 0.3 的版本。把模块迁到 0.3.0：声明 `sdk: "0.3.0"`；不要把集合 `{id}Sheets` 和 `{id}SheetSnapshots` 用于别的用途（SDK 的默认实现把模块的卡存在那里）；用过 `ctx.tables.collection`、`ctx.grants.collection` 或 `actorStats` 的 `critSuccess`／`critFail` 的模块，按下文替换。其他无需改动。新增：`ctx.sheets.provider`（默认实现，一个 `SheetProvider`）、`ctx.sheets.use(provider)`（启动时改用模块自己的实现）、`ctx.sheets.platform`（平台为模块自己的实现提供的：登记工作、掷骰、聊天、推送）、`createSheetStore` 和相关类型；`SheetKind.hostSeat`；`SheetActionCall.seat`（`player` 或 `npc`）。`ctx.sheets.get` 和 `ctx.sheets.update` 不变。内置的三角机构和 CoC7 声明 SDK 0.3.0，行为不变。
  - **上下文不再交出平台集合。**去掉了 `ctx.tables.collection`（平台的桌登记表）和 `ctx.grants.collection`（主持授权）：模块的数据放在 `ctx.storage`，平台的数据只通过服务读取。`ctx.tables` 现在只有服务的方法（`seats`、`module`、`sync`、`get`、`access`、`accessMany`、`isHost`、`refresh`、`registerModule`），原先直接读登记表的模块改用下面两个查询。服务端会检查上下文里没有任何服务暴露集合。
  - **新增，供使用通用桌流程的模块：**`ctx.tables.involving(user, {limit?})` 列出 `user` 主持、在玩、玩过或发起的本模块桌，最近变动的在前（默认 200，最多 1000）；`ctx.tables.find(user, ids)` 查出 `ids` 中属于本模块的桌（最多 1000）。两者读的都是 `GET /tables` 与 `GET /tables/{id}` 提供的桌，返回 `{table, access}`（`GenericTableEntry`），已不存在的桌（例如只剩登记记录的桌）不会出现。自己经营桌的模块调用会抛错。新增 `GenericTable.updatedAt`。
  - **`ModuleDice.actorStats(actorId)` 只计数：**返回 `{totalRolls, lastRollAt}`。0.2.6 返回的 `critSuccess` 和 `critFail` 来自平台解读掷骰文字和骰面，属于解释规则；要统计大成功、大失败的模块自己保存检定结果。
- **选装示例模块 `examples/modules/dice-chat` 0.5.0**（`sdk: "0.3.0"`）：`character` 这种卡设了 `hostSeat: true`，主持人可以把自己的角色作为 NPC 放上桌。
  - `GET /dice-chat/overview` 和 `GET /dice-chat/my-sheets` 读的是 `GET /tables` 列出的桌（`ctx.tables.involving` 和 `ctx.tables.find`），不再读平台登记表。模块为已不存在的桌留下的东西（角色卡、桌内样板、设置）在两处都不再出现：不再计数，不再显示为「未命名跑团」，也不再当作已结束。已结束的桌照常显示为已结束。
  - 检定由模块判定，每次结果存进模块集合 `dice-chatCheckOutcomes`。`diceStats.critSuccess` 和 `critFail` 按这些结果计数（从 0 开始：0.5.0 之前的掷骰没有保存结果），新增的 `diceStats.checks` 是检定次数，`totalRolls` 和 `lastRollAt` 仍是平台统计的本人在本模块的全部掷骰。统计照旧按账号、按模块。Web 总览的大成功率和大失败率以 `checks` 为分母。

## 模块 SDK 0.2.6 与选装模块 `dice-chat` 0.4.0 — 2026-12-05（平台契约保持 1.14.0，兼容新增）

- **模块 SDK 0.2.6（兼容新增）：**
  - 清单 `tables` 新增可选布尔字段 `peerHosting`。设为 `true` 时，无论部署级 `OPEN_HOSTING` 开关是否开启，该模块都将平台 GM 与普通玩家置于平级地位，均可直接发起新桌并成为该桌的桌级主持人（`tables.openHosting.enabled` 相应报告为 `true`）。未声明该字段的既有模块行为不变。
  - `ModuleDice` 新增 `actorStats(actorId)`，按模块返回单个账号本人的累计掷骰次数、大成功次数、大失败次数与最近掷骰时间。
- **选装示例模块 `examples/modules/dice-chat`（0.4.0，`sdk: "0.2.6"`）：**
  - 默认启用 `tables.peerHosting: true`，且可复用样板库（`/dice-chat/templates`、`/dice-chat/templates/{id}`）对平台 GM 与普通玩家平级开放，各自管理自己创建的样板。
  - 样板校验统一限制每张角色卡最多包含 **1 个** `portrait`（立绘）组件（超出返回 `400 INVALID_TEMPLATE`）。
  - 在运行时 OpenAPI（`GET /api/v1/openapi.json`）新增 2 项读取接口（共 14 项）：`GET /dice-chat/overview`（个人通用团总览工作台：参团数、持卡数、带团数、自建样板数、掷骰统计及快捷入口）与 `GET /dice-chat/my-sheets`（已持有角色卡书架视图，按权限提取立绘封面、所属团标题与属性摘要）。
  - 平台契约版本仍为 `1.14.0`，既有路由、结构与错误码均无破坏性变更。

## 1.14.0 — 2026-12-04 — 个人资料与密码（兼容新增）

- `auth.profile-v1` 为 `GET /auth/me` 增加本人签名 `signature`。未设置过签名的账号返回空字符串。`PATCH /auth/me` 修改当前账号的昵称 `displayName` 或签名 `signature`，并返回这两个字段。昵称和签名均为单行文本，长度上限分别为 60 和 160 个字符。传空签名可清除。
- `POST /auth/password` 接收 `currentPassword` 和 `newPassword`，在成功响应中返回 `{changed: true}`。当前会话继续有效，账号此前的其他会话失效，包括保持登录的浏览器会话。当前密码错误返回 `400 WRONG_CURRENT_PASSWORD`，当前会话仍有效。

## 1.13.0 — 2026-12-04 — 模块大厅卡面（兼容新增）

- `GET /modules` 可为正在运行的模块返回 `card`。可选字段 `material`、`coverUrl`、`iconUrl` 和 `accent` 控制整张卡片的材质、满幅背景和按钮样式。字段缺失或素材加载失败时使用默认卡面。平台通过 `modules.card-v1` 声明此能力。
- 模块 SDK `0.2.5` 增加可选清单字段。使用旧版兼容 SDK 的模块可以继续加载。

## 1.12.0 — 2026-12-04 — 浏览器会话恢复（兼容新增）

- `POST /auth/login` 新增可选字段 `keepSignedIn: true`，继续返回原有 Bearer 会话。启用时同时发放 HttpOnly 同站 Cookie，随会话一起过期。
- `POST /auth/restore` 供同源浏览器使用有效 Cookie 恢复同一会话。现有客户端可继续通过 Bearer 登录、调用业务接口、连接 Socket.IO 与退出。可通过能力 `auth.browser-session-v1` 识别可选的浏览器流程。

## 模块 SDK 0.2.4 与选装模块 `dice-chat` 0.3.0 — 2026-12-03（平台契约保持 1.11.0，兼容新增）

- **模块 SDK 0.2.4（兼容新增）：**`ModuleDice` 新增 `recordWithAdjustments(drafts, adjustments)`，在单次文档写入中将掷骰草稿与初始调整原子落库后再向桌频道广播，并在首次确认写入时直接返回视图，避免二次查询故障。服务端继续兼容所有声明 `0.2.0–0.2.3` 的内置与安装模块；旧版 `0.2.3` 服务端会在加载阶段以 `MODULE_SDK_UNSUPPORTED` 明确拒绝声明 `sdk: "0.2.4"` 的模块，避免运行期报错。
  - `ctx.chat.system(tableId, text, operationId?)` 接受可选的操作编号。重试系统消息时复用该编号，即使首次写入成功后回执丢失，聊天历史也只保留一条记录。
- **选装示例模块 `examples/modules/dice-chat`（0.3.0，`sdk: "0.2.4"`）：**
  - 新增能力标识 `dice-chat.custom-troupe-v1`。客户端按该能力标识启用新版自定义卡面与骰令流程，未声明该能力的旧版 `dice-chat 0.2.0` 继续保留原有通用 `sheets.v1` 流程。
  - 在运行时公开契约（`GET /openapi.json`）中补齐模块全部 12 项接口（含全部 7 项写操作的 JSON 请求体结构）与 8 项结构（`DiceChatWidget`、`DiceChatWidgetInput`、`DiceChatTemplate`、`DiceChatDeleted`、`DiceChatTableTemplate`、`DiceChatTableSettings`、`DiceChatCustomSheet`、`DiceChatCommandResult`）：可复用样板库增删改查（`/dice-chat/templates`、`/dice-chat/templates/{id}`）、桌内专属样板（`/dice-chat/tables/{tableId}/template`，未配置时返回 `null`，按查看者权限过滤 `see: "hosts"` 组件）、带单调递增 `version` 的桌内默认骰面设定（`/dice-chat/tables/{tableId}/settings`，范围 1–1000）、桌内自定义角色卡与快捷掷骰（`/dice-chat/tables/{tableId}/custom-sheets`、`/custom-sheets/{ownerId}`、`/roll`）以及桌内斜杠骰令（`/dice-chat/tables/{tableId}/command`，`/st` 掷骰通过 `_pendingDice` + `settleCommitted` / `recover` 与角色卡原子提交）。
  - 桌内样板每次保存都会递增 `version`。版本机制上线前保存的样板在首次重新保存前读取为 `0`。
  - 写入成功后的系统消息使用同一个编号重试。定时重试在当前服务端进程内执行。
  - 平台契约版本仍为 `1.11.0`，平台核心、三角机构与 CoC7 的既有路由、结构、错误码和推送事件均无改动。

## 1.11.0 — 2026-12-01 — 规则模块声明的角色卡（兼容新增）

- **卡面声明**，新能力 `sheets.v1`。规则模块可以在清单里声明角色卡，`GET /modules` 给出每个运行中模块的声明 `sheets`（`SheetTemplate`，没有时为 null）：`format`（本契约描述格式 1，客户端不认识的格式应拒绝绘制）、`language` 和 `kinds`。每种卡有字段分组 `groups`、动作 `actions`、`seat`（`required`、`optional`、`none`：玩家报名通用桌时是否带一张这种卡；每个模块最多一种）和 `limit`（每人最多几张）。每个字段（`SheetField`）带齐全部属性：`type`（`text`、`number`、`integer`、`choice`、`boolean`、带 `{current, max}` 的 `resource`、由 `item` 各列组成的 `list`）、`label` 和 `hint`（按语言标签的文字）、`computed`（由模块根据存储值算出）、`see`（`table`、`owner`、`hosts`）、`edit`（`owner`、`host`、`both`、`none`）、`min`、`max`、`maxLength`、`multiline`、`options`、`maxItems`、`item` 和 `default`。平台不解释其中任何内容：只存储数值、按类型检查，并按声明给每个读者看他能看的部分。声明有误的模块会被拒绝（`MODULE_INVALID`，原因见 `GET /modules`）。
- **角色卡：**`GET /sheets`（本人的，可按 `module` 筛选）、`POST /sheets`（`{module, kind, name, values?, operationId?}`；按类型检查，且只能含卡主能改的字段，其余取默认值，列表的行带 `id`；每种卡最多 `limit` 张，同时创建也不会超出）、`GET /sheets/{id}`、`PATCH /sheets/{id}`（`{name?, values?, version?}`）。视图 `Sheet` 含 `values`（读者能看的字段，存储值和计算值）、`editable`（读者现在能改的存储字段）、`access`（`owner`、`host`、`secrets`）和 `tables`（卡所在、尚未结束的通用桌，附读者在那里能执行的动作）。谁能读：主人；卡所在的桌上，能读这张桌的人读 `table` 字段，能看这张桌秘密的人（主持人、从未在那里当过玩家的平台 GM）读全部字段。谁能改：主人改 `owner`、`both` 字段和名称；这张桌的主持人改 `host`、`both` 字段。其他人得到 `404 SHEET_NOT_FOUND`。已结束的桌不再算。
- **入座：**`POST /tables/{id}/join` 可带 `sheetId`，本人的、该模块入座种类的卡（`400 TABLE_SHEET_REQUIRED`、`400 TABLE_SHEET_INVALID`）；`Table.players[].sheetId` 标出它，退出时卡随之离开。`GET /tables/{id}/sheets` 给这张桌的读者列出入座的卡。
- **动作：**`POST /sheets/{id}/actions/{action}`（`{tableId, item?, params?}`）在卡所在的一张桌上执行声明的动作：执行者是坐在那里的卡主或那里的主持人（按动作的 `run`），`activeOnly` 的动作要等桌开始。掷什么骰、结果意味着什么由模块决定；掷骰和系统消息进入该桌聊天，并作为 `{rolls, messages}` 返回。没有操作编号：不要自动重试。
- **桌等卡面操作完成：**主持人修改桌上的卡、以及每个动作，都先在桌上登记；桌的结束、该玩家退出、换主持人都会等它们完成，不论多久（每次请求最多约 10 秒，否则 `409 TABLE_BUSY`，可稍后重试），所以它们做的事不会出现在这些之后。只有服务端停机会提前结束这些操作：所属服务端进程确认已停止（数据库里它的记录在正常关闭时标为已停止，或 60 秒没有刷新）后，登记在下次启动时（先于恢复主持授权的交接）或下一次等待时被清除；在同一个数据库上再启动一个服务端，不会清掉仍在运行的服务端的登记。被接管的操作什么也写不进去：它改卡需要的凭证在接管时先被收回，它的掷骰和消息只在登记仍有效时才能在桌上被接受（否则 `409 TABLE_BUSY`）。服务端关停时不再接受新的操作，等正在执行的操作结束后才把自己标为已停止。操作已经结束、却因数据库出错（撤下失败、登记的回执丢失）留下的登记，会在这张桌下一次等待时被清除。
- **推送：**`sheet:changed {sheetId, module, version}` 是通知，发给卡主本人的连接，以及卡所在、尚未结束的桌的频道；收到后重新读取这张卡。
- 新结构 `SheetField`、`SheetAction`、`SheetKind`、`SheetTemplate`、`Sheet`、`SheetActionResult`；`RulesModule` 增加 `sheets`，`Table.players[]` 增加 `sheetId`。新错误码 `SHEET_MODULE`（400）、`SHEET_KIND`（400）、`SHEET_ACTION_ITEM`（400）、`TABLE_SHEET_REQUIRED`（400）、`TABLE_SHEET_INVALID`（400）、`SHEET_FIELD_FORBIDDEN`（403）、`SHEET_ACTION_FORBIDDEN`（403）、`SHEET_NOT_FOUND`（404）、`SHEET_ACTION_NOT_FOUND`（404）、`SHEET_LIMIT`（409）、`SHEET_OPERATION_CONFLICT`（409）、`SHEET_VERSION`（409）、`SHEET_BUSY`（409）、`SHEET_NOT_AT_TABLE`（409）、`SHEET_ACTION_INACTIVE`（409）、`SHEET_COMPUTE_FAILED`（500）、`SHEET_ACTION_FAILED`（500）、`SHEET_UNAVAILABLE`（503）。除这些新增和报名、退出、结束的说明外，现有内容不变。三角机构和 CoC7 不声明卡面，继续用各自的角色卡。
- 模块 SDK 0.2.3（兼容新增）：清单的 `sheets`（`SheetDeclaration`，钩子 `compute` 和 `run`）、`ctx.sheets.get` 与 `ctx.sheets.update`，通用桌 `join` 钩子的第四个参数是玩家带来的卡。样例模块 `examples/modules/dice-chat`（0.2.0）声明了一张带计算值和两个动作的卡。

## 1.10.0 — 2026-11-30 — 规则模块列表、通用桌、桌内聊天（兼容新增）

- **规则模块**，新能力 `modules.v1`。`GET /modules`（需要登录）返回 `{sdk, modules}`：本服务器的模块 SDK 版本，以及要求运行的每个规则模块：`state`（`running`、启动失败 `failed`、拒绝加载 `refused`）、`reason`（`{code, message}`：`MODULE_START_FAILED`、`MODULE_LOAD_FAILED`、`MODULE_INVALID`、`MODULE_SDK_UNSUPPORTED`、`MODULE_CONFLICT`）、`capabilities`、`tables`（`generic`、`kind`、`chat`、`spectators`、`openHosting.supported`／`enabled`）、`dice.freeRolls`、`offline` 和 `entry`（`api` 模块自己的路由，`web` 官方 Web 中模块自己的页面）。它不公开：其中的部署状态（失败和被拒绝的模块、是否开启多 GM 模式）登录后才用得到；登录前的协商仍是公开的 `GET /protocol`。客户端遇到不认识、`tables.generic` 为 true 的运行中模块，用通用桌页面显示。
- **安装模块。**部署者用 `AGENCY_MODULES` 在内置模块之外安装规则模块（逗号分隔的入口文件，相对平台根目录，或包名）。无法导入、清单无效、需要本服务器不能运行的 SDK、与平台或其他模块冲突（id、路由前缀、能力、契约）的模块不会加载；服务端照常启动，`GET /modules` 列出原因。安装的模块的能力以模块 id 命名（`{id}` 或 `{id}.…`）。模块在服务端进程内运行、权限与平台相同：只安装你信任的模块。
- **通用桌**，新能力 `tables.generic-v1`。对选用平台桌流程的模块，平台替它管理桌：`GET /tables`（`module`、`status` 筛选；新的在前，最多 200 张；所有登录用户可读）、`POST /tables`（`{module, title, summary?, password?, operationId?}`：平台 GM、持有该模块“发起一张”授权的人，以及多 GM 模式开启且模块支持时的所有人）、`GET /tables/{id}`、招募中的 `POST /tables/{id}/join`（`{}` 或 `{password}`；模块可以拒绝）与 `/leave`，主持人的 `/start` 与 `/end`。视图 `Table` 含 `hosts`、`players`、`private` 和调用者的 `access`（`host`、`member`、`played`、`secrets`、`viewer`）。主持授权和桌的推送频道与其他模块的桌相同。同时到达的同一建桌请求（相同 `operationId`）返回同一张桌，标题或密码不同返回 `409 TABLE_OPERATION_CONFLICT`。模块的 `started` 与 `ended` 钩子按这个顺序各执行一次。自由掷骰只在掷骰者仍主持或参加这张桌时被接受。
- **桌内聊天与掷骰记录**，新能力 `tables.chat-v1`，用于通用桌：`GET /tables/{id}/messages`（文字、模块的系统消息和本桌掷骰合在一个列表里，旧的在前，`before`、`limit` 翻页，`{items, more}`）、`POST /tables/{id}/messages`（主持人和玩家，桌结束前：消息在桌上被接受，同一次写入要求桌未结束、发言人仍在座，被结束、退出或换主持人赶上的发言报错；结束前已接受的发言先进入聊天；`operationId` 可重放，桌结束后仍能读这张桌的人也可以）、`GET /tables/{id}/rolls`。可读：主持人、玩家和旁观的平台 GM。每个掷骰按它的可见性，在聊天、记录、`GET /dice/rolls/{id}` 和推送中一致：`table` 能读这张桌的人，`hosts` 能看秘密的人（主持人和从未在本桌当过玩家的平台 GM），`private` 只有掷骰者。三角机构和 CoC7 仍用各自的聊天，它们的桌返回 `404 TABLE_CHAT_UNSUPPORTED`。
- **推送：**`table:message`（`TableMessage` 视图）在桌的频道里只发给有权读取这条消息或掷骰的人；通用桌发起、报名、退出、开始、结束或换主持人时，所有在线客户端收到 `tables:changed {tableId, module}`。通用桌允许旁观的平台 GM 加入频道。
- 新结构 `RulesModule`、`ModuleList`、`Table`、`TableMessage`；新错误码 `TABLE_MODULE`（400）、`TABLE_LAUNCH_FORBIDDEN`（403）、`TABLE_HOST_REQUIRED`（403）、`TABLE_PASSWORD`（403）、`TABLE_READ_FORBIDDEN`（403）、`TABLE_CHAT_FORBIDDEN`（403）、`TABLE_CHAT_UNSUPPORTED`（404）、`TABLE_HOST_CANNOT_JOIN`（409）、`TABLE_NOT_RECRUITING`（409）、`TABLE_STATUS`（409）、`TABLE_BUSY`（409）、`TABLE_OPERATION_CONFLICT`（409）、`TABLE_ENDED`（409）、`TABLE_CURSOR`（400）。现有内容不变：三角机构、CoC7 和平台的路由、字段、错误码和事件都没有改动；`table:join` 的说明和推送恢复说明提到了新事件。
- 模块 SDK 0.2.2（兼容新增）：清单可以声明 `tables.generic`（钩子 `join`、`started`、`ended` 和 `kind`）和 `client.web`；上下文新增 `chat.system(tableId, text)`；使用通用桌流程的模块调用 `ctx.dice.registerModule()` 时不传适配器。规则模块以 `@agencyos/module-sdk` 导入 SDK。示例模块：`examples/modules/dice-chat`（MIT）。

## 1.9.0 — 2026-11-29 — 对外视图改为字段白名单，按桌推送（兼容新增，含文档更正）

- **按桌推送**，新能力 `tables.push-v1`。Socket 用 `table:join({tableId}, ack)` 加入任何规则模块的桌的推送频道，用 `table:leave({tableId})` 离开；回执与 `room:join` 一样为 `{ok, error?}`。接纳该桌的主持人和玩家，以及模块允许时的旁观者（既不主持也不参加的平台 GM）：CoC7 允许，三角机构不允许。错误码：`INVALID_TABLE`、`SESSION_EXPIRED`、`TABLE_NOT_FOUND`、`TABLE_UNAVAILABLE`（所属模块未运行）、`TABLE_FORBIDDEN`、`TABLE_JOIN_SUPERSEDED`（这次加入核对完成前，同一连接又对同一张桌发出了加入或离开请求，以后者为准）。模块为每个推送事件指定受众：频道中的所有人；能读这张桌秘密的人（主持人，以及从未在这张桌当过玩家的平台 GM；正在或曾经当过玩家的人，包括平台 GM，永远收不到）；或指定的账号。每个连接在事件发送时按当前权限核对受众，已经不在桌上的账号的连接会被移出频道。`x-socket-io` 列出新的客户端事件、每个服务端事件的受众（`audiences`）和频道规则（`tables`）。
- **CoC7 改用推送**，新能力 `coc7.push-v1`。剧本的聊天、房间（桌上的人物卡）、剧本本身、私聊、战斗、BGM 或 NPC 变化时（人物卡变化也算剧本变化，并发送 `coc7:scenarios`：审核状态和 `canStart` 取决于人物卡版本），CoC7 向该剧本的频道发送 `coc7:changed {tableId, topic}`（`topic` 为 `chat`、`room`、`scenario`、`whispers`、`combat`、`music`、`npcs`；不认识的请忽略）；剧本列表状态变化时向所有在线客户端发送 `coc7:scenarios {tableId}`。通知不含内容，请读取它指明的 REST 视图，所有可见性规则都在 REST 中执行。守密人专属的消息和 NPC 变化只发给能读剧本秘密的人；私聊和暗投只发给双方。掷骰以 `chat`（公开检定、守密人暗骰）或 `whispers`（私聊检定）通知。REST 接口不变，不连接 Socket 的客户端照旧轮询。
- Web：CoC7 房间、私聊、战斗、BGM、剧本列表和剧本详情收到通知后刷新，并每分钟兜底读取一次；Socket 断开或服务端的 `GET /protocol` 未列出 `coc7.push-v1` 时（每次重连后都重新询问），按原来的间隔（4～12 秒）轮询。
- 不变：三角机构的 Socket.IO 事件、`room:join` 和 `room:leave`。`contracts/errors-v1.json` 新增 `TABLE_NOT_FOUND`（404）、`TABLE_UNAVAILABLE`（503）、`TABLE_FORBIDDEN`（403）、`TABLE_JOIN_SUPERSEDED`（409），用于 `table:join` 回执。

- **对外视图改为字段白名单。**每个响应都按明确列出的字段（包括嵌套部分）生成，不再是存储文档去掉若干字段。存储里新增的字段，除非视图列出，否则不会发给客户端。运行 `npm run test:contract` 时，每个响应都按“对象不允许多余字段”的方式核对结构，契约没有描述的字段会让测试失败；公开的结构仍然是开放的（`unknownResponseFields: ignore`）。
- 原来发送但未写入契约、现已补上说明的字段：档案列表的 `categories[].count`；`Scenario.createdBy`；`ImportPreview.sourceHash`；`PercentileRoll.npcId`（守密人为 NPC 检定）；`DamageRoll.combatId`（战斗中的伤害）；`OfflineBrief.startMode` 和 `scheduledFor`（CoC7 剧本）；`CombatOption`：可参战的成员就是开战时的参战者（`dex`、`hp`、`hpMax`、`weapon` 等 `CombatActor` 字段，仅守密人可见）；`GET /openapi.json` 的顶层字段。
- 不再发送（从未写入契约）：CoC7 剧本的 `startOperationId`（内部日志键）；视图过去整体复制的嵌套部分中的内部字段。
- `POST /coc7/characters/{id}/growth` 保留 `data` 旁边的 `growth` 对象，现已写入契约，结构为 `CocGrowth`（`mode`、`check`、`success`、`gain`、`before`、`after`）。重复已生效的请求时没有该对象。结果照旧也公告在剧本聊天里。
- 文档更正：`Dashboard.tasks.reports` 的条目是 `{mission, status, reviewNote}`，`status` 为 `missing`、`submitted`、`approved` 或 `changes_requested`。契约原来写的是 `reviewStatus`，服务端从未发送过这个字段。
- 视图的改动不涉及接口、请求、错误码和权限。

## 1.8.0 — 2026-11-29 — 三角机构接口移到 /api/v1/ta（兼容新增，含弃用）

- 新能力 `ta.prefixed-routes`。三角机构的每个接口现在也在 `/api/v1/ta/` 下提供，路径为 `/ta` 加原路径：`/ta/catalog`、`/ta/dashboard`、`/ta/archives…`、`/ta/documents…`、`/ta/characters/me…`、`/ta/gm/characters…`、`/ta/missions…`、`/ta/rooms…`、`/ta/media…`（共 40 个接口）。请求、响应、登录、权限、错误、限流和就绪状态都与原路径相同。新规则模块本来就在 `/api/v1/{模块 id}/` 下（CoC7 在 `/coc7`），现在三角机构也一样。
- **弃用：三角机构原有的 40 个无前缀路径**，今天公告，至少保留到 **2027-06-01**，在此之前行为完全不变。原路径的每个响应（包括错误）都带 `Deprecation: @1795910400`（2026-11-29，RFC 9745）、`Sunset: Tue, 01 Jun 2027 00:00:00 GMT`（RFC 8594）和 `Link: </api/v1/ta/…>; rel="successor-version"`，即同一请求（含查询参数）的新路径。契约中每个旧接口标有 `deprecated: true`、`x-successor`（新路径）和 `x-sunset`；新接口作为一整块排在原有接口之后，有各自的 operationId（`get_ta_missions` 等），旧接口的 operationId 不变。迁移方法：`GET /protocol` 列出 `ta.prefixed-routes` 时调用 `/api/v1/ta/…`，否则（旧服务端）继续用原路径。
- `/media` 属于三角机构：它保存三角机构角色卡的立绘和任务外勤界面的图片，谁能读取取决于这些角色卡和外勤界面。它随其他接口一起移到 `/ta/media`。`POST /ta/media` 返回的 `url` 为 `/api/v1/ta/media/{id}`；`POST /media` 仍返回 `/api/v1/media/{id}`。CoC7 的图片接口仍在 `/coc7` 下。
- 不变：Socket.IO 事件、房间和 `room:join`；`X-Agency-TA-Ready`；离线快照，其中三角机构资源的 `path`（`/catalog`、`/characters/me`、`/gm/characters`、`/missions`）保持原值：它说明资源对应哪个接口，客户端按它查找资源。没有新增或改动的错误码；`contracts/errors-v1.json` 只有契约版本不同。
- 客户端：Web、Flutter、Android 和 HarmonyOS 客户端仍使用原路径，在弃用期结束前都可以继续使用；改用新路径留待后续版本。

## 1.7.0 — 2026-11-27 — 身份与主持授权（兼容新增，含权限变化）

- 新能力 `grants.v1`。凡是有主持人和玩家的活动（三角机构任务、CoC7 剧本）现在都是平台的一张**桌**，id 与任务或剧本相同。桌有主持人（总经理或守密人）和玩家；平台还记录所有曾在这张桌上当过玩家的人。
- **平台 GM**（`role: "gm"`）拥有全部身份。全平台动作（管理全部角色卡、公告、全员邮件、主持授权、确认结算）不变，但在某张桌上只有主持这张桌时才是总经理或守密人。不主持的桌只能旁观：可以读取其中的记录（三角机构的任务、外勤界面、聊天、报告、导出；CoC7 的剧本、房间、聊天、图片、导出和 NPC）；从未在这张桌当过玩家的，看到的与主持人相同，正在或曾经当过玩家的，只能看到玩家能看到的内容。既不主持也不参加的桌不能写入。
- 平台 GM 也可以当玩家：可以拥有一张自己的三角机构角色卡（第一次调用 `GET /characters/me` 时创建；登录时仍只为玩家建卡），可以有 CoC7 调查员，可以加入别人主持的桌。主持人不能以玩家身份加入自己主持的桌。
- **主持授权**，仅平台 GM：`POST /grants` `{userId, module, tableId?, expiresAt?, operationId?}`、`GET /grants?userId=&module=&state=`、`DELETE /grants/{id}`。不带 `tableId` 的授权允许对方在该模块发起一张新桌：在他第一次 `POST /missions` 或 `POST /coc7/scenarios` 时用掉，可设 `expiresAt`，用掉之前可以撤销。带 `tableId` 的授权把这张桌交给对方主持：授予即算用掉，并替换这张桌原来的主持人。已经用于某张桌的授权持续到这张桌结束，不能再撤销（`409 GRANT_IN_USE`），也不会到期。被授权者只主持这一张桌。授权生效期间，持有人可以读取该模块只给总经理或守密人看的规则资料；三角机构指档案库中 GM 可见的条目（Playwall 条目和机密文档仍按他自己角色卡的解锁进度）。读过的内容收不回来。在这张桌当过玩家的人不能被授权主持它。每次检查都读取当前的授权，撤销和到期在下一次请求即生效。同一人不会在一张桌上既是主持人又是玩家：交接和报名在各自的写入里检查对方，被授权者恰好同时报名时，交接被拒绝（`409 GRANT_TABLE_PLAYER`），授权作废（`state: "revoked"`）。发起新桌时如果写入结果不明（例如数据库连接中断），“发起一张”授权保持已用，状态为 `pending`：不能再发起别的桌，在这张桌出现之前也不带来任何权限（读不到 GM 资料）；这张桌出现后变为 `active`。这种授权不会自动退回，需要时由平台 GM 重新授权。只有数据库明确拒绝写入时，授权才会立即退回。已用授权的桌是否存在、是否结束，以及某人是否在桌上当过玩家，都按规则模块当前的状态判断；平台桌记录滞后时，已结束的授权不会继续生效，曾当过玩家的人也看不到只给主持人和未参加过的旁观者看的内容。
- 新的 `Grant` 结构含 id、userId、userName、module、tableId、grantedBy、createdAt、expiresAt、revokedAt、usedTableId、usedAt、tableTitle 和 `state`（`available`、`pending`、`active`、`ended`、`expired`、`revoked`；只有 `available` 和 `active` 生效）。`GET /auth/me` 除账号外还返回 `grants`（本人生效中的授权）和 `canLaunch`（本人现在可以发起新桌的规则模块）。登录和注册的响应不变。公开注册仍拿不到任何主持权限。
- 发起新桌：`POST /missions` 与 `POST /coc7/scenarios` 接受平台 GM 和持有该模块未用授权的人；其他人仍返回 `403`（`GM_REQUIRED` / `COC_KEEPER`）。
- **临时总经理的结算要等平台 GM 确认。**任务主持人不是平台 GM 时，`POST /missions/{id}/finalize` 锁定结算方案并返回 `202`，任务仍为 `awaiting_reports`，新字段 `settlementApproval` 为 `status: "pending"`（含 submittedBy、submittedAt 和含奖励的 plan），角色卡不变。平台 GM 用 `POST /missions/{id}/settlement/approve` 确认后才发奖归档，与 GM 结算完全相同，重试安全；用 `POST /missions/{id}/settlement/reject` `{note}` 退回（`settlementReview` 含退回理由），主持人修改后可重新提交。平台 GM 主持时仍立即结算。`settlementApproval` 和 `settlementReview` 只给本任务主持人和平台 GM 看。CoC7 守密人对调查员的改动（成长、状态、物品）立即生效，临时守密人也一样。
- `Mission` 新增 `hostIds`。`Dashboard` 新增 `stats.pendingApprovals` 和 `tasks.approvals`（等待平台 GM 确认的结算，只给平台 GM）；审核和结算待办只统计本人主持的任务，平台 GM 也能看到自己可以领取的任务。
- **权限变化。**以下原来成功的请求现在返回 `403`：
  - 平台 GM 对不由他主持的三角机构任务执行任务动作（修改、开始、结束、调整混沌、审核报告、结算）：`403 HOST_REQUIRED`。现有任务一律由创建它的账号主持，所以只有一位 GM 的服务器上，这位 GM 不受影响。
  - CoC7 守密人动作原本就只限本剧本守密人；现在不再要求 `gm` 身份，临时守密人也能使用。
  以下原来失败的请求现在成功：平台 GM 读取不由他主持的 CoC7 剧本的记录（原为 `403`）；平台 GM 加入桌、拥有三角机构角色卡、用它偷看文档（与员工一样受处罚）、标记本人的成长轨道（原为 `403 PLAYER_REQUIRED`）。临时守密人在授权生效期间也可以管理本人的网易云登录。
- **多 GM 模式（可选，默认关闭）。**服务端环境设 `OPEN_HOSTING=true` 后，所有已登录用户都可以在支持该模式的规则模块里发起新桌，只能管理自己发起的桌；不需要也不消耗授权，`canLaunch` 对每个人都列出这些模块。是否支持由模块声明：CoC7 支持；三角机构不支持，仍然只有平台 GM 和被授权者能发布任务。新能力 `coc7.private-scenarios`：`POST /coc7/scenarios` 和 `PATCH /coc7/scenarios/{id}` 接受可选的 `password`（4–64 字；修改时 `null` 改回公开，不传则保持不变），`Scenario` 新增 `private`，报名私人剧本需要提交 `{password}`，否则返回 `403 COC_ROOM_PASSWORD`。密码只存哈希，从不返回。Web：有权发起剧本的人都能看到“发布剧本”，列表标出私人剧本，报名时要求输入密码；守密人不再看到自己剧本上的报名按钮。Flutter、Android 和 HarmonyOS 客户端暂不支持该模式。
- 新错误码：`GRANT_MODULE`（400）、`GRANT_EXPIRY`（400）、`GRANT_USER_NOT_FOUND`（404）、`GRANT_TABLE_NOT_FOUND`（404）、`GRANT_NOT_FOUND`（404）、`GRANT_CONFLICT`（409）、`GRANT_NOT_NEEDED`（409）、`GRANT_TABLE_ENDED`（409）、`GRANT_TABLE_PLAYER`（409）、`GRANT_TABLE_HOSTED`（409）、`GRANT_IN_USE`（409）、`HOST_REQUIRED`（403）、`HOST_CANNOT_JOIN`（409）、`SETTLEMENT_NOT_PENDING`（409）、`COC_ROOM_PASSWORD`（403）。旧客户端继续可用：它们忽略新字段、新接口和新能力；临时总经理用旧客户端结算时，会看到任务仍在等待报告。
- 客户端：Web、Flutter、Android 和 HarmonyOS 仍按身份显示 GM 操作；按主持人、旁观者和授权调整界面留待后续版本。

## 1.6.0 — 2026-11-27 — 平台掷骰服务（兼容新增）

- 新能力 `dice.v1`。掷骰成为平台服务：请求按 `XdN` 说明掷什么骰，平台只返回骰面和总和，不判断成败。表达式支持 `XdN`、`khK` / `klK`（保留最高或最低的 K 颗）、整数常量和加减，例如 `6d4`、`1d100`、`1d6+1d4+2`、`2d20kh1`。上限：每项最多 100 颗，面数 2–1000，最多 10 项。
- `POST /dice/rolls`，请求体 `{expression, tableId, purpose?, visibility}`，用于自由掷骰。只能在调用者参与或主持、已经开始且尚未结束的桌上掷；目前 `tableId` 就是任务 id 或剧本 id。是否开放自由掷骰由桌所属的规则模块决定：三角机构按规则不开放（返回 `403 DICE_FREE_ROLLS_DISABLED`），CoC7 在调查进行中开放。`visibility` 取 `table`（全桌可见）、`hosts`（总经理或守密人可见）或 `private`（仅本人）。CoC7 中可见性为 `table` 的自由骰同时作为一条掷骰消息出现在剧本聊天里，沿用现有的自定义骰结构（`roll.kind` 为 `custom`：count、sides、results、total、expression），已能显示自定义骰的客户端无需修改即可显示：按顺序列出每颗骰面、总和与表达式。`CustomDice` 为这种掷骰新增可选字段：`diceRollId`、`terms`（哪些骰子计入）、`modifier` 和 `purpose`；骰子面数不一时 `sides` 为 0。自由骰只在调查进行中被接受，并且与封存检查同一次写入，因此不会出现在封存公告之后。规则模块不可用期间，掷骰接口对该模块的桌和记录返回 `503`，与该模块自己的接口一致。该请求没有操作编号，不要自动重试，否则会重新掷骰。
- `GET /dice/rolls/{id}` 读取一条记录（`DiceRoll`：id、module、tableId、actorId、expression、terms `[{sign, count, sides, keep, faces, kept}]`、modifier、total、purpose、visibility、createdAt、adjustments）。掷骰者本人总能读取，其他人按可见性读取；无权读取时与不存在一样返回 `404 DICE_ROLL_NOT_FOUND`。
- 两个模块的所有掷骰都改由掷骰服务完成，并在共享集合 `diceRolls` 中记录一次：三角机构的标准 6d4；CoC7 的检定（奖励骰和惩罚骰是模块额外掷的十位 d10）、伤害、自定义骰、成长检定、理智恢复和属性生成。记录写入后不再修改。之后的调整（三角机构用 QA 改骰、CoC7 燃运）作为追加条目出现在该记录的 `adjustments` 中。规则检定仍由模块在服务端发起，客户端不能指定结果，也不能重掷。
- 现有接口的响应完全不变。骰面仍由 `crypto.randomInt` 产生，三角机构掷骰的 `algorithm` 仍为 `"crypto.randomInt/standard-6d4"`。
- 新错误码：`DICE_EXPRESSION`（400）、`DICE_TABLE_NOT_FOUND`（404）、`DICE_FREE_ROLLS_DISABLED`（403）、`DICE_TABLE_NOT_ACTIVE`（409）、`DICE_ROLL_NOT_FOUND`（404），以及 `COC_END_PENDING`（409：封存时仍有自由骰正在写入，重试即可）。旧客户端可以忽略新接口。
- 只有使用这次掷骰的操作生效时才写入记录：模块把骰子随自己的写入一起保存，随后立即记录。因此输给原操作的重放、或未通过版本检查的战斗步骤，都不会留下记录。已发布的掷骰不会再报告为失败：记录未能立即写入时，请求仍返回这次掷骰，记录在后台重试，重放该操作或下次启动时也会补记。燃运或 QA 改骰会先补齐原始记录，再扣除幸运或 QA。自由骰返回的 id 可以立即读取，记录尚在写入时也一样。已经开始的燃运可以用原请求（同一操作编号）重试完成，即使调查已经封存；封存后的新燃运仍被拒绝。
- Web：CoC7 聊天按项显示自由骰的每颗骰面，被 `kh` / `kl` 舍去的骰子显示为浅色。旧版 Web 以及 Flutter、Android、HarmonyOS 客户端按自定义骰显示。

## 2026-11-27 — 上传超限错误码修复（兼容）

- 上传文件超过大小上限时，改为返回各自专用的错误码，不再返回通用的 `REQUEST_ERROR`：`POST /media` 为 `IMAGE_TOO_LARGE`；新增的错误码中，`POST /coc7/imports` 为 `COC_XLSX_TOO_LARGE`，`POST /coc7/scenarios/{id}/images` 为 `COC_IMAGE_TOO_LARGE`，`POST /coc7/scenarios/{id}/npcs/import-image` 为 `COC_NPC_IMAGE_TOO_LARGE`。此前上传插件会在接口检查大小之前就拒绝文件。
- 三个新错误码已写入 `contracts/errors-v1.json`，状态码均为 413。`COC_XLSX`、`COC_IMAGE` 和 `COC_NPC_IMAGE` 的状态码和含义不变。不认识新错误码的客户端仍按失败处理，并显示服务端说明。
- HTTP 状态码仍为 413，只看状态码的客户端不受影响。大小上限、接口和数据结构均不变。

## 限流按账号和规则模块计数（兼容）

- 已登录的请求改为按账号计数，三角机构、CoC7 和平台共享接口（邮件、公告、通知等）各有每分钟 180 次的额度。`GET /offline/snapshot` 计入 `module` 参数指定的模块。CoC7 的轮询不再占用三角机构的额度，同一网络地址下的多名玩家也不再共用一份额度。
- 未登录的请求仍按网络地址计数，每分钟 180 次。另外每个网络地址每分钟最多 1000 次，在核对会话之前检查，所以令牌无效的请求也计入。
- 超限仍返回 429 `REQUEST_ERROR` 并带 `Retry-After`，错误格式与契约不变。

## Electron 原型退役

移除默认允许的 Electron 专用浏览器来源 `agency://app`。公开 HTTP 和 Socket.IO 契约不变。Web 使用同源请求，独立 WinUI 通过公开接口接入。

## 1.5.0 — 2026-11-26 — CoC7 调查员立绘（兼容新增）

- 新能力 `coc7.portrait-v1`。`POST /coc7/characters/{id}/portrait` 上传或更换人物卡立绘（multipart `file`，最大 4 MB，按文件签名识别 PNG、JPEG、WebP、GIF），返回 `201` 和人物卡；同一路径 `DELETE` 移除立绘并返回人物卡；`GET` 返回图片字节，媒体类型为图片本身，`Cache-Control: private, no-store`，没有立绘时返回 `404 COC_PORTRAIT_NOT_FOUND`。
- `CocCharacter` 新增必有、可为 null 的 `portrait`（{id, mimeType, size, updatedAt}）。每次上传都会得到新的 `id`，客户端可以按它缓存图片。离线快照只带这个引用，不含图片。
- 立绘权限与人物卡相同：只有本人和 GM 能读取或修改。更换立绘不改变人物卡 `version`，守密人已通过的审核继续有效；人物卡报名剧本期间也可以更换。
- 新错误码：`COC_PORTRAIT`（未选择文件或不是支持的图片）、`COC_PORTRAIT_TOO_LARGE`（413）、`COC_PORTRAIT_RETRY`（409：上传耗时过长，图片在角色卡引用之前已被清理；角色卡保留原来的立绘，重新上传即可）。旧客户端可忽略新字段和新接口。
- Web：调查员档案页的相框显示立绘，可上传、更换和移除；超过 1.5 MB 或 1600 像素的照片会先在浏览器中缩小。新建调查员可以在保存前先选立绘。档案列表显示立绘，没有立绘的人物卡仍显示原来的剪影。

## 1.4.0 — 2026-11-20 — 新邮件与公告通知（兼容新增）

- 新能力 `notifications.feed-v1`：新邮件为每位收件人、新公告为发布时已有账号的每位用户生成一条通知，发件人或发布者本人除外。以相同 operationId 重试发送或发布时，不会重复生成通知。
- 新接口 `GET /notifications/pending`（本人尚未展示的通知，按时间从早到晚，`limit` 1–50，返回 `{items,total}`）和 `POST /notifications/delivered`（`{ids}`，报告已展示，只影响本人，重复报告幂等，返回 `{delivered}`）。新结构 `Notification`：id、kind（`mail`｜`announcement`）、sourceId、title、actor、level、createdAt，不含正文。
- 新 Socket.IO 服务端事件 `notification:created(Notification)`，只发给收件人自己的连接，连接后自动加入，客户端无需发送事件。推送最多一次；客户端应在每次连接后读取待展示通知并按 id 去重。
- 标记通知不会改变邮件已读状态或重要公告确认。旧客户端不受影响，可忽略新事件和新接口。
- Web 端：新邮件和公告会在右下角弹出红色提示，点击打开对应的邮件或公告；上线时按顺序弹出离线期间积压的通知。

## 2026-11-20 — 工作台幕间时间修复（兼容）

- `GET /dashboard` 的 `character.timeRemaining` 改为直接返回角色卡的 `timeBudget`（可花的幕间时间余额），不再减去 `timeSpent`。每花一次幕间时间都会同时扣减 `timeBudget`，旧算法把已花时间重复扣减，工作台显示的余额偏少。字段与契约不变，与 API 文档中“非负的可花幕间时间余额”的说明一致。

## 1.3.0 — 2026-11-19 — CoC7 多模板 Excel 人物卡导入（兼容新增）

- `POST /coc7/imports` 除 v1.9.5 移动端表格外，新增支持 COC七版规则空白卡 18.11.1、CY23 Plus Final、洛版 v10，以及其他带已计算 `.st` 骰娘指令的表格。读取规则与限制见 [Excel 人物卡支持列表](coc7-xlsx-support.md)。
- 预览新增可选字段 `template`（识别出的模板名称）；新增能力 `coc7.xlsx-multi-template`。确认接口、请求字段和人物卡结构不变，旧客户端忽略新字段即可。
- 带外部工作簿链接的表格不再拒绝：平台不会打开链接，只读取已保存的数值，并在警告中说明。仍拒绝宏、加密和超大内容。
- 导入允许 1–999 的属性：超过 99 时预览给出警告，守密人审卡窗口将该属性标红并在顶部列出。
- `GET /coc7/catalog` 新增 `statDescriptions`（来源、区间规则、`beyondHumanAbove`、`beyondHumanTemplate` 与各属性 `bands:[{anchor,max,text}]`）：属性评价取自表格「属性注释」，高于 90 显示“超越人类的〈属性〉”。客户端可按 `max` 查找评价，缺少该字段的旧服务器不显示评价即可。
- 错误提示改为指明具体属性和取值，例如“力量（STR）尚未填写”。错误码不变。
- v1.9.5 导入修正：物品原文中的武器行包含武器名称，不再写入固定的肉搏行和“请选择类型”占位文字。
- 手动补填（能力 `coc7.import-manual-fill`，2026-11-20）：`POST /coc7/imports?allowMissing=true` 时，空白或超范围的数值不再导致整张卡被拒绝，而是列在预览的 `missing` 中（`ImportField`：field、label、kind、required、min、max、sheetValue、hint、value）；未识别的职业列为必填的 `occupationId`。玩家只能补填这些项：新接口 `PATCH /coc7/imports/{id}`（`{values}`，`null` 清除），或在确认请求中附带 `values`。必填项未补齐时确认返回 `COC_IMPORT_MISSING`；数值越界或补填非缺失项返回 `COC_IMPORT_FIELD`。未补填时预览中对应的数值是占位值（0，年龄为 15）。不带 `allowMissing` 时行为不变，只是拒绝提示会一次列出所有缺少的数值。
- 预览新增 `skillChecks`（`SkillCheck`：level `error`｜`notice`、code、message、skillIds），每次补填后重新计算：职业点与兴趣点额度、职业信用评级范围与本职技能，以及平台新建卡规则。检查不阻止导入。自定义技能、重复技能、`.st` 不一致等技能提示由 `warnings` 移到 `skillChecks`。
- 职业目录由 114 个扩充到 366 个，编号与表格职业序号一致（`occ-N` 即序号 N）：2–115 不变，116–230 为 18.11.1／CY23 职业列表中的补充职业，231–367 为洛版 v10 扩展职业。新增可选字段 `book`（出处）与 `kpConsent`（表格注明需 KP 同意）。已有职业编号、模板及模板版本不变。导入改为按表格职业序号确定职业。
- `profile` 新增可选 `occupationTitle`（职业名称，最长 60 字）：调查员实际的背景职业，`occupationId` 只决定技能点模板。导入时由表格职业格填入（与序号职业同名时留空），新建与修改人物卡可直接填写。调查员返回新增 `occupationDisplay`：职业名称非空时为职业名称，否则为职业名，客户端显示职业时应优先使用它。旧卡读取时职业名称为空字符串。
- 导入的调查员新增可选 `importAudit`（模板、手动补填或按属性计算的数值、导入时的技能检查），守密人审卡时显示。

## 1.2.0 — 2026-11-16 — CoC7 调查与战斗（兼容新增）

新增公共／私人自定义骰、燃运、撤回及变更查询，角色／NPC 发言、独立战斗轮、弹药与伤害结算。详见[完整操作与边界](coc7-play.zh-CN.md)。最低契约仍为 1.0.0；旧客户端须容忍新的 roll.kind 与可选字段，按能力显示新入口。

## 2026-11-16 — CoC7 图片响应修复（兼容）

- 修复受保护调查图片返回 HTTP 200 却无图片内容的问题：发送前正确提取 MongoDB BSON `Binary` 字节。原有上传图片无需迁移或重新上传。
- 图片响应改用 `Cache-Control: private, no-store`、`Vary: Authorization` 与 `nosniff`；房间成员鉴权和 URL 保持不变。持有旧损坏图片 Blob 的页面需要刷新，无需升级客户端契约。
- 回归逐字节比较上传的 PNG 与发送者、KP 下载的内容，保留非成员拒绝检查。50 项服务端测试与服务端构建通过。
- 刷新并载入历史记录后，已在用户原有 Edge 调查页确认两张旧图正常解码（328×200、1280×1280）。

## 1.1.0 — 2026-11-15

- 新增可选 `offline.snapshot-v1` 及 `GET /offline/snapshot?module=ta|coc7`：公开的权限过滤快照，只导出白名单资源，不含私聊、GM 笔记等，最长有效 24 小时且不超过会话期限。
- 原 CoC `no-store` 保持；客户端退出时清除快照与离线身份，过期快照不可读。
- 原生 WinUI 取代 Electron 原型；独立 C# 验证两套完整流程、真实 Socket.IO 与离线导出。最低客户端契约仍为 1.0.0，旧客户端普通业务不需强制升级。

## 1.0.0 — 2026-11-15

- 建立首份经过审核的 `/api/v1` 契约基线，兼容既有业务路径、会话鉴权及存储数据。
- 新增公开 `/protocol` 能力发现；允许打包客户端来源 `agency://app`，仍执行相同 Bearer 鉴权。
- 补齐请求／返回模型、文件响应、Socket.IO 恢复规则；请求文档与路由校验共用字段定义。
- 独立 PowerShell 7 客户端验证两套完整流程，并校验真实返回与文档一致。
- Web、Electron 与第三方客户端必须平等使用公开业务接口；当前没有弃用接口，既有客户端无需迁移。
