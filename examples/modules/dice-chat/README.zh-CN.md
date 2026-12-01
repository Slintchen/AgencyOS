# 示例规则模块：骰子与聊天

[English](README.md) | **简体中文**

`index.ts` 是一个完整的 AgencyOS 规则模块，没有自己的规则和页面。它的桌运行在平台的通用桌流程上，所以任何客户端都能用通用桌页面列出这些桌、报名、聊天和掷骰，并用通用的卡面渲染器画出它的角色卡。它可以作为第三方模块的起点，也是独立客户端验证时安装的模块。

它演示了：

- 清单：id `dice-chat`、编写时的 SDK 版本（`sdk`）、路由前缀 `/dice-chat`（它没有路由）、能力 `dice-chat`；
- `tables.generic`：桌由平台管理，模块只挂钩子。`join` 在桌已坐满时拒绝玩家（`DICE_CHAT_FULL`）；平台只在桌与钩子看到的一样时写入报名，所以两人同时报名也不会超员。`started` 和 `ended` 用 `ctx.chat.system` 发系统消息；
- `dice.freeRolls`：玩家在自己参加、已经开始的桌上自由掷骰（`POST /api/v1/dice/rolls`）。平台只返回骰面和总和，不判断任何事；这个模块也不判断；
- `tables.openHosting`：部署开启多 GM 模式时，所有登录用户都能发起新桌；
- `realtime.spectators`：既不主持也不参加的平台 GM 可以旁观桌的推送频道；
- `sheets`（SDK 0.2.3）：一种卡 `character`，玩家可以带它上桌（`seat: "optional"`）。字段演示了每种类型和权限：单行的 `concept`；只有卡主和主持人能读的 `notes`；只有主持人能读写的 `hostNote`；两个有上下限的整数；由模块的 `compute` 钩子从它们算出的 `total`；卡主和主持人都能改的 `luck` 资源；物品列表 `items`。平台保存这张卡、按类型检查每个值、只给每个读者看他能看的部分；模块自己不处理任何请求；
- 卡上的动作：`roll` 询问要加哪个数值，用 `call.roll` 掷 `1d20` 加上它，再用 `call.say` 报出结果；`use` 对 `items` 的一行执行，经 `ctx.sheets.update` 减掉一件，用完时以自己的 `DICE_CHAT_NONE_LEFT` 拒绝。桌的结束会等已经开始的动作完成。

## 安装

在服务端的 `.env` 里设置 `AGENCY_MODULES` 后重启：

```
AGENCY_MODULES=./examples/modules/dice-chat/index.ts
DICE_CHAT_SEATS=6
```

路径相对平台根目录。之后 `GET /api/v1/modules` 会把 `dice-chat` 列为 `running`，或列为 `refused` 并附原因（例如服务端的 SDK 不能运行 `sdk` 中的版本时为 `MODULE_SDK_UNSUPPORTED`）。`DICE_CHAT_SEATS`（默认 6）是模块自己的设置。

**模块在服务端进程内运行，权限与平台相同。**平台不对它做任何隔离：只安装你信任的模块。

## 编写自己的模块

- 只用包名 `@agencyos/module-sdk` 导入 SDK，不导入平台的其他文件。在本仓库里这个名字转到服务端的 SDK；SDK 单独发布成包以后，导入方式不变。
- 让文件能被 Node.js 直接去掉类型运行（类型用 `import type`，不用枚举等需要编译的语法），或者发布 JavaScript。
- 能力以模块 id 命名（`{id}` 或 `{id}.…`），集合命名为 `{id}Something`（`ctx.storage`）。
- 掷骰意味着什么由你的规则决定。规则检定在服务端用 `ctx.dice.registerModule()` 返回的句柄发起（使用通用桌流程的模块不传适配器），它们按你给的可见性出现在桌内聊天和掷骰记录里。
- 与其写页面，不如声明角色卡：每个客户端都能画。规则推导出的数值放进 `computed` 字段，在 `compute` 里从存储值算出；规则检定写成动作，用 `call.roll` 掷骰（平台把它记在桌上）、用 `call.say` 说明结果。骰式由模块根据卡上的数值拼出；平台只认 `XdN`、`khK`／`klK` 和常数。

代码与其他示例一样采用 [MIT 许可证](../../LICENSE)。
