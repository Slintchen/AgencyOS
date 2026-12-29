# 章节资源与实桌演出

[English](scenario-resources.md) | **简体中文**

**发布私有快照**、**开桌时绑定发布版**、**替换本桌地图与事件**是三个独立操作，不会自动连做。只想试演出？直接在招募中的桌上用下面的内置示例，不必上传剧本。

## 先试一次双人牢房

1. 使用[通用团](../examples/modules/dice-chat/README.zh-CN.md) `0.8.0`（`dice-chat`，模块 SDK `0.3.16`）。等两名玩家携卡加入，确认两人均未倒地。主持选择统一或顺序回合，不要选自由行动。首次体验建议关闭战争迷雾，方便两人倒地后看清看守的动作。
2. 开团前在沙盘侧栏点**「发布地图与事件 → 双人牢房」**。如果开桌时绑定了新建的《雾港来信》私有发布版，也可选**「当前章节 → 旧海关 · 地下牢房」**。核对场景、事件，分别为「调查员」`hero`、「同行者」`ally` 指定一张不同玩家的卡。系统不会代选。
3. 核对替换范围，勾选确认后点**「确认发布地图与事件」**。这会启用沙盘，替换场景、部署、标注、探索记录、事件和变量，重置回合，保留桌内沙盘设置与棋子外观设计。发布后无法撤销。旁边仅发布地图的旧入口**不安装事件**。
4. 开团并开始首回合。在「剧情演出」选择「押入牢房」，点「手动触发」。仅主持可见的 `enter-cell` 把两人一起传送到「牢房内」同组的两个不同落点。**`hero` 与 `ally` 都到达 `cell` 后**才触发「铁门后的脚步」`wake-up`。旁观者先闯入不会消耗这次机会。受众另行判定：触发时能目击 `(4,4)` 的玩家才会看到演出。
5. 两人倒地，本回合移动额度归零。私有全局变量 `wake_count` 共加一次。短暂等待后，画面四周暗下再渐退，看守现身、走近、转身说话。主持点**「推进对白」**结束这一句。开启迷雾时，能收到对白不等于能看清每枚棋子。仍在走廊的旁观者不应收到牢房对白。

`manage.override: true` 只覆盖沙盘上的倒地状态。`manage.exhaust: true` 需要模块授权（`policy.exhaust`）及统一或顺序回合（`settings.turn` 为 `shared` 或 `ordered`），会清空移动额度并禁止玩家本回合使用传送门。新回合恢复移动额度，**不会解除倒地**。主持将 `override` 设为 `null` 即可恢复跟随角色卡。两项操作都不扣人物卡的生命值、行动点或其他资源。

## 上传一份私有剧本

在[剧本工作室](studio.zh-CN.md)里关联资源，逐章预览玩家视角。关联默认私有。一名看守可以在多章复用；修改说明会影响所有关联章节。某章才需要的秘密请放进本章主持笔记，不要写在公开说明中。

点「发布私有快照」，选模块，再选新建或沿用个人草稿。探测能力不会上传草稿。「仅上传检查」和确认发布都会发送**整份**剧本，包括大纲、附录、主持笔记、演出提示、未关联的资源、实桌地图工程及其 PNG 切片。仅检查不保存。招募和进行期间，绑定桌的现任主持（包括接任者）可阅读该发布版。单独附加的资源配图不随此次操作上传。请另行保留完整工程备份；私有发布不等于书架备份或社区分享。

### API 示例：复用人物，只公开一条线索

以下路径均相对于 `/api/v1`，使用当前用户的 Bearer 会话。先查 `GET /protocol` 和 `GET /modules`，确认有 `tables.scenario-resources-v1` 和[已接入工作室的发布目标](client-development.zh-CN.md#scenario-studio)。部署实桌地图还需模块支持沙盘，服务端提供 `tables.tactical-events-v1` 和 `tables.tactical-setup-v1`。

`POST /scenario-studio`（请求上限 8 MiB）。以下最小剧本**没有可部署的地图**：

```json
{
  "module": "dice-chat",
  "title": "钟楼",
  "library": [
    { "id": "guard", "kind": "人物", "name": "老莫", "detail": "他知道暗号。" },
    { "id": "key", "kind": "线索", "name": "铜钥匙", "detail": "钥匙柄上刻着灯塔。" }
  ],
  "chapters": [
    {
      "id": "6472cc01-2100-4f37-a29a-f986bf7f2c50",
      "title": "牢房",
      "blocks": [{ "id": "opening", "kind": "公开描述", "text": "脚步声在门前停住。" }],
      "resources": ["guard", "key"]
    },
    {
      "id": "6472cc01-2100-4f37-a29a-f986bf7f2c51",
      "title": "钟楼",
      "blocks": [{ "id": "bell", "kind": "人物对白", "text": "等钟响三声。" }],
      "resources": ["guard", "key"],
      "publicResources": ["key"]
    }
  ]
}
```

- `library` 可省略，最多 2,048 项，ID 在本稿内唯一。`kind` 为 `地图`、`人物` 或 `线索`。只有地图可以附带 `setup`。人物条目只是文字资料，不是已部署的 NPC 或人物卡。
- `resources` 按顺序关联库中的资源 ID。`publicResources` 必须是本章关联项的子集；两份清单各自不得重复。公开清单缺省或为空均不公开。引用缺失、重复或公开未关联项都会被拒绝（`400 STUDIO_RESOURCE`）。
- 可选 `requires` 最多列出 64 个不同的单行能力名，例如 `"requires": ["tables.tactical-setup-v1"]`。只认平台及**所选模块**的能力。即使资源尚未关联，缺少必要能力也会被拒绝（`409 STUDIO_DEPENDENCY`）。检查不会安装插件或执行代码。可选样式不应列为必需依赖。
- `PUT /scenario-studio/{draftId}` 提交完整可编辑正文及当前 `revision`，不含 `module`。每章只传 `blocks` 或旧版的 `text` 和 `hostNotes`，不能混传。保留原有关联。已有非空库时不能省略 `library`；要清空须显式传 `library: []` 并解除全部引用。遇到 `409 STUDIO_REVISION`，用 `GET /scenario-studio/{draftId}` 重读并核对双方修改。密集图层可能在上传大小合规时仍超过存储上限（`413 STUDIO_SIZE`），请精简图层或拆分工程。

### 生成只读版、绑定与阅读

1. 用返回的草稿 `data.id` 和 `data.revision` 调用 `POST /scenario-studio/{draftId}/releases`。新稿请求体为 `{"revision":1}`。对同一修订重复此请求会返回同一只读发布版。如果仅此步失败，在原面板点「重试发布」，无需再创建草稿。
2. 开桌时选版或手填**发布版**的 `data.id`，不要用草稿 ID。通用桌调用 `POST /tables` 时将它作为 `scenarioReleaseId`，连同 `module`、`title` 提交。自管桌走模块自己的开桌流程。需使用同一账号及模块，仍需开桌权限。
3. `GET /tables/{id}/scenario` 返回 `version` 和 `chapter`。只有主持另获 `release`（不含 `mapEffects`）。[CoC7 封存后](coc7-play.zh-CN.md#studio-suggestions)，连 KP 也只得最终公开章和进度版本。招募中或未开团就结团时，玩家不能阅读章节。开团后玩家只能读到本章的 `id`、`title`、公开 `text` 以及按关联顺序排列的可选 `resources`。每项**只有** `id`、`kind`、`name`、`detail`，无其他关联、工程、依赖、分支目标、主持笔记或后续章节。上例首章无公开资源，第二章只显示钥匙。
4. 开团后由主持 `PATCH /tables/{id}/scenario`，示例 `{"version":0,"chapterId":"6472cc01-2100-4f37-a29a-f986bf7f2c51"}`。使用最新的**章节进度**版本。换章不会安装地图或触发演出，替换工程**仅限招募中**。开场后的 [CoC7 章节换图](client-development.zh-CN.md#chapter-maps)是另一项操作。

<a id="replay"></a>

### 两版开三桌

用上例初版（r1）开甲桌，开团后按上一步切章。再对**同一草稿**提交 `PUT`，带 `revision: 1`，将首章改名为「码头」，保留章节 ID。用返回的修订号发布 r2。若支持 `tables.scenario-releases-v1`，可用 `GET /scenario-studio/releases?module=dice-chat&draftId={draftId}` [查到两版](client-development.zh-CN.md#scenario-studio)。分别用新的 `operationId` 开乙桌（r2）、丙桌（r1）。主持重读三桌，应得到：

| 桌 | `release.revision` | `chapter.title` | `version` |
| --- | --- | --- | --- |
| 甲，续团 | 1 | 钟楼 | 1 |
| 乙，新版开场 | 2 | 码头 | 0 |
| 丙，旧版重开 | 1 | 牢房 | 0 |

用旧版重开不会回退甲桌或还原草稿。新桌不继承其他桌的卡位绑定、探索记录、变量改动或事件进度。若发布版带地图，各桌仍需分别安装。

## 一次安装地图与事件

部署绑定地图时，按 `chapter.id` 在主持的 `release.chapters` 找到本章，从该章 `resources` 取 ID，而不是查玩家公开列表。对应 `release.library` 条目须为带 `setup` 的 `地图`，无需对玩家公开。也可选「地图文件」转换本机 `.agency-map.json`，或用内置的「双人牢房」。**任一来源**都要核对并确认替换。

先从 `GET /tables/{id}/tactical` 读 `version`、`policy`、`settings` 和 `cards`，从 `GET /tables/{id}/tactical-events` 读 `revision`。招募中的桌由主持发送**一次** `PUT /tables/{id}/tactical-setup`。下例用于绑定的《雾港来信》地图，**不是**前面的纯文字示例。版本号和卡号须换成本桌实值：

```json
{
  "version": 3,
  "revision": 0,
  "resourceId": "cell",
  "bindings": [
    { "slotId": "hero", "cardId": "card-a" },
    { "slotId": "ally", "cardId": "card-b" }
  ]
}
```

服务端只从绑定发布版的当前章节读取 `resourceId` 对应的地图。直传工程时将 `resourceId` **替换**为 `setup`，两者不能同时出现。下面的完整最小请求有两个可通行的格子，无事件和角色位：

```json
{
  "version": 0,
  "revision": 0,
  "bindings": [],
  "setup": {
    "scenes": [{
      "id": "hall", "name": "Hall", "width": 2, "height": 1,
      "ground": [1, 1], "rugs": [0, 0], "objects": [0, 0], "props": [0, 0], "blocked": [0, 0]
    }],
    "slots": [], "events": [], "variables": [], "utcOffsetMinutes": 480
  }
}
```

- `TacticalSetup` 包含 1–32 个[沙盘场景](tactical-map.zh-CN.md)、最多 128 个玩家角色位（`id`、`name`、`scene`、`x`、`y`）、事件和变量**定义**、以分钟计的 UTC 偏移。为 `scenes[].pawns` 中的每枚 NPC 指定固定 ID。NPC 与角色位的 ID 跨场景唯一，动作引用这些 ID。安装时服务端新建 NPC 编号，每个角色位恰好绑定一张不同的本桌玩家卡。
- 工程中不能传编辑器原档、试跑进度、实桌编号、所有者、控制者、人物卡数据、自定义棋子图片、整张图集或资源独立配图。编辑器只把用到的图像切成 PNG 格子。导入前请将所有棋子吸附到格子中心。NPC 只用内置外观或支持的配方，初始朝向用实桌默认值，可用 `face` 转身。玩家角色位带名称、位置，不带外观，不能预设隐藏或倒地。
- 便携工程不支持重复事件、交互或变量监听绑定、通用模块 `action` 载荷、`manage.controller`，以及指定 `user` 或 `kind: "private"` 的 `cell` 操作。请修改原稿，不要悄悄丢掉行为。每个事件**每桌只触发一次**。区域触发只检查落点，不检查沿途每一格。
- 请求上限 12 MiB；初始化后的事件与变量状态按 BSON 计算不得超过 1.5 MiB（`413 TACTICAL_FULL`）。图层尺寸或 PNG 头部无效会被拒绝（`400 VALIDATION_ERROR`）。已有运行记录的桌不能再替换（`409 TACTICAL_EVENT_LOCKED`）。
- 检查通过且两个版本都匹配才会一次替换。成功返回沙盘视图，两个版本各加一。遇到 `409 TACTICAL_VERSION`、`409 TACTICAL_EVENT_VERSION` 或未收到响应时，重读两个视图并核对桌况，仍需替换时再次请主持确认。
- 通用桌开团时，`POST /tables/{id}/start` 会按当前名单复查事件引用。若玩家退桌后，事件仍引用其棋子，开团会被拒绝（`409 TACTICAL_EVENT_REFERENCE`），桌仍在招募中。刷新玩家卡和两个版本号，将角色位重新绑定到在座玩家，再次确认「发布地图与事件」后重试开团。无需重新发布剧本快照。

## 触发、跳过与恢复

双人牢房的 `wake-up` 在 `setup.events[].triggers` 中使用这个触发器：

`{"id":"arrived","type":"enter_scene","scene":"cell","ids":["hero","ally"]}`

`enter_scene` 可选填 `ids`，即 1–128 个互不重复的字符串。便携工程中**只能填玩家角色位 ID**，不能填 NPC 编号。本次动作须使名单中至少一枚棋子进入目标场景；动作结束时，名单内的棋子必须**全部**在场、未隐藏且由在座玩家控制。无需同时入场，最后一人到达即可触发。省略 `ids` 时，任一符合条件的棋子进入即可触发。该名单不限制演出受众。

以下两个请求仅限游戏进行中的主持。每次提交最新的**事件修订号**；自动步骤也会更新它。

| 操作 | 双人牢房示例 |
| --- | --- |
| 启动手动事件 | `POST /tables/{id}/tactical-events/enter-cell/trigger`，请求体 `{"revision":1,"triggerId":"send-to-cell"}` |
| 控制随后自动触发的事件 | `POST /tables/{id}/tactical-events/wake-up/control`，请求体 `{"revision":8,"action":"pause"}` |

- `pause` 暂停在当前步骤，保存剩余等待时间。`resume` 继续。`advance` 只推进运行中的当前对白。若动作受阻，先核对棋子和目标位置，再点「继续」重试，不要重新触发事件。是否锁定移动以沙盘的 `movementLocked` 为准，不要根据对白或暂停状态推断。
- **「跳过演出 → 确认跳过」**向当前事件发送 `skip`，越过余下对白与等待，但条件、变量和必要状态动作仍结算。看守仍会到达目标并转身。跳过不是回滚或回放。另有 `POST /tables/{id}/tactical-events/preview`，只在副本上模拟。
- `host` 仅主持可见，`table` 包含触发时的参团玩家。`scene`、`faction`、`witnesses` 均要求在指定场景控制非隐藏棋子。`faction` 还须符合阵营，`witnesses` 还须在**触发当时**有服务端判定的目标格视野。后来进入者不会补入。读取时重新检查成员身份、同场及适用的阵营条件，倒地后不重算原有目击资格。
- 玩家只看到获准的运行摘要及可选的 `currentStep: {id,text}`。`steps` 恒为空数组，不下发历史、未来对白、动作载荷、私有变量或秘密笔记。只渲染当前句，不能从主持计划推演。真实地图变化仍依沙盘视野显示，不以是否收到对白为准。
- 重连、房间更新、身份变化或 `409 TACTICAL_EVENT_VERSION` 后，重新获取个人沙盘和事件视图。清除已失权的主持数据和已消失的对白，不要重新触发以恢复画面。对 `weather.effect: "fade"`，只按 `effectDurationMs` 播放一次新出现且可见的 `effectId`。首次加载和恢复时已有的编号视作已播。启用减少动态效果时直接显示结果和文字，不播放动态暗角。客户端动画计时器不得自行推进服务端步骤。

另见 [API 兼容约定](api-compatibility.zh-CN.md)。请求结构以服务端 `GET /api/v1/openapi.json` 为准。
