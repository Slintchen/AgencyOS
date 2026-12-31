# 公开 API 版本兼容约定

[English](api-compatibility.md) | **简体中文**

这是项目后续维护必须遵守的约定。当前业务协议为 **`/api/v1`**，契约版本见 [OpenAPI 快照](../contracts/openapi-v1.json)。Web、原生客户端与第三方客户端使用相同 HTTP 接口、Bearer 会话、权限检查、返回字段、文件与房间事件。本地平台服务仅处理偏好、凭据和窗口，不得代替公开业务接口或绕过服务端鉴权。

## 1.60.0

- 最低客户端契约仍为 `1.0.0`。除[桌内配乐检查](client-development.zh-CN.md#table-music)外，网易云预览与原子导入还要求 `tables.music-netease-v1`，可与 `tables.music-library-v1` 共存。两种来源均无需网易云 Cookie，预览信息不授予播放权，不得回退到主持人凭据。
- `admin.sdk-upgrade-v1`：升级到更高模块版本并经管理员明确确认时，SDK 可保持不变，或在主、次版本不变时上调至宿主支持的补丁版本（如 `0.3.7` → `0.3.17`）。仍须保留原 ID、名称、入口和已有网页。[确认流程](#1390)和同版补装网页的条件不变。

## 1.59.0

- 最低客户端契约仍为 `1.0.0`。仅当目标实例公告 `tables.music-v1` 且运行中的模块启用 `tables.features.music` 时才使用[桌内配乐](client-development.zh-CN.md#table-music)。未启用该能力的在线 OpenAPI 不含这些路由和事件。不能从版本号或仓库快照推断实例已启用。
- 有 `tables.music-library-v1` 时只添加 `library:10001` 这类[公开曲库](music-library.md)编号。旧数字编号保留在歌单中，但此模式不为其取源。配置无效时添加和取源均返回 `503`，不得换用其他提供方或他人登录重试。
- CoC7 保留原六项操作、队列 ID、重试回执和无内容的 `coc7:changed` 通知。进行中旧入口仍可查暂停和非当前队列项；新桌入口仅允许当前播放项。**调查封存后旧入口取源也返回 `409 COC_MUSIC_CLOSED`**，应停止播放并丢弃缓存地址。

## 1.58.0

- 检测 `coc7.dice-bridge-v1`（守密人桌内选用骰娘）和 `tables.dice-bridge-sheets-v1`（角色卡同步）。向 `POST /dice-bridge/tables/{tableId}/sheet` 提交 `{}`，返回 `{"data":{"pending":true}}` 表示将在本人下条指令前覆盖本人平台卡当前的合规字段。最低客户端契约仍为 `1.0.0`。
- 仅独立版连接器轮询时发送 `X-Dice-Bridge-Sheets: 1`。需要同步而缺少该头时返回 `409 DICE_BRIDGE_UPGRADE`。OneBot v11 不自动同步。若 `inbox.message.sheetCommands?: string[]` 带有同步指令，须先按顺序逐批执行 `.st`，回执必传 `sheetOk: boolean`。同步失败时跳过原指令，提交 `sheetOk: false` 和 `outputs: []`；平台私信通知发起人，在其下条指令前重试同步。详见[连接器指南](../examples/modules/dice-chat/DICE-BRIDGE-README.zh-CN.md)。

## 1.57.0

`storage.scenario-repository-v1`：在 `GET /scenario-store` 的仓库作品上读取可选 `repository.{slug,revision}`。服务未配置仓库时可能没有这类作品。下载工程或封面时用 `GET /bookshelf/{id}?revision=…` 或 `GET /bookshelf/{id}/cover?revision=…`，原样传回对应的 64 位小写十六进制版本。`409 SHELF_CHANGED` 后刷新并重新核对许可，不得去掉版本静默重试；`404 SHELF_MISSING` 后移除失效条目。本站分享不传版本，旧客户端仍可直接读当前稿。最低客户端契约仍为 `1.0.0`。

## 1.56.0

- 最低客户端契约仍为 `1.0.0`。[CoC7 规则建议与复盘](client-development.zh-CN.md#studio-suggestions)分别检查能力，旧客户端仍可自由开团。不要向不支持的目标发送 `mapEffects`，也不要在覆盖草稿时静默删掉。缺少 `studioRecap` 不得从原稿或现卡重建复盘。
- 已结算的 CoC7 调查仅结团时的 KP 和在席玩家可见，平台 GM 和未绑定工作室的调查也受此限制。失权时清掉旧列表项和私有视图。未裁建议封存时失效，不得带到别桌重放。通用桌不变。

## 1.55.0

最低客户端契约仍为 `1.0.0`。无适配的草稿保持原流程，不得自动选版或静默移除适配。覆盖含适配的草稿时省略 `adaptation` 返回 `409 STUDIO_ADAPTATION`。请重读草稿，明确提交所选版次，仅在作者确认清除时提交 `null`。旧客户端可另建草稿。原发布版与公开章节响应不变。见[规则适配](client-development.zh-CN.md#studio-rules)。

## 1.54.0

- 最低客户端契约仍为 `1.0.0`。仅在具备 `coc7.copy-enrollment-v1` 时提供[复制报名](coc7-play.zh-CN.md#copy-enrollment)，不得静默改用原卡。结果不明时按原 UUID、原参数（含 `cardVersion`）重试，以返回席位的 `characterId` 和可选标记 `copied: true` 为准。
- [章节地图](client-development.zh-CN.md#chapter-maps)须同时具备 `coc7.chapter-maps-v1` 和 `tables.chapter-maps-v1`。换图遇 `409` 或结果不明，先重读再请 KP 确认，不自动重发，也不回退到仍仅限招募期的工程替换。

## 1.53.0

- 最低客户端契约仍为 `1.0.0`。[主持手册操作](client-development.zh-CN.md#coc7-handbook)除下述 CoC7 工作室条件外，还要求当前身份有 `hasScenario: true` 且模块声明 `coc7.studio-handbook-v1`。缺少新能力时保留只读章节面板，不用聊天、私聊或普通新建 NPC 模拟手册操作。自由开团不变。
- 区分切章与手册操作。切章 `PATCH` 结果不明时重读进度；手册 `POST` 结果不明时按原动作、原请求体和原 UUID 重试，不换操作号、不替换成新章节版本。权限变更时清空私有视图。
- 另行上板须同时有 `tables.features.board`、`tables.board-v1` 与 `tables.board-put-once-v1`。禁止降级为可覆盖的 `put` 或 `restore`，即使收到 200 也要检查 `rejected`。旧客户端仍可按原规则编辑线索板。

## 1.52.0

- [CoC7 发起调查](coc7-play.zh-CN.md#studio)：仅在运行模块声明 `coc7.scenario-studio-v1` 且 `studio.launch` 为 `module` 时提供选版。不要把绑定请求发给可能忽略新字段的旧服。不绑定仍可省略两个新字段，旧桌无需迁移。
- `POST /coc7/scenarios` 提交 `scenarioReleaseId` 时必须带 UUID `operationId`。新建返回 201；同一创建人同号同参（含原密码）重放返回 200 和原桌的当前视图。丢响应或 `409 COC_BUSY` 时原样重试；同号异参返回 `409 COC_OPERATION_CONFLICT`。
- `PATCH /coc7/scenarios/{id}` 只编辑招募。为兼容旧客户端，空白桌和已绑定桌均忽略且不保存额外的 `operationId`、`scenarioReleaseId`，不按操作号重放。仍须通过权限、招募状态和 `version` 校验。**200 仅表示招募已更新**，不会新增、更换或解除绑定，也不会改变章节进度。仅当请求包含 `scenarioReleaseId`（含 `null`）时，成功响应附带 `Agency-Ignored-Fields: scenarioReleaseId`，不回显字段值。客户端应提示选版未生效；若要改用其他版本，请新建调查。
- `hasScenario` 是随身份变化的可选提示。章节从 `GET /tables/{id}/scenario` 单独读取，不从列表或推送提取。权限失效时清空旧视图；旁观的平台 GM 不是本桌 KP。

## 1.51.0

- 服务端提供 `tables.scenario-adapters-v1` 时，核对运行模块的[工作室能力](client-development.zh-CN.md#scenario-studio)及 `studio.launch`。仅 `generic` 使用 `POST /tables`，`module` 走模块自己的开桌流程。旧服仍按原通用桌条件判断。已有发布版和各桌进度无需迁移。
- `POST /scenario-studio/check` 为可选操作，作者主动要求后才发送整稿。检查不会授予开桌权限，也不会替换或发布草稿。即使此前检查通过，模块仍可在正式提交时以 `409 STUDIO_RULE` 拒绝。

## 1.50.0

- 发现 `coc7.chase-v1` 后才开放[追逐](coc7-play.zh-CN.md#追逐)。追逐全桌可见，不限于某个场景。不要把 KP 候选名单和资源余额放到共享路线中。收到房间事件后重新读取。
- 旧端仍可口述追逐、使用原有战斗入口。不得要求先结束追逐才能开战。提出或批准建议均不代表已扣除 HP 或弹药。

## 1.49.0

- 发现 `coc7.mythos-v1` 后才启用[法术与典籍](coc7-play.zh-CN.md#法术与典籍)。旧端仍可自由掷骰和手动调整。施法孤注是再次付费的施法尝试，不能用普通孤注替代。
- 卡主已知条目、本桌进度和本桌 KP 机密分别处理。机密不得并入普通卡面、共享缓存、聊天或导出。旧桌缺少历史快照时，不拿现卡补齐。

## 1.48.0

- 发现 `coc7.advanced-combat-v1` 后才发送[枪械与战技](coc7-play.zh-CN.md#枪械与战技)的可选字段和动作。沿用 `/api/v1/coc7/scenarios/{id}` 下的 `POST /combat/start` 与 `POST /combat/commands`，不新增路由，不提高最低客户端版本。
- 缺少该能力时保留普通攻击和手动裁定。不要把待结算的分组射击拆成多次单发，也不要猜测弹匣规格、伤害段或命中数。

## 1.47.0

- 分别检查 `coc7.sanity-v1`、`coc7.experience-v1`。旧端仍可调整资源、进行单项成长。不得从资源差额推断私密原因。见[调查指南](coc7-play.zh-CN.md)。

## 1.46.0

- 标准对抗检查 `coc7.opposed-rolls-v1`，孤注一掷检查 `coc7.push-roll-v1`，不要用实时推送标识 `coc7.push-v1`。旧端仍可自由掷骰。若燃运被拒绝，应刷新原骰，不预扣幸运。

## 1.45.0

- 按 `coc7.opposed-links-v1` 开放[事后关联对抗](coc7-play.zh-CN.md#事后关联对抗)，旧端按普通系统消息展示。不改变自由掷骰、战斗或最低客户端版本。

## 1.44.0

- 按 `coc7.enrollment-v1` 开放退改重提和清退；`coc7.snapshots-v1` 表示支持结团快照，具体桌仍须检查 `snapshotStatus`，不能用现卡补历史。
- `coc7.history-v1`、`coc7.statistics-v1` 和 `coc7.archive-v1` 分别提供分页、个人统计和离线 ZIP。原有数组列表和文本导出仍可用，不代表全部历史。见[调查生命周期](coc7-play.zh-CN.md#调查生命周期)。

## 1.43.0

- 按 `coc7.combat-console-v1` 开放 `adjust`、`mode=narrative` 和 `GET /combat/options?mode=narrative`，不依赖 NPC 自律。`manual` 仍为半自动。纯口胡时关闭规则行动和战斗燃运入口，仅由 KP 推进、结束。见[切换与写回规则](coc7-play.zh-CN.md#战斗状态机)。

## 1.42.0

- `coc7.combat-treatment-v1`：`aid` 不再限制阵营；新增 `medicine`，仅在当前角色有可用 `medicine` 值时提供，旧战斗快照可能没有该字段。两者都默认救治自己。`autoPaused` 也可表示等待 KP 裁定，使用 `next` 继续。见[战斗指令](coc7-play.zh-CN.md)。

## 1.41.0

- CoC7 公开调查员检定和 NPC 检定可用同一个 `operationId` 重试；相同请求返回原结果，改动请求体返回 `409 COC_OPERATION_CONFLICT`。
- CoC7 战后恢复裁定仅限本桌守密人，并要求对象当前 `version`、`operationId`、意识状态、重伤标记和原因。裁定只改变状态元数据，不改变 HP；重试幂等。
- 调查员用火器找掩体时，`GET /coc7/scenarios/{id}/combat` 保持 `pending.phase=luck`、`pending.defense=dive`，在防守方确认掩体骰前不生成 `attackRoll`。防守方可先燃运，确认后再由射手确认并结算。
- CoC7 武器投影增加 `manualReason`；`pending.firearm` 标识枪击，客户端不得提供无效的近战反击。无法确认的全自动射击或不支持的伤害表达式继续交守密人手动裁定。

## 1.40.0

- 仅当平台和模块分别声明 `tables.multiclass-v1`、`<id>.multiclass-v1` 时，`POST /tables` 可传布尔值 `allowMulticlass`。开桌后固定，省略或旧桌视为关闭。不支持该选项时传入会返回 `400 TABLE_RULE_SET`。
- 对这些模块，`values.classId` 为初始职业，`level` 为总等级，`multiclass` 只列副职 `{classId, level}`。列表非空即为兼职，所坐的所有未结束桌都须允许。玩家报名、主持放置 NPC、修改卡片时均可能返回 `400 TABLE_RULE_MISMATCH`。应提示核对桌规或换卡，不要自动删去副职。无此能力的模块不受影响。

## 1.39.0

- `admin.sdk-upgrade-v1`：`POST /admin/modules` 返回 `upgradeFrom` 时展示新旧版本，用户确认后在 `POST /admin/modules/confirm` 原样回传该值，仍须密码与信任确认。`409 PACKAGE_CHANGED` 须重新预览。旧客户端不能确认升级。
- `GET /admin/settings` 中升级包有 `previousVersion`，且加载失败或持续加载超过五分钟时，向管理员提供恢复选项。以失败包摘要调用 `DELETE /admin/modules/failed/{id}?restoreFor={sha256}`，核对 `restoredVersion` 并等待重新加载。不传参数移除失败升级包会收到 `409 PACKAGE_NOT_FAILED`。恢复只涉及模块包，不撤销数据变化。

## 1.38.0

- `admin.sdk-web-v1`：`POST /admin/modules` 预览返回 `web: true` 时，须同时提示网页公开、脚本能访问同源浏览器数据。`addWeb: true` 表示补装。用户明确同意后，向 `/admin/modules/confirm` 额外传 `trustWeb: true`。旧客户端无法确认含网页的包；旧包流程不变。`409 PACKAGE_CHANGED` 须重新预览，`409 PACKAGE_CONFLICT` 不可覆盖。仅在 `/protocol` 公告 `<id>.sdk-web-v1` 时打开 `/api/module-web/<id>/`，不传凭据。

## 1.37.0

- 单独检查 `sheets.creation-v1`。`GET /modules` 可在 `sheets.kinds[].creation` 提供有序字段 `fields` 和预设 `presets`（`label` 按语言、`values` 按字段 ID 索引）。这些是表单提示，不授予权限，也不代表必填。缺少或不支持时使用普通表单。`POST /sheets` 仍提交选中的 `kind` 和实际 `values`，不传 `creation`、预设编号或 `ruleSet`。
- 先检查 `GET /protocol` 的 `tables.rule-sets-v1`，再从 `GET /modules` 读取运行中模块的 `sheets.kinds`。用玩家卡种（`seat: "required"`）声明的 `ruleSet` 字符串作为选项，不能从名称、模块版本或第一个卡种推断规则版。未声明规则版的模块沿用原流程，省略 `ruleSet`。若模块已声明规则版而服务器未公告该能力，禁用开桌和入座，不要静默丢弃选择。
- 模块声明规则版后，主持必须在 `POST /tables` 中选择其一，例如 `{"module":"my-rules","title":"北门","ruleSet":"2024"}`。应选未选、传入未知规则版或向未启用的模块传入规则版时，返回 `400 TABLE_RULE_SET`。桌视图返回选定的规则版。重试须保留原 `ruleSet` 和已选的 `scenarioReleaseId`；复用成功开桌的 `operationId` 改选另一受支持的规则版会返回 `409 TABLE_OPERATION_CONFLICT`。
- 玩家报名 `POST /tables/{id}/join` 和主持添加 NPC `POST /tables/{id}/sheets` 都传 `sheetId`，不能另传规则版覆盖。按模块、入座资格（NPC 看 `hostSeat`）及卡种 `kind` 对应的规则版筛选本人角色卡。服务端核对卡主和已存卡种。收到 `400 TABLE_RULE_MISMATCH` 时请用户改选匹配的卡。旧桌缺少必需的规则版时，不得当作任意版通用或擅自指定默认版。

## 1.36.0

- 在工作室能力之外单独探测 `tables.scenario-releases-v1`。已支持工作室的旧服仍可手填 `scenarioReleaseId`。缺少 `publishedAt` 的旧版也可选。开桌用发布号，不用草稿号、标题或修订号。见[发布版分页](client-development.zh-CN.md#scenario-studio)。
- 切换服务器、账号或模块时清除私有摘要和选版。选定版本失效时请用户重新选择，不能擅自改用最新版或开无剧本的桌。用同一 `operationId` 重试时保持原请求不变。
- 以 `hasScenario` 判断能否读取章节，不要只看桌状态。未开团就结团的桌不会向玩家开放章节。接任主持也不获得原作者的草稿或发布历史权限。

## 1.35.0

- 分别探测 `tables.scenario-resources-v1` 与 `tables.tactical-setup-v1`。无资源库的旧剧本和原有只发地图的 `publish` 仍可使用。旧服不支持时保留本地原稿、说明原因，不要静默丢弃资源、事件或必要依赖。
- 工作室更新会替换整稿，读写时保留 `library`、`resources` 与 `publicResources`。已有非空资源库时，省略资源库会被拒绝（`400 STUDIO_RESOURCE`）；清空需显式传入 `library: []` 并解除引用。省略公开清单即全部私有，不等于公开所有关联项。玩家端缺少 `chapter.resources` 时按空列表处理。
- 安装工程前须由主持确认替换，提交两个最新版本号，不能用章节进度版本或草稿修订号代替。请求耗尽移动额度前先检查 `policy.exhaust` 与行动方式。未知视觉效果可静态显示。
- 省略 `enter_scene.ids` 时仍允许任一符合条件的棋子入场触发。不要为了兼容旧服而删除已指定的名单，否则其他玩家可能提前消耗事件。通用桌开团若收到 `409 TACTICAL_EVENT_REFERENCE`，先核对在座玩家及事件引用，重新绑定失效角色位并确认发布地图与事件，再重试开团。
- 玩家可见内容以服务端裁定为准。`GET /tables/{id}/tactical-events` 的玩家响应保留 `steps` 空数组。只在有 `currentStep` 时显示当前句，权限变化立即清理缓存。见[接入、控制与恢复](scenario-resources.zh-CN.md)。

## 1.34.0

新增 `tables.tactical-events-v1`。启用沙盘的桌可配置独立事件状态，支持四种触发源、嵌套条件分支、步骤恢复和稳定步骤 ID。新增主持人专用变量接口，提供按桌全局变量、按地图变量、五种强类型以及服务端 UTC 偏移时间求值。事件和变量接口共享 revision 与 CAS；变量步骤与游标原子持久化。预演只操作内存副本。主持可暂停、恢复、推进或跳过演出，跳过仍会结算变量和规则模块状态动作。玩家只获得触发时服务端白名单授权的演出步骤，不会收到变量表、未触发定义、主持备注与动作负载。规则模块可实现带稳定幂等键的事件动作处理器。

## 1.33.0

新增 `tables.dice-bot-setup-v1`。支持聊天且声明 `<模块 ID>.dice-bridge-v1` 的通用桌模块可在 `POST /tables` 传入 `diceBotId`，省略即使用内置掷骰。只可选用自己的个人骰娘或平台级骰娘。`PATCH /dice-bridge/bots/{botId}` 接收 `{name,description}`。个人连接由所有者编辑和撤销，平台级连接由平台 GM 管理。原有桌绑定接口保留。

## 1.32.0

通用团首接 `tables.scenario-studio-v1` 与 `<模块 ID>.scenario-studio-v1`。新增个人剧本、只读发布版和桌进度接口。桌视图的 `hasScenario` 表示当前用户可读取本桌章节。玩家只能获得当前章节的标题、编号与公开文本。参见[接入说明](client-development.zh-CN.md#scenario-studio)。

## 1.31.0

`storage.scenario-shelf-v1` 增加 `/bookshelf` 与 `/scenario-store`，仅接收完整剧本。`PUT /admin/cloud-storage` 支持可选的 `quotaMiB`。旧版 `/cloud/{kind}` 保留读取，写入返回 410。

## 1.30.0 (历史版本)

个人工程备份 `storage.private-backups-v1` 默认关闭。平台 GM 通过 `PUT /admin/cloud-storage` 设置 `{enabled}`。登录用户通过 `GET /cloud/{kind}` 和 `PUT /cloud/{kind}` 读写本人最新的 `studio` 或 `map` 快照。请求传入字符串 `payload` 与读取时的 `revision`（首次为 0），请求体最多 12 MiB。版本冲突返回 409。关闭后保留旧备份，隐藏内容并拒绝写入（403）。

## 发现能力与完整字段

使用公开的 `GET /api/v1/protocol` 获取 `apiVersion`、`contractVersion`、`minimumClientContract`、`capabilities`、`socketIo` 和兼容约定位置。API 版本与客户端安装包版本独立。旧服务器可能对此接口返回 404，客户端应提示能力信息缺失，不能假设新功能一定存在。

完整机器可读字段见 [OpenAPI 3.1](../contracts/openapi-v1.json)：请求、返回模型、路径与查询参数、错误结构、上传大小、文件媒体类型及 `x-socket-io` 事件协议。文件只包含公开结构，不包含整本规则书或任务真相。[错误码目录](../contracts/errors-v1.json)列出现有错误；未知错误码仍按失败处理并显示服务端说明。

请求字段规范与运行时校验共用定义。所有权、报名锁卡、报告是否收齐、操作类型的附加要求、版本等还需由服务端检查；JSON 格式通过不代表有操作权限。补充参考：[三角机构接口](../apps/server/API.md)、[CoC 接口](../apps/server/COC7_API.md)。

## 版本规则

- 补丁版：修正文档或恢复已承诺行为，不改变有效请求和字段含义。
- 次版本：新增接口、可选字段、能力与枚举值。客户端忽略未知返回字段；未知枚举保留原值展示并禁用不支持的操作，不能当作已知的成功结果。
- 主版本：删除或改名接口／字段、增加必填请求字段、收窄有效输入、改变返回结构、ID／游标含义、认证方式或事件语义，必须发布 `/api/v2` 并保留 v1 迁移期。不能仅因官方客户端更新就让第三方客户端失效。
- 弃用需在中英变更日志中公告，并在受影响接口返回 `Deprecation`、`Sunset` 和迁移 `Link`；公告后至少维护 **180 天**。v1 中已弃用的接口：三角机构的无前缀路径，2026-11-29（契约 1.8.0）公告，至少保留到 2027-06-01；每个都有对应的新路径 `/api/v1/ta/` 加原路径（能力 `ta.prefixed-routes`），契约中的 `x-successor` 和响应的 `Link` 都给出新路径。安全紧急事件缩短期限时须有明确事件与迁移说明。
- 权限泄漏修复属于安全修正；第三方客户端不能依赖越权内容。只有桌的主持人才是这张桌的总经理或守密人：平台 GM 对其他桌只能只读旁观，调查进行中也读不到自己不在其中的私聊。

## 传输、并发与恢复

普通成功为 `{data: ...}`，错误为 `{error:{code,message,details?:[{path,message}]}}`。OpenAPI 本身、图片及记录导出例外，按媒体类型读取，不能统一取 `data`。

`GET /health` 检查公共 API 和 MongoDB。`X-Agency-TA-Ready` 与 `X-Agency-CoC7-Ready` 响应头分别表示两套规则的就绪状态。模块初始化失败时，该模块的 REST 路由和离线快照沿用 `503` 错误结构，消息指出暂不可用的模块。账号和已就绪模块仍可访问，服务重启时会重新检查。

401 时结束本地会话；没有刷新令牌协议。受保护图片和导出使用 Bearer 请求头，令牌不得进入图片查询串、导出 URL、日志或背景服务。缓存按服务器、账号、规则模块隔离；任意一项切换就清理私有状态。

409 先重读并核对。结果未知时保留原始请求和操作 UUID；只有明示幂等的操作才能自动用完全相同内容重试。公开聊天和掷骰不普遍支持操作编号，不得对所有 POST 自动重试，否则可能重复消息或重骰。429 退避，413 缩小文件。

三角机构使用 Socket.IO v4 客户端（Socket.IO 协议 5、Engine.IO 4），根命名空间 `/`，路径 `/socket.io`，握手 `auth:{token}`。普通 WebSocket 不兼容。`room:join({roomId}, ack)` 回 `{ok,error?}`；`room:leave({roomId})` 没有业务确认。事件为 `message:created`、`message:updated`、仅发给外勤房间的 `mission:updated`，以及只发给本人当前公司连接的 `notification:created`（能力 `notifications.feed-v1`）。系统消息 ID 可能不是 UUID，应视作不透明字符串；TA 分页游标原样传回，不自行解析。

发信或发布成功表示邮件或公告已保存。服务端另行投递收件人通知。发生投递重试时，通知可能稍后才会出现在 `GET /notifications/pending` 或 Socket.IO 事件中。

断线后携带当前令牌重连、重新入房、读取有权访问的房间与 REST 历史，按消息 ID 合并；QA 修改次数较多的版本优先，不能让晚到的旧 HTTP 响应覆盖新结果。广播可能丢失或重复，不是持久投递凭证。原始骰面必须保留。会话失效／退出后断开连接并清理私有待处理状态。

CoC 当前用 REST 轮询，不接收 TA 事件。活跃时约 4～5 秒取消息，后台降低频率，切换房间取消旧请求并按 ID 去重。`before` 为当前可见消息 ID，公开／私聊分页返回 `{items,hasMore}`。私聊缓存与公共流分离：调查中仅双方可读；完成后 KP 导出全部私聊，玩家仅导出本人参与的会话。媒体格式、上限与隐私范围均属于接口约定。

## 发布必检项

1. 每个业务路由与请求体必须有公开契约；路由覆盖测试会阻止遗漏。
2. `npm run test:contract` 在全部回归测试中校验真实 JSON 返回及权限投影；导出和图片字节另有测试。
3. `npm run verify:independent-client` 使用独立 **PowerShell 7／.NET HTTP 实现**，在隔离库跑通两套规则。Node 只准备服务器与临时 GM，不执行客户端业务步骤。
4. `npm run api:export` 生成快照，按兼容约定审核差异、更新[变更日志](api-changelog.zh-CN.md)并提交；CI 必须通过 `npm run api:check`。
5. 新业务先有第三方可用的公开接口，再由官方客户端依赖；不能用本地平台服务代替公开业务接口。使用独立客户端副本的 `npm run verify:csharp-client` 额外验证原生 Core 的完整业务与真实 Socket.IO，使用隔离测试库。
