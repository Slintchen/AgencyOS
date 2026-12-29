# 外部骰娘（聊天桥与角色卡单向同步）

[English](DICE-BRIDGE-README.md) | **简体中文**

通用团开桌时，在「掷骰方式」选择「内置掷骰」「我的骰娘」或「平台骰娘」。CoC7 守密人可在「本桌骰娘」绑定、切换或解绑骰娘。外部骰娘须先导入连接包。选择「独立版」可新建个人或平台全局骰娘。已有支持 OneBot v11 正向 WebSocket 的骰娘，可选择「OneBot v11」。两种方式共用一个平台 API，连接器在骰娘设备上通过 HTTPS 主动轮询。请将下面命令中的示例地址替换为你的站点地址。

### 用本人的卡检定（独立版，契约 1.58.0）

**只选用可信的骰娘。** 第三方可能留存指令、发给骰娘的私信和检定值。自动同步不发送笔记、秘密、私有字段或玩家间私聊。OneBot v11 不自动同步。

- 仅同步活跃桌上本人在席的卡。CoC7 取审核通过的调查员可检定属性、当前 HP、MP、SAN、幸运和技能；通用团取已保存卡的公开数值、点数和资源当前值。字段名仅限 1–24 个汉字或英文字母，排除 `clear`、`show` 等 `.st` 子命令；值为 0 至 999999999 的整数。
- 直接发 `.ra 侦察` 或 `.ra 侦查` 即可。首次指令前同步全部合规字段，之后只同步平台上有变化的值。手动 `.st 侦查60` 只改骰娘，不回写平台；修改平台上其他字段的数值不会覆盖它。换卡或增删合规字段名后使用独立虚拟身份，重新绑定骰娘后全量同步。
- 打开「本桌骰娘」点「重新同步我的卡」，下条指令前将用本人平台卡当前的合规字段覆盖骰娘中对应的值，不会清空骰娘里的其他条目。

### 频道和私聊（契约 1.26.0）

- CoC7 骰娘指令上限为 2000 个 UTF-16 代码单元，不计私聊前缀。普通聊天仍可发 6000 个。
- 连接器启用后，全桌、场景和阵营各自使用独立的虚拟群。`/r d6` 发给骰娘，`/内置 r d6` 仍用通用团内置骰。`/rh d100` 的指令和备注在所选频道可见；骰娘通过私聊接口返回的结果只发给触发者。群回复按原频道投递，不随发送者移动，不会扩大到全桌。主持人能跨频道阅读，但不能查看别人的骰娘私聊。
- 消息的第一个字符必须是半角 `/`、`.` 或 `\`。例如 `.ra 50 代码不出bug` 会完整保留备注；`我试试 .ra 50`、带前导空格或全角标点的消息不触发骰娘。`/bot .r d6` 或 `/骰娘私聊 .r d6` 直接私聊骰娘，不转发玩家间私聊。私信和私回在「全部」里标注为「仅自己」。
- API `POST /tables/{id}/messages` 接受 `scene`、`faction` 或 `botPrivate:true`，三选一或均不传；私聊不带频道。通用团 `/command` 支持 `builtin:true`。检测 `tables.dice-bridge-channels-v1`，轮询须带 `X-Dice-Bridge-Channels: 1`。旧连接器会收到 `409 DICE_BRIDGE_UPGRADE`，请先更新连接器和独立版宿主。旧环境的虚拟编号不会自动迁移。
- `virtualGroup` 是五位桌号和四位子频道号组成的字符串。全桌为 `0000`，场景和阵营分别随机分配 `0001`–`9999`，例如 `001270000`、`001270001`。`virtualUser` 是以 0 开头的 16 位十进制字符串，同一玩家使用同一张卡时跨频道共用、跨桌不同。虚拟号保存在数据库中，和真实 QQ 无关。OneBot 和原生宿主按数字传递时前导零不保留。私信 `direct:true`、`virtualGroup:null`，不产生群消息。独立版运行时接收 `direct:true` 和 `gid:"0"`。

## 已有骰娘接入 OneBot v11

从模块大厅左侧「我的骰娘」或「系统设置 → 平台级骰娘」下载 `dice-bridge-connector.mjs`，放入一个新目录。使用 Node.js 22 或更高版本，在连接器所在目录运行以下命令。

```powershell
npm install --no-save ws@8.21.3
node dice-bridge-connector.mjs init-onebot https://play.example.com "我的群骰娘"
node dice-bridge-connector.mjs connector-config.json
```

1. 在已有骰娘中添加一个**正向 WebSocket** 连接，地址为 `ws://127.0.0.1:3211/`。将 `connector-config.json` 中的 `onebot.accessToken` 填入骰娘的 Access Token 设置。连接器只监听本机，同时支持分开的 `/api`、`/event`，每个角色只接一个客户端。此连接只提供 AgencyOS 虚拟群消息，不读取 QQ 群历史，也不把平台消息广播到真实 QQ 群。
2. 在「我的骰娘」导入 `connection.json`，或由平台 GM 在「系统设置 → 平台级骰娘」导入。不要上传 `connector-config.json`。发起新桌时选择已登记的骰娘。
3. 发送 `/r d6` 和 `/rh d100`，确认骰娘收到 `.r d6` 和 `.rh d100`。每桌有独立的虚拟群号，同一个人在不同桌的虚拟用户 ID 不同。现有 QQ 群角色数据不会自动同步。

当前实现为 [OneBot v11 正向 WS](https://github.com/botuniverse/onebot-11/blob/master/communication/ws.md) 文本子集，适用于能作为 WS 客户端连接骰娘适配器的程序。支持群消息事件、`get_login_info`、`get_status`、`get_version_info`、`send_msg`、`send_group_msg` 和 `send_private_msg`，保留调用方 `echo`。仅接受纯文本、当前虚拟群或发起者。每个请求串行等待 `onebot.replyWindowMs`（默认 1800 ms，允许 100–30000 ms），窗口外不接受主动推送。慢速或异步脚本应调整等待时间。中断时优先避免重复执行，未收完的回复可能丢失。此模式不需要下载独立版 DLL。

## 独立版运行环境

已验证 Windows x64（Node.js 24.19.0）与 Ubuntu Linux x64（Node.js 22、GCC 13）下的官方 Dice! v2.6.5 核心。连接器要求 Node.js 22 或更新版本。附带原生宿主支持 Windows x64 与 Linux x64；macOS 等其他平台可按文末协议自建兼容运行时。

## 独立版安装

安装 Node.js 22 或更高版本，并自行取得对应平台的 [Dice! 2.6.5 核心](https://github.com/Dice-Developer-Team/Dice/releases/tag/v2.6.5)。

- **Windows x64**：安装 Visual Studio C++ x64 构建工具，取得 Dice! 源码（须包含 `Dice/json.hpp`）及 `w4123.Dice.windows.amd64.dll`。在仓库根目录执行：

```powershell
./examples/modules/dice-chat/runtime/build.ps1 -DiceSource .runtime/dice-source -OutputDirectory .runtime/dice-standalone
```

- **Linux x64**：安装 `g++` 与 `nlohmann-json3-dev`（或通过 `--dice-source` 指定包含 `Dice/json.hpp` 的源码目录），并取得 `w4123.Dice.linux.amd64.dll`。在仓库根目录执行：

```sh
./examples/modules/dice-chat/runtime/build.sh --output .runtime/dice-standalone
```

将 `w4123.Dice.windows.amd64.dll`（与 `dice-host.exe` 同级）或 `w4123.Dice.linux.amd64.dll`（与 `dice-host` 同级）放进输出目录。Linux 宿主通过 glibc `iconv` 自动在 UTF-8 与 Dice! 内部 GB18030 之间转换。进入该目录执行一次初始化，再分别启动运行时与连接器（Linux 服务器可配置为两个 systemd 服务）：

```sh
node runtime/setup.mjs https://play.example.com "我的 Dice!"
node runtime/server.mjs runtime-config.json
node dice-bridge-connector.mjs connector-config.json
```

在「我的骰娘」或「平台级骰娘」导入 `connection.json`，由主持在「本桌骰娘」选择。移动运行目录后还需更新 `runtime-config.json` 中的绝对路径。启动自检和队列确认需要 `.send`；请保留 Dice! 2.6.5 默认的 `.st` 成功回复，连接器要核对录入数量才会继续检定。Git 仓库不收录编译后的宿主、第三方核心或运行 ZIP。

**旧独立版升级：**先停连接器，再停运行时。备份整个运行目录，包括配置、数据和请求日志。在新目录重新编译宿主，将宿主、`runtime/server.mjs` 和连接器一并更新。在 `dataRoot` 下的 `Dice1/conf/console.yaml` 中，把旧默认值 `master: 1` 改成 `master: 2`。不要改名 `Dice1`，也不要重新初始化。骰娘继续使用 1 号，本机宿主用 2 号保存和确认队列，避免触发骰娘的自回音保护；两者均为保留编号。程序不会覆盖已有配置。先启动运行时，自检通过后再启动连接器。OneBot 不需要这项迁移。

聊天中发送 `/r d6`、`/rh d100`、`/st 力量80` 或 `.ra 力量`。连接器把开头的半角斜杠和反斜杠转换为 Dice! 的 `.`。Dice! 的角色数据保存在独立运行目录中。

## 权限与数据

- 每个账号最多登记 5 个有效个人骰娘，撤销后释放名额。桌内有查看权的旁观者可以查看绑定状态。
- 个人骰娘只能由上传者选用于其主持的桌，同桌玩家共用所选骰娘。平台 GM 发布的全局骰娘可由其他团长选用。
- 每桌只有一个已选骰娘。绑定从当前时间开始，旧历史保留在平台。
- 全局骰娘通过同一个连接器处理明确绑定的多张桌，虚拟玩家 ID 按桌隔离。
- 桥接凭据仅允许接收已绑定桌的骰娘指令、发给骰娘的私信及必要的同步批次，并提交当前请求的回复。
- 私聊回复的接收人由服务端固定为触发消息的作者。历史读取和 Socket.IO 推送都执行相同的可见性规则。
- 切换骰娘、撤销连接、结束桌、个人骰娘上传者失去主持权限，都会使旧请求失去提交权限。全局发布者失去平台 GM 角色后，该全局骰娘停止服务。
- 连接包含平台桥接密钥，应按凭据保管。Dice! 本机密码仅存于骰娘设备的配置文件。平台保存桥接密钥的 SHA-256 摘要。
- 运行时注册本地消息回调，允许当前虚拟桌和当前触发玩家的输出。其他目标的输出被丢弃。宿主保留专用内部身份执行发送队列屏障与保存。

## 失败恢复与撤销

发起者失去查看权限时丢弃不可达私聊。队列任务缺失时释放该条记录，后续指令继续处理。切换或结束一张桌后，连接器丢弃该桌已过期的回执，继续服务其他桌。连接被撤销时整个连接器停止。连接器通过 Ctrl+C 停止。运行时通过 Ctrl+C 等待当前命令完成后保存并退出。重新启动时使用相同的配置和数据目录。每个目录运行一个连接器或运行时实例，PID 锁防止重复启动。

连接器在本地保存尚未提交的结果，平台先保存不可变回复，再用固定操作 ID 投递。Dice! 运行时按请求 ID 保存执行日志，同一请求重试读取原结果。执行过程中崩溃且结果尚未落盘时，运行时保留未完成记录并停止自动重掷。操作者检查独立 Dice! 状态后，在平台切换到内置掷骰，再重新选用骰娘，建立新的消息处理边界。

管理页的撤销按钮会使该骰娘的全部绑定失效。轮换凭据时，在新目录生成连接包，导入后开新桌时选用新连接。已有桌可由主持通过公开的绑定接口切换，再撤销旧连接。

运行目录中的 `agencyos-requests` 保存恢复所需的公开请求与骰娘回复，其中可能包含私骰结果。仅向骰娘操作者开放该目录。连接包、密码、数据目录和日志应排除在源码提交与分发包之外。

## 平台 API 与第三方模块

查询 `GET /api/v1/protocol` 的 `tables.dice-bridge-v1`、`tables.dice-bridge-sheets-v1` 和模块能力（`dice-chat.dice-bridge-v1` 或 `coc7.dice-bridge-v1`）。自 SDK `0.3.4` 起，使用平台聊天的模块可在 `capabilities` 中声明 `<模块 ID>.dice-bridge-v1`。当 `await ctx.diceBridge?.active(tableId)` 为真时，模块应将聊天输入交给平台频道消息接口，并跳过模块自己的指令解析。SDK `0.3.16` 新增[自管聊天与角色卡适配接口](../../../docs/module-sdk.zh-CN.md#外部骰娘)。

新增 `tables.dice-bot-setup-v1`。支持聊天且声明 `<模块 ID>.dice-bridge-v1` 的通用桌模块可在 `POST /tables` 传入 `diceBotId`，省略即使用内置掷骰。只可选用自己的个人骰娘或平台级骰娘。`PATCH /dice-bridge/bots/{botId}` 接收 `{name,description}`。个人连接由所有者编辑和撤销，平台级连接由平台 GM 管理。原有桌绑定接口保留。

以下接口相对于 `/api/v1/dice-bridge`。普通操作使用平台登录身份。仅最后两项使用连接器专属 `X-Dice-Bridge-Token` 请求头，每项每个来源地址每分钟上限 180 次，同时受平台总量限制。

| 操作 | 接口 | 说明 |
| --- | --- | --- |
| 下载连接器 | `GET /connector` | 独立 JavaScript 文件 |
| 查看或导入 | `GET /bots`、`POST /bots` | `package` 是连接包，`scope` 为 `personal` 或 `global`，后者仅 GM 可发布 |
| 编辑 | `PATCH /bots/{botId}` | 名称 1–80 字，说明最多 200 字，不改变范围或连接凭据 |
| 撤销 | `DELETE /bots/{botId}` | 个人骰娘由所有者操作，平台骰娘由平台 GM 操作 |
| 当前桌选择 | `GET /tables/{tableId}/bot`、`PUT /tables/{tableId}/bot` | 主持提交 `botId`，设为 `null` 关闭 |
| 本人同步状态 | `GET /tables/{tableId}/sheet` | 仅返回 `data.state` 和 `data.count`，不返回字段值 |
| 重新同步我的卡 | `POST /tables/{tableId}/sheet` | `{}` → `{"data":{"pending":true}}`，不可用时返回 `409 DICE_BRIDGE_SHEET_UNAVAILABLE` |
| 取消息 | `GET /bridges/{bridgeId}/inbox` | 待处理的指令或骰娘私信或 `null` |
| 交回执 | `POST /bridges/{bridgeId}/result` | 提交 `requestId` 和 `outputs`，同一 ID 只重试相同内容。`409 DICE_BRIDGE_STALE` 丢弃单个过期结果，旧版 `403` 或 `404` 再查询收件箱，确认连接仍有效才丢弃失效回执 |

独立版连接器轮询时另带 `X-Dice-Bridge-Sheets: 1`。需要同步但缺少该头时返回 `409 DICE_BRIDGE_UPGRADE`，请更新连接器。先按顺序逐批执行 `inbox.message.sheetCommands?: string[]` 中的 `.st`，不把批次回复发往聊天。有批次时回执必传 `result.sheetOk: boolean`，无批次时省略。同步成功后再执行原指令；失败则跳过原指令，提交 `sheetOk: false` 和 `outputs: []`。平台私信提示发起人，在其下条指令前重试同步。

## 自建兼容运行时

连接器调用本机 HTTP Digest 认证的 `POST /api/commander`。传入的请求具有稳定 UUID，运行时应按该 ID 持久化去重。消息中的 ID 是十进制字符串，平台提供频道指令或发给骰娘的私信。

```json
{
  "mode": "agencyos",
  "requestId": "2b4cd3d2-d694-4aa0-850a-5d43a032175c",
  "message": {
    "uid": "1234567890123",
    "gid": "2345678901234",
    "nick": "测试玩家",
    "fromMsg": ".rh d100"
  }
}
```

回复必须显式标注可见性。

```json
{
  "code": 0,
  "protocol": "agencyos.dice/v1",
  "requestId": "2b4cd3d2-d694-4aa0-850a-5d43a032175c",
  "outputs": [
    { "visibility": "private", "text": "测试玩家暗骰 D100=37" },
    { "visibility": "table", "text": "测试玩家进行了一次暗骰" }
  ]
}
```

无回复使用空 `outputs`。每次请求最多 32 条平台消息，每条上限 2000 个 UTF-16 代码单元，连接器对长回复分段。超限或缺少可见性的返回会导致请求失败。临时 I/O 错误使用 HTTP 503 重试。不可恢复的执行错误返回 `code: -1`，连接器停止并提示检查运行时日志。

当前原生宿主使用 DiceDriver ABI 加载核心，已验证官方 v2.6.5 Windows x64 与 Linux x64 核心。兼容修改版可以使用相同 ABI，或直接实现上述 HTTP 协议。原生 ABI 的延迟异步脚本回复可能超出当前同步请求窗口，此类扩展需使用显式请求关联协议。

## 验证

```powershell
npm exec --workspace @triangle/server -- tsx --test test/dice-chat-bridge.test.ts
$env:DICE_RUNTIME_CONFIG = '.runtime/dice-standalone/runtime-config.json'
npm exec --workspace @triangle/server -- tsx --test test/dice-chat-bridge.test.ts
```

第一条运行平台权限、公私投递和连接器测试。设置变量后再运行会额外连接本机真实 Dice!，验证 `/r`、`/rh`、`/st`、`/ra` 以及平台角色卡完整性。测试使用随机独立数据库并在结束时清理。

Dice! 官方源码及发布页 https://github.com/Dice-Developer-Team/Dice
