# 通用团 · 可直接跑团的模块与 SDK 示例

[外部骰娘接入指南](DICE-BRIDGE-README.zh-CN.md) · 独立版与 OneBot v11 可按桌二选一。

[English](README.md) | **简体中文**

通用团（`dice-chat`，入口为 `index.ts`）既是可以直接开团的通用跑团模块，也是 AgencyOS SDK 的参考实现。编写新模块前，可以先用它试团。它的桌运行在平台的通用桌流程上，既保留了通用 `sheets.v1` 角色卡声明，也在 `/dice-chat` 下提供了总览工作台、已持有角色卡书架、自定义卡面样板、桌内默认骰面（D1–D1000）与斜杠骰令等 14 项公开接口。它可以作为第三方模块的起点，也是独立客户端验证时安装的模块。

[沙盘](../../../docs/tactical-map.zh-CN.md)按桌启用。主持在招募期配置回合、视野和倒地规则，发布地图后部署角色。样板作者可把数字、点数和资源条绑定到沙盘。玩家在角色卡上点「绑定棋子」即可制作棋子并送审光源。主持还可在沙盘设置里打开「场景独立聊天」，聊天、`/` 指令和角色卡快捷骰都会进入所选的频道：全桌、某个场景或某个阵营。

通用团声明了 `tables.tactical.exhaust`。在统一回合和顺序回合中，主持或事件可以用 `manage` 的 `exhaust: true` 耗尽棋子本轮的剩余移动额度。下一整轮开始前，玩家不能移动这枚棋子、改变其朝向或让它通过入口。该操作不修改角色卡，也不改变倒地姿态（`override`）。自由行动没有移动额度，发布含此动作的事件前需先切换到统一回合或顺序回合。

它演示了：

- 清单：id `dice-chat`、版本 `0.8.0`、编写时的 SDK 版本（`sdk: "0.3.16"`）、路由前缀 `/dice-chat`、能力 `dice-chat` 与 `dice-chat.custom-troupe-v1` / `dice-chat.dice-bridge-v1` / `dice-chat.scenario-studio-v1`、`tables.peerHosting: true`（平台 GM 与普通玩家平级，均可直接发起新桌并成为桌级 GM）；
- 自定义通用团接口与运行时 OpenAPI 契约（`dice-chat.custom-troupe-v1`）。在运行该模块的服务端，`GET /api/v1/openapi.json` 会公开全部 14 项操作、7 项写操作的 JSON 请求体结构和响应模型。仓库中的[内置 OpenAPI 快照](../../../contracts/openapi-v1.json)记录平台和内置模块的契约。
  - 总览工作台与已持有角色卡书架：`GET /api/v1/dice-chat/overview`（参团数、持卡数、带团数、自建样板数、掷骰战绩与活跃桌）、`GET /api/v1/dice-chat/my-sheets`（已持有角色卡书架视图，按权限提取立绘封面、所属团标题与属性摘要）。两者读的都是 `GET /tables` 列出的桌（经 `ctx.tables.involving` 和 `ctx.tables.find`），模块为已不存在的桌留下的东西在两处都不出现。掷骰战绩里，`totalRolls` 和 `lastRollAt` 是平台统计的本人掷骰；`checks`、`critSuccess` 和 `critFail` 来自模块为每次判定保存的结果（`dice-chatCheckOutcomes`，从 0.5.0 起保存，此前的检定不计入）；
  - 可复用样板库：`GET/POST /api/v1/dice-chat/templates`、`PATCH/DELETE /api/v1/dice-chat/templates/{id}`（GM 与玩家平级开放，各自管理本人创建的样板；默认附带只读系统内置「角色卡示例」`builtin-example-sheet`；每张样板最多允许 1 个立绘组件；支持为样板设置背景图 `backgroundImage` 与填充模式 `backgroundMode`（`cover` 裁切 / `stretch` 拉伸 / `tile` 平铺），上传上限 5 MB 并由后端通过魔数与图片结构校验拦截伪装可执行文件、脚本与尾部拼接多态文件；支持统一控件底色 `widgetBgColor` 与不透明度 `widgetOpacity`）；
  - 桌内卡面样板：`GET/PUT /api/v1/dice-chat/tables/{tableId}/template`（每次保存成功都会递增 `version`，版本机制上线前保存的样板读取为 `0`，按查看者权限过滤 `see: "hosts"` 组件；同样支持背景图与统一控件外观）；
  - 桌内默认骰面：`GET/PUT /api/v1/dice-chat/tables/{tableId}/settings`（`defaultDie` 范围 1–1000，带单调递增 `version`）；
  - 桌内自定义角色卡与快捷骰：`GET /api/v1/dice-chat/tables/{tableId}/custom-sheets`、`PUT /api/v1/dice-chat/tables/{tableId}/custom-sheets/{ownerId}`、`POST /api/v1/dice-chat/tables/{tableId}/custom-sheets/{ownerId}/roll`；
  - 桌内斜杠骰令：`POST /api/v1/dice-chat/tables/{tableId}/command`（支持 `/r`、`/ra`、`/rb`、`/rp`、`/sc`、`/st`、`/set`、`/help`；`/st` 通过 `_pendingDice` 与 `settleCommitted` / `recover` 原子落库骰子，系统消息通过 `retryCommitted` 补发）。
- `tables.generic`：桌由平台管理，模块只挂钩子。`join` 在桌已坐满时拒绝玩家（`DICE_CHAT_FULL`）；平台只在桌与钩子看到的一样时写入报名，所以两人同时报名也不会超员。`started` 和 `ended` 用 `ctx.chat.system` 发系统消息；
- `dice.freeRolls`：玩家在自己参加、已经开始的桌上自由掷骰（`POST /api/v1/dice/rolls`），与模块自身发起的规则检定共用平台掷骰记录与可见性；
- `tables.openHosting`：部署开启多 GM 模式时，所有登录用户都能发起新桌；
- `realtime.spectators`：既不主持也不参加的平台 GM 可以旁观桌的推送频道；
- `sheets`（SDK 0.2.3+）：一种卡 `character`，玩家可以带它上桌（`seat: "optional"`），主持人也可以把自己的这种卡作为 NPC 放到自己主持的桌上（`hostSeat: true`，SDK 0.3.0）。模块用 SDK 的默认实现保存它的卡（集合 `dice-chatSheets`），没有换成自己的实现。字段演示了每种类型和权限：单行的 `concept`；只有卡主和主持人能读的 `notes`；只有主持人能读写的 `hostNote`；两个有上下限的整数；由模块的 `compute` 钩子从它们算出的 `total`；卡主和主持人都能改的 `luck` 资源；物品列表 `items`。未启用 `dice-chat.custom-troupe-v1` 的客户端仍可按平台通用 `sheets.v1` 流程渲染与操作；
- 卡上的动作：`roll` 询问要加哪个数值，用 `call.roll` 掷 `1d20` 加上它，再用 `call.say` 报出结果；`use` 对 `items` 的一行执行，经 `ctx.sheets.update` 减掉一件，用完时以自己的 `DICE_CHAT_NONE_LEFT` 拒绝。桌的结束会等已经开始的动作完成。

## 通用团样板的外观

只读的 `builtin-example-sheet` 是通用团样板编辑器的起点。样板库与桌内样板的 `backgroundImage` 都可用 HTTP(S) 图片链接或上传的 PNG、JPEG、WebP、GIF（按解码后图片字节计算，最大 5 MB）；HTTPS 站点的外链图片也应使用 HTTPS。`backgroundMode` 默认 `cover`。`widgetBgColor` 使用 `#RRGGBB`，`null` 表示默认底色；`widgetOpacity` 取 `0`–`100`，默认 `100`。

这些字段属于 `dice-chat` 的样板接口，不是平台主题或通用 `SheetDeclaration` 的字段。

## 安装

**网页安装**：将本目录的 `module.json` 和 `index.ts` 放在 ZIP 根目录。平台 GM 在「系统设置 → 安装模块」上传 ZIP，核对作者和文件指纹、阅读警告并确认。API 自动重载后查看运行状态。若已经通过环境配置加载通用团，无需重复上传。

**手动安装**：在 API 服务的环境配置里设置 `AGENCY_MODULES` 后重启。开发环境通常用 `.env`，打包部署见[模块放置位置](../../../docs/module-sdk.zh-CN.md#14-服务器上的模块放置位置)：

```
AGENCY_MODULES=./examples/modules/dice-chat/index.ts
DICE_CHAT_SEATS=8
```

路径相对平台根目录。之后 `GET /api/v1/modules` 会把 `dice-chat` 列为 `running`，同时 `GET /api/v1/openapi.json` 会包含 `/dice-chat` 下的全部 14 项接口定义；若加载被拒，则会列为 `refused` 并附原因（例如服务端的 SDK 不能运行 `sdk` 中的版本时为 `MODULE_SDK_UNSUPPORTED`）。`DICE_CHAT_SEATS`（默认 8）是模块自己的设置。

**模块在服务端进程内运行，权限与平台相同。**平台不对它做任何隔离：只安装你信任的模块。

## 编写自己的模块

如果通用团已经接近你的需求，可以从它的 MIT 代码出发。若要让改版与原版**同时安装**，要用不同的模块 ID，并同步调整路由、能力名和集合命名。官方 Web 的专属通用团界面只识别声明 `dice-chat.custom-troupe-v1` 的 `dice-chat`；改用新 ID 后会使用平台支持的通用界面，不会自动获得专属样板编辑器和总览。

生命周期、权限与版本兼容见[模块 SDK 指南](../../../docs/module-sdk.zh-CN.md)。核心约定：

- 只用包名 `@agencyos/module-sdk` 导入 SDK，不导入平台的其他文件。在本仓库里这个名字转到服务端的 SDK；SDK 单独发布成包以后，导入方式不变。
- 让文件能被 Node.js 直接去掉类型运行（类型用 `import type`，不用枚举等需要编译的语法），或者发布 JavaScript。
- 能力以模块 id 命名（`{id}` 或 `{id}.…`），集合命名为 `{id}Something`（`ctx.storage`）。
- 掷骰意味着什么由你的规则决定。规则检定在服务端用 `ctx.dice.registerModule()` 返回的句柄发起（使用通用桌流程的模块不传适配器），它们按你给的可见性出现在桌内聊天和掷骰记录里。平台从不解读结果：要统计成功或大成功，就在结算检定时把结果存进自己的集合，本模块就是这样做的。
- 平台的数据只通过上下文里的服务读取，不读平台集合。使用通用桌流程时，用 `ctx.tables.involving` 列出某人的桌，用 `ctx.tables.find` 按 id 查桌：它们只返回仍然存在的桌，所以你按桌 id 保存的数据不会在桌消失后还出现在你的视图里。
- 与其写页面，不如声明角色卡：每个客户端都能画。规则推导出的数值放进 `computed` 字段，在 `compute` 里从存储值算出；规则检定写成动作，用 `call.roll` 掷骰（平台把它记在桌上）、用 `call.say` 说明结果。骰式由模块根据卡上的数值拼出；平台只认 `XdN`、`khK`／`klK` 和常数。

代码与其他示例一样采用 [MIT 许可证](../../LICENSE)。
