# 第三方客户端开发教程

[English](client-development.md) | **简体中文** · [开发指南](development.zh-CN.md) · [可运行示例](../examples/client/README.zh-CN.md)

Web、桌面与命令行客户端接入官方客户端共用的 `/api/v1` 和事件协议，不需要 MongoDB 凭据、规则书原稿或 SDK 包。[内置 OpenAPI 快照](../contracts/openapi-v1.json)覆盖平台和内置模块；选装模块路由请查目标服务器的 `GET /api/v1/openapi.json`。要编写服务端规则或视觉主题，则分别使用[模块 SDK](module-sdk.zh-CN.md)或[主题 SDK](themes.zh-CN.md)。

## 1. 连接与响应

API基址应可配置，例如本机 `http://127.0.0.1:3001/api/v1`，正式部署使用HTTPS。先请求 `GET /health`，再查看 `GET /openapi.json`。后者包含完整字段、错误、文件类型及事件扩展；补充说明参考 [TA接口](../apps/server/API.md)、[CoC接口](../apps/server/COC7_API.md) 和所属服务端模块。

普通成功响应为 `{data: value}`；错误为 `{error:{code,message,details?}}`，校验详情包含字段路径。201也是成功，204没有响应体。导出和媒体接口返回文件文本／字节，不能一律按JSON信封解包。

| 状态 | 客户端处理 |
| --- | --- |
| 400 | 展示字段错误并修正请求 |
| 401 | 结束本地会话并重新登录；没有刷新令牌接口 |
| 403／404 | 尊重权限；部分资源用404隐藏存在性 |
| 409 | 重新读取版本／状态并核对，不覆盖、不盲目更换操作编号 |
| 413／429 | 减小文件／退避等待，不连续重发 |
| 网络故障／5xx | 操作可能已执行，应保留原始待确认请求 |

## 2. 登录

```javascript
import { AgencyClient } from '../examples/client/client.mjs'; // 按实际项目调整路径
const client = new AgencyClient({ baseUrl: 'http://127.0.0.1:3001/api/v1' });
const session = await client.login({ email, password });
const me = await client.request('/auth/me');
// 依据 me.role 展示平台 GM 权限，依据 me.canLaunch 展示开桌入口，不能让用户自行选择更高身份。
```

`POST /auth/register` 接收 `{email,displayName,password}`，只创建玩家。`POST /auth/login` 接收 `{email,password}`，在data内返回 `{token,user,expiresAt}`。后续用 `Authorization: Bearer <token>`。令牌是不透明会话，不是供客户端解码的JWT。保存在内存或平台安全存储中，不放URL、日志和导出记录。`POST /auth/logout` 撤销会话，客户端也应清理状态；配套示例仅在内存保留令牌。

浏览器需匹配 `WEB_ORIGIN` 或使用同源代理；原生客户端同样必须鉴权。不要直连数据库，也不要在发行包内嵌GM密码。

## 3. 区分规则模块

| 项目 | 三角机构 | CoC7 |
| --- | --- | --- |
| 角色 | `/ta/characters/me`，每人一张 | `/coc7/characters`，允许多张 |
| 招募 | `/ta/missions` | `/coc7/scenarios` |
| 房间ID | 服务端返回的任务／房间ID | 剧本ID |
| 更新 | TA Socket.IO，加REST恢复 | 按桌推送通知（`table:join`、`coc7:changed`），收到后读REST；不连Socket时REST轮询 |
| 规则 | ARC、QA、6d4、报告 | 百分骰、调查员技能和KP裁定 |

不要跨模块转换资源。缓存键应包含服务端、账号和模块；退出或换账号时清除私有缓存。

**[战棋地图](tactical-map.zh-CN.md)**（1.21.0）。先确认 `tables.tactical-v1`、模块运行中且 `tables.features.tacticalMap` 为真。读写均使用 `/tables/{id}/tactical`。收到 `table:tactical`、重连或身份变化时重新读取，切桌和换号时丢弃旧视图。写入冲突 `409 TACTICAL_VERSION` 后刷新并让用户决定是否重试。棋子可能以配方使用内置素材包（1.26.0，`tables.pack-pawns-v1`），见[棋子外观](tactical-map.zh-CN.md#棋子外观)。

**场景频道**（1.25.0，`tables.scene-chat-v1`）。模块的 `tables.features.sceneChat` 为真时，用 `GET /tables/{id}/channels` 读取可用频道，并在 `table:tactical`、重连和身份变化后重新读取（地图上每走一步都会通知，请合并请求）。发送前始终显示目标频道，仅在 `factionChat` 为真时提供 `factions` 中的阵营。玩家的场景或阵营变化时，丢弃本地聊天和掷骰缓存并重新读取；原来发往场景或阵营的内容不要自动改发全桌。

**平台设置**（1.20.0）。`admin.settings-v1` 仅对 `role: "gm"` 显示管理入口。开桌资格以 `GET /auth/me` 的 `canLaunch` 为准，不能用桌 GM 身份推断系统权限。对 `auth.temporary-password-v1`，登录收到 `409 TEMPORARY_PASSWORD` 时，要求输入不同的个人密码，以 `password` 传临时密码，`newPassword` 传新密码，重新登录；不可保存临时密码。`TEMPORARY_EXPIRED` 需平台 GM 重新重置。参见[管理接口](../apps/server/API.md#平台系统设置)。

**SDK 安装**（`admin.sdk-packages-v1`）：上传返回 `202`、`requiresTrust: true` 仅表示检查完成。客户端须展示同权限执行警告、文件指纹、入口和重载影响，不能自动确认。确认成功后用 `GET /admin/settings` 的 `sdkModules` 核实状态，再刷新 `/protocol`、`/modules` 与 `/auth/me`。详见[模块包说明](module-sdk.zh-CN.md#14-服务器上的模块放置位置)。

**桌内组件**（契约 1.19.0，`tables.features-v1`）。只看运行中模块的 `tables.features`：`chat` 控制平台聊天与桌内掷骰记录，`board`、`rulebooks` 分别控制线索板和规则书。老服务端回退到 `tables` 的同名字段。自管桌直接用模块提供的桌 ID 调用 `/tables/{id}/…` 和 `table:join`，不先查通用桌详情。三角机构用任务 ID，CoC7 用剧本 ID。`autoCombat` 表示模块使用 NPC 自律驱动，具体操作走模块接口；老版 CoC7 可按 `coc7.combat-v1` 判断。

三角机构和 CoC7 启用线索板，不启用自定义规则书。`coc7.npc-combat-lines-v1` 的客户端可以用 `GET /modules` 的 `npcLinePresets` 填入 NPC 档案；只显示已触发的台词，详见 [CoC7 自动战斗](coc7-play.zh-CN.md)。

**不认识的模块**（契约 1.10.0，能力 `modules.v1`）。登录后 `GET /modules` 列出服务端的规则模块：`state`（`running`、`failed`、`refused`，后两者附 `reason`）、`capabilities`、`tables`（`generic`、`kind`、`chat`、`spectators`、`openHosting`）、`dice.freeRolls` 和 `entry`（`api`、`web`）。三角机构和 CoC7 用各自的页面；其他运行中、`tables.generic` 为 true 的模块用通用桌页面，不需要知道它的规则（能力 `tables.generic-v1`、`tables.chat-v1`）：

- 用 `GET /tables?module={id}`（可加 `status`）列桌，`GET /tables/{id}` 读一张；`/auth/me` 的 `canLaunch` 包含该模块时显示“发起新桌”（`POST /tables`，可设 `password`）；
- `status` 为 `recruiting` 时用 `POST /tables/{id}/join` 报名（`private` 的桌提交 `{password}`），`/leave` 退出；模块可以用自己的错误码拒绝报名，显示其 message 即可；
- 只在 `access.host` 为 true 时显示主持动作（`/start`、`/end`）；旁观者（`access.viewer` 但既不是 `host` 也不是 `member`）只读；
- 聊天是 `GET /tables/{id}/messages`（文字、模块的系统消息和掷骰合在一个列表里，旧的在前，用 `before` 翻页）和 `POST /tables/{id}/messages`；掷骰记录是 `GET /tables/{id}/rolls`；`dice.freeRolls` 为 true 时，桌 `active` 后用 `POST /dice/rolls` 带桌 id 自由掷骰。按 `terms`（骰面、是否计入）和 `total` 显示掷骰；平台从不解释掷骰的含义，客户端也不要解释；
- 加入桌的推送频道（`table:join`），按 id 合并 `table:message` 视图（按 `createdAt`、再按 `id` 排序）；收到 `tables:changed` 后重新读取那张桌或列表。不连 Socket 时轮询。

**角色卡**（契约 1.11.0，能力 `sheets.v1`）。模块可以声明角色卡；`GET /modules` 以 `sheets`（`SheetTemplate`）给出声明。所有模块的卡都用同一个按声明绘制的渲染器来画，不要按模块 id 写死：

- `format` 不是 1 时拒绝绘制（提示更新客户端）。`type`、`see` 或 `edit` 不认识的字段显示为未知、只读。`label` 和 `hint` 取用户语言的文字，没有时取 `sheets.language`；
- 按顺序排列一种卡的 `groups`，组内按顺序排列 `fields`。`Sheet.values` 里没有的字段是读者不能看的：不显示。只有 `Sheet.editable` 里的字段（以及 `access.owner` 时的名称）可编辑；`computed` 字段永远只读；
- 每种类型一个控件：`text`（除非 `multiline` 否则单行，`maxLength`）、`number` 和 `integer`（`min`、`max`；`integer` 为整数）、`choice`（`options`）、`boolean`、`resource`（`{current, max}`：`min` ≤ current ≤ 它的 max ≤ 字段的 `max`）、`list`（各行有 `item` 的各列，最多 `maxItems` 行；保留每行的 `id`，新行不带 id）。服务端会再检查每个值；`400 VALIDATION_ERROR` 的 `details` 指出 `values.{字段}`；
- 用 `POST /sheets {module, kind, name, values?}` 建卡（表单从各字段的 `default` 开始；只发 `edit` 为 `owner` 或 `both` 的字段，其余从默认值开始），`GET /sheets?module={id}` 列出本人的卡，`PATCH /sheets/{id}` 保存：只发改了的字段和读到的 `version`（列表整体发送）。`409 SHEET_VERSION` 时重新读取；`403` 表示读者的权限变了：重新读取；
- 报名某个模块的桌，而它有一种卡带 `seat` 时：列出用户这种卡供选择（`sheetId`）；`required` 时必须带。`Table.players[].sheetId` 标出每位玩家的卡，`GET /tables/{id}/sheets` 按读者的权限读出全部；
- 动作：卡种的 `actions` 中，`Sheet.tables[]` 为当前这张桌列出的那些显示为按钮（放在其 `group` 旁；带 `list` 的每行一个，发送 `item`：该行的 `id`）。`params` 用同样的控件询问，从默认值开始。`POST /sheets/{id}/actions/{action} {tableId, item?, params?}` 返回 `{rolls, messages}`，它们也会进入桌内聊天。不要自动重试动作（会重新掷骰）；模块自己的错误码显示其 message。平台从不解释动作的掷骰意味着什么，客户端也不要解释；
- 收到 `sheet:changed {sheetId, module, version}` 且版本比显示的新时，重新读取这张卡。卡主的每个连接都会收到，其他人在桌的频道里收到。角色卡暂不进入离线快照；
- **NPC**（契约 1.15.0，能力 `sheets.npc-seats-v1`）。`hostSeat: true` 的卡种可以由主持人放到自己主持的桌上。对尚未结束的桌的主持人（`access.host`），列出本人这种卡（`GET /sheets?module={id}` 中 `access.owner` 为真、且不在 `Table.npcs` 里的），用 `POST /tables/{id}/sheets {sheetId}` 放上桌；对每位主持人提供“拿下”：`DELETE /tables/{id}/sheets/{sheetId}`。两者都返回 `Table`，都可以重复调用（已在桌上再放一次、不在桌上再拿一次，都原样返回这张桌）。`Table.npcs` 按放上的顺序列出，`owner` 是放它的人。`GET /tables/{id}/sheets` 先列玩家的卡，再列 NPC；`Sheet.tables[].seat` 为 `player` 或 `npc`。NPC 用同一个渲染器、同样的规则绘制：字段按 `see`（玩家看到 `table` 字段，主持人看到全部），编辑按 `editable`，动作按 `tables[].actions`。错误：`400 TABLE_NPC_INVALID`（不是本人的卡，或卡种不允许）、`403 TABLE_HOST_REQUIRED`、`409 TABLE_STATUS`（已结束）、`409 TABLE_SHEET_SEATED`（这张卡已由玩家带到这张桌上；带着已作为 NPC 坐在桌上的卡报名，例如以前主持时放的，也是这个错误）、`409 TABLE_NPC_LIMIT`（每桌 50 张）、`409 TABLE_BUSY`（对它的修改或动作约 10 秒内没有完成）。没有这项能力、或没有卡种带 `hostSeat` 时不显示放置控件；旧服务端可能不给 `npcs` 和 `seat`；
- **结束时留下的卡**（契约 1.15.0，能力 `sheets.snapshots-v1`）。桌结束时，规则模块把桌上每张卡（玩家的和 NPC）按结束时的样子留一份。已经结束的桌的 `GET /tables/{id}/sheets` 把这些副本给结束时的主持人（主持它的平台 GM、有授权的临时主持人、多 GM 模式下发起它的玩家），带 `snapshot: {tableId, takenAt}`，`editable` 和 `tables` 为空，字段按主持人能看的 `see` 过滤。只读显示，并标明是结束时留下的；之后对卡的修改不会出现在副本里，所以不要把 `sheet:changed` 合并进去。其他能读这张桌的人得到 `[]`；服务端开始留卡之前就已结束的桌对所有人都是 `[]`。`503 SHEET_UNAVAILABLE` 表示副本还没能留下（结束时和这次读取时数据库都出错）：如实提示并提供重试，不要显示成“桌上没有卡”。正常的卡 `snapshot` 为 `null`。
- **规则书**（契约 1.17.0，能力 `tables.rulebooks-v1`），可选。`tables.rulebooks` 为 true 的模块的桌有规则书：`GET /tables/{id}/rulebooks` 列出（能读这张桌的人都能读），每本有 `kind`（`pdf` 或 `markdown`）、`sha256` 和 `contentUrl`。按书的 id 和 `sha256` 在设备上缓存内容：列表里哈希没变就读本地副本，变了才用新的 `contentUrl` 下载，列表里没有的副本删掉；不要每次打开都下载。`409 RULEBOOK_STALE` 表示列表过期：重新读取。收到 `table:rulebooks` 或重新加入频道后重新读取列表。PDF 用你自己的阅读器显示；Markdown 当作纯文本格式渲染，不要执行其中的 HTML，链接和图片只放行 http(s)。只在 `access.host` 为 true 且桌未结束时显示上传（`POST …/rulebooks/pdf`，multipart）、写 Markdown（`POST …/rulebooks/markdown`）、改名和编辑（`PATCH`，带读到的 `version`）、换文件（`PUT …/file`），删除在桌结束后也可以。限制：每桌 10 本，每桌合计 100 MB（`409 RULEBOOK_STORAGE_FULL`；上传前可把列表的 `size` 加起来检查），PDF 50 MB，Markdown 200 KB。除非 `tables.rulebooksKept` 为 true，桌结束时服务端会删除这张桌的规则书：列表变空，本地副本也随之删掉。
- **线索板**（契约 1.18.0，能力 `tables.board-v1`），可选。`tables.board` 为 true 的模块的桌有一块共享白板。用 `GET /tables/{id}/board` 读取整块板并记下 `seq`；收到 `table:board` 时，`seq` 比你的大一就应用，更旧的忽略，跳号时读取 `GET /tables/{id}/board?since={seq}`（每次（重新）加入频道后也这样读）。`reset: true` 的变化替换整块板。视图打开时以 (0, 0) 为中心，对象保持在 -1000..1000 之内。`stroke` 的点（从 `x, y` 起的 `[dx, dy, 压力]`）在 `pressure` 为 true 时按压力画，否则模拟压力；不认识的种类不画，`link` 只在两张卡都在时画。对象的 `erase` 路径经过的地方要遮住（宽 `w`、圆头的线，相对它的 `x, y`）；橡皮用 `erase` 发送它在每个对象上经过的那段路径，撤销用 `patch` 或 `restore` 放回原样。每画完一笔或一个形状就用 `POST …/board/ops` 发送（客户端生成 UUID；普通 `put` 可能替换现有对象，[只新增上板](#coc7-handbook)超时应重读），先显示出来，再以服务器的版本为准；`rejected` 里是没被应用的操作。`access.host` 或 `access.member` 为 true、桌未结束且没有 `locked` 时提供绘制（主持人在锁定时也能画）；每人可以改删自己的对象（`createdBy`），主持人可以改删全部；锁定和清空只给主持人。旁观者只能看。
- **主题**（契约 1.16.0，能力 `themes.v1`），可选。`GET /themes` 列出部署者安装的平台主题和 `default`（用户选择之前显示的主题）。要绘制主题的客户端在设备上按页面（首页、模块大厅）保存用户的选择，每个页面依次显示用户的选择、`default`、`standard`，跳过不包含这个页面的主题。绘制你认识的布局和区块，其他的当作不存在；大厅四周你自己的外框（导航、标题栏）按 `hall.shell` 配色，没有时以大厅的 `surface` 为背景、沿用它的其他颜色；你的其他工作区界面放在大厅的纸张（`surface`、`ink`）上，四周是它的墙面（`background`）；文件从给出的网址加载。`stylesheet` 只供官方 Web 客户端使用，其他客户端忽略。不要把主题用到模块卡片上，卡片保持其模块的样式。见[平台主题](themes.zh-CN.md)。

<a id="scenario-studio"></a>

### 剧本工作室（1.32.0；1.36.0 新增发布版摘要；1.51.0 新增模块适配器）

<a id="studio-rules"></a>

本机规则标记可只填 `name`，也可填 `module`（`name` 可选）。按代码或无代码时的名称加上 `edition` 区分，名称与代码分属两种标识。不要猜测或强制匹配原稿代码。仅在作者选定后，将 `adaptation.module` 设为实际发布目标，不上传本机标记，仍按目标版次和字段校验。已发布的版本仍绑定其实际模块。

**规则适配（1.55.0）。** 除有效发布目标外，还要求平台有 `tables.scenario-rules-v1`，运行中的目标模块有 `<模块 ID>.scenario-rules-v1` 及精确匹配的 `studio.rules` 声明。作者须选择仍有标记的一版或明确不附适配。未填版次是独立选项，不是通配。无匹配声明时保留本机内容，只提供纯文本发布；不能用登录、主规则或上个目标的选择代替授权。

上传检查和新建草稿使用相同的可选顶层 `adaptation`，例如 `{module:"coc7",edition:"7e",version:1,blocks:[{chapterId,blockId,difficulty:"困难",fields:[{key:"allowPush",value:false}]}],people:[]}`。章节编号须与分支同步重映射。`chapterId` 与 `blockId` 的组合、人物 `resourceId` 必须存在且在各自列表内唯一。只发送选中版次，不发送工程标记或块内的 `adaptations`。通过校验不授予执行权限。

草稿摘要可带 `hasAdaptation: true`。整稿替换时须重新提交适配，或在作者确认清除后**仅在 PUT 中**明确传 `adaptation: null`。遇 `409 STUDIO_ADAPTATION` 请核对草稿、声明和引用，不自动删掉数据重试。私有草稿和发布版可含 `adaptation`，不得据此生成玩家内容。

以下路径均相对 `/api/v1`。先查 `/protocol` 的 `tables.scenario-studio-v1` 和 `/modules` 中运行模块自己的 `<模块 ID>.scenario-studio-v1`。若平台提供 `tables.scenario-adapters-v1`，还必须有匹配的 `studio.launch`：`generic` 对应 `tables.generic: true`，`module` 对应 `false`。缺失或矛盾时不显示发布目标；只有不提供该平台能力的旧服才回退到原通用桌判断。不要根据工程里的规则标记或其他模块的能力推断支持。

**可选的服务端检查。** 仅在有 `tables.scenario-adapters-v1` 且作者明确同意发送整稿时，`POST /scenario-studio/check`，请求体同下方新建草稿（最多 8 MiB，不带草稿编号、修订号及本地工程元信息）。成功为 `200 {"data":{"module":"dice-chat","valid":true}}`，不保存、不预留版本或开桌权限。`409 STUDIO_MODULE` 表示目标不可用，`409 STUDIO_RULE` 表示模块拒绝本稿。不要把检查当作覆盖确认。可直接发布，无需先上传一份检查副本。

1. `POST /scenario-studio` 提交 `{module,title,chapters}`，可带仅主持可见的 `outline`、`appendix`。至少一章，章节数不限，创建与更新的请求体上限为 8 MiB。每章含稳定的 UUID `id`、`title` 和有序 `blocks`，每块有章内唯一的 `id`、`kind` 和 `text`。分支选择另有指向本剧本章节 UUID 的 `target`。也可提交旧格式 `text` 和 `hostNotes` 代替 `blocks`，不能在输入中混用两种格式。读取结构化章节时会额外提供派生的 `text` 与 `hostNotes`，回写结构化章节时只传 `blocks`。`GET /scenario-studio` 列出自己的最近 200 份草稿摘要。Web 本机工程和书架不自动写入此接口，桌内资源映射另行处理。
2. `GET /scenario-studio/{id}` 返回 `draft` 与 `releases` 列表，每条发布记录为 `{id,revision}`。确认后用 `PUT` 同一路径提交**整稿**及当前 `revision`（初始为 1），不含 `module`。保留章节编号和[资源关联](scenario-resources.zh-CN.md)。遇到 `409 STUDIO_REVISION` 先重读，核对修改后再次确认。
3. `POST /scenario-studio/{id}/releases` 提交保存后返回的 `{revision}`，冻结为私有版本。同一修订重复发布返回原发布版。发布不会开桌或更新旧桌。
4. **通用桌**用 `POST /tables` 的 `scenarioReleaseId` 提交**发布号**。重试须保持整个请求不变；同一 `operationId` 改用另一版会返回 `409 TABLE_OPERATION_CONFLICT`。每次另开新桌使用新的 UUID。**自管桌**改用模块自己的开桌接口，不调用 `POST /tables`。两种方式都仅能使用本人的同模块版本，仍需开桌资格并满足资源依赖。
5. 以通用桌的 `hasScenario` 或自管模块提供的绑定状态为准，`GET /tables/{id}/scenario` 返回 `{version,chapter}`。仅当前主持另得 `release`，不含地图联动，CoC7 封存后连 KP 也不再获得 `release`。接任主持不能查阅原作者的私有发布历史。开团后玩家只见本章公开正文（描述、对白、分支选项文字）和明确公开的资源说明。未开团直接结团也不对玩家开放。未绑定的桌返回 404。
6. 每桌从所选版本的首章、`version: 0` 开始。仅进行中的桌允许主持 `PATCH` 同一路径，提交 `{version,chapterId}`。切章不修改角色卡或沙盘回合。结团后只读。使用 REST 轮询，遇到 409、重连或权限改变时重读。退出、切桌、移交或收到拒绝时清除旧主持视图。

**CoC7 自管桌（1.52.0）。** `studio.launch` 为 `module` 时走 `POST /coc7/scenarios`，选版必须同时提交 `scenarioReleaseId` 和 `operationId`，自由开团仍可都省略。按本次身份读取 `hasScenario`，不要用 GM 角色或招募备注可见性推断读章资格。见[选版发起调查](coc7-play.zh-CN.md#studio)。

**选择发布版。** 支持 `tables.scenario-releases-v1` 时调用 `GET /scenario-studio/releases?module=dice-chat&limit=20`。`module` 必填，可用 `draftId`（UUID）限定同一稿。`limit` 为 1–50，默认 20。已支持工作室的旧服保留手填发布号。

- `data.items` 只列本人发布版，字段为 `id`、`draftId`、`module`、`revision`、`title`、`firstChapterTitle` 和可选的 ISO 时间 `publishedAt`。剧本名和首章名均取发布时的值，不返回正文、笔记或资源库。按发布时间倒序，无时间的旧记录排在最后；并列时再按 `revision`、`id` 依次倒序。
- 同一账号、模块及草稿筛选条件下，将 `data.nextBefore` 原样作为 `before` 续查，缺省即末页。未知或不在该范围内的游标返回 `404 STUDIO_NOT_FOUND`。切换账号或筛选条件时清除旧列表和选版，不要静默改开无剧本的桌。见[两版开三桌示例](scenario-resources.zh-CN.md#replay)。

<a id="coc7-handbook"></a>

### CoC7 主持手册（1.53.0）

在上述 CoC7 选版条件之外，还须有本桌 `hasScenario: true` 和运行模块的 `coc7.studio-handbook-v1`。缺少新能力时只保留旧读章流程。见[实桌操作与可见范围](coc7-play.zh-CN.md#handbook)。

**先读进度。** KP 用 `GET /tables/{id}/scenario` 的 `release` 在本地预览章节和分支。仅确认切章时向同一路径 `PATCH {version,chapterId}`，不带操作号。两个客户端从同一版本切章，只有一个能成功；`409 STUDIO_PROGRESS` 或响应不明时重读，不自动重发。朗读与资源操作只认实桌当前章，不认预览页。

**另读已发资料。** 以下四条路径以 `/api/v1/coc7/scenarios/{id}/studio` 为前缀，`{id}` 即调查 UUID。`GET /resources` 返回 `data.clues`（无可见项时为 `[]`），每项含 `id`、`name`、`detail`、`audience` 和 ISO 时间 `createdAt`。仅现任 KP 另见全部发放的 `resourceId`、私密项的 `recipientIds` 和 `data.npcs: [{resourceId,npcId}]`。玩家须真正开场、仍在席且用户与角色卡都匹配发放时的记录，全桌项也一样。原始发放数据不要混入房间、旁观、导出或离线视图；封存后仅使用服务端[按身份筛选的复盘](#studio-suggestions)。按 `Cache-Control: private, no-store` 处理，推送只提示重读，切桌、换人或失权即清除。

**提交动作。** 仅现任 KP 可在调查进行中发起。先展示最终内容、受众及公开后果，确认后发送严格请求体 `{version,operationId,confirm:true}` 加下表字段。`version` 取上述进度的非负整数，不是调查版本；动作不推进这两个版本。`resourceId` 用当前章引用的原编号（1–256 字符，无首尾空白，不要求 UUID）。不接受其他字段。响应均为 `200 {data:…}`，结果编号均为 UUID。

| 操作 | 额外字段 | 成功的 `data` |
| --- | --- | --- |
| `POST /narrate` | 无。服务端原样取 `chapter.text`，不收正文、章节或频道。 | `{messageId}`：一条可旁观和导出的全桌旁白。 |
| `POST /clues` | 本章线索 `resourceId`；`audience:"table"` 不传 `recipientIds`，或 `audience:"private"` 并传 1–30 个不同的在席用户 UUID `recipientIds`，不是卡号。 | `{clueId}`：一次发放一个独立快照，不投聊天、私聊或板。 |
| `POST /npcs` | 本章人物 `resourceId`；`mode:"link"` 加本桌 `npcId`，或 `mode:"create"` 加 `name` 和可选 `description`（去首尾空白后分别 1–80、0–6000 字符）。 | `{npcId}`：同一人物跨章复用原 NPC，重复创建不会重置。后续用 `GET /coc7/scenarios/{id}/npcs` 和 `PATCH /coc7/scenarios/{id}/npcs/{npcId}`。 |

**重试与报错。** 三个 `POST` 共用本桌的 `operationId` 空间，每个新意图生成一个 UUID。丢响应或 `409 COC_BUSY` 时可能已提交；同一 KP 按原路径、原号、原版本和原参数重试，并发重试也只产生一次效果。已完成的操作即使切章或封存后仍可由继续主持的原请求人取回原编号。换动作、换请求人或改参数复用已占用的号返回 `409 COC_OPERATION_CONFLICT`；已移交的前任 KP 无权重放。

- `400 VALIDATION_ERROR`：格式不符、额外字段、私密名单为空、重复或超限；`400 COC_STUDIO_RECIPIENTS`：含不合格席位，整批不发。`401` 重新登录，`403 STUDIO_ACCESS` 清除越权视图。
- `404 STUDIO_NOT_FOUND`：无桌、无绑定、找不到固定版或当前章没有此类资源；`404 COC_NPC`：NPC 不存在或不属本桌。`409 COC_STUDIO_NPC_BOUND` 表示人物已关联另一 NPC，重读后核对，不覆盖。
- `409 COC_ROOM_CLOSED`、`STUDIO_PROGRESS`、`STUDIO_CHAPTER`、`STUDIO_MODULE`：检查开场状态、主持权限、章节与模块支持，再决定是否重新确认。`409 COC_STUDIO_NARRATION`：正文全空白或超过 6000 字符。`413 COC_STUDIO_SIZE`：本桌回执、绑定、发放快照与本次待投递内容的 BSON 合计将超过 2 MiB，拒绝新增，不截断或清除旧记录。`429` 按 `Retry-After` 退避。

**上板不是发放的一部分。** 还须有 `tables.features.board`、`tables.board-v1` 和 `tables.board-put-once-v1`。仅对当前章仍引用的 `audience:"table"` 快照，向现任 KP 展示完整名称、正文和旁观可见提示，另行确认。重读 `GET /tables/{id}/board` 并复核主持身份、进行状态和章节版本；同号已存在或已删除就停止。私密项永不构造板请求。共享板仍按普通板权限处理，不识别剧本受众。

向 `POST /tables/{id}/board/ops` 提交 `{ops:[{op:"put",onlyIfAbsent:true,object:card}]}`。普通 `card` 用发放的 `clue.id` 作 `id`，`name` 作单行 `title`（最多 80 字符），`detail` 作 `body`（最多 1000 字符），不附来源、受众或操作号。空卡、含不支持的控制字符或超长的内容不上板，不截断。`onlyIfAbsent` 仅适用于 `put`，与 `object` 同级，省略时仍可按旧权限替换。

即使返回 200 也要检查 `data.rejected` 各项的 `index`、`id`、`code`、`message`。同号存活返回 `BOARD_OBJECT_EXISTS`，已删除或曾只新增成功后清空返回 `BOARD_OBJECT_NOT_FOUND`。清空只为成功的只新增操作保留防重编号，不留卡片内容，也不阻止普通 `put` 新建。其余合规操作仍可成功；全拒时 `seq` 不变。上板超时只重读，不自动重发、不改用 `restore`，也不重新发放。

<a id="chapter-maps"></a>

### CoC7 章节地图（1.54.0）

主持手册中须同时检查模块的 `coc7.chapter-maps-v1` 和服务端的 `tables.chapter-maps-v1`。仅现任 KP 可在已开场、进行中且非战斗时换图。切章不会自动换图。

1. `GET /tables/{id}/chapter-maps` 返回的 `data` 含三个数值：`progress`（手册 `version`）、`version`（沙盘）、`revision`（事件）。`active` 是现图名称，`running` 是正在进行的演出数，`cards` 按 `{id,name}` 列出可选玩家卡。
2. `choices` 每项为 `{resourceId,name,mode,paused,slots}`。`resourceId:null` 指本桌原手工图，其他编号只来自实桌当前章带模板的地图。展示暂停演出数 `paused`，区分现图 `active`、新图 `new` 与恢复 `restore`。按 `slots` 列出的 `{id,name}` 逐一绑定玩家卡；首次用图绑定角色位，恢复时只修复缺失绑定。
3. 预览并确认后，用刚读到的三个版本向 `POST /tables/{id}/chapter-maps` 提交 `{progress,version,revision,resourceId,bindings:[{slotId,cardId}],confirm:true}`，无待绑定位置时传 `bindings:[]`。成功返回与 `GET` 同形的视图。遇 `409` 或结果不明，先重读核对现图，再决定是否重新确认。[演出与场景消息](coc7-play.zh-CN.md#调查沙盘与频道)按图隔开。

收到 `table:tactical` 或重连后，重新请求 `GET /tables/{id}/channels`。将可选响应头 `X-Channel-Scope` 与本桌上次的值比较。标记出现、变化或消失时，即使频道同名，也要清除场景和阵营消息缓存、旧标签及未读数，再重新读取历史。

<a id="studio-suggestions"></a>

### CoC7 规则建议与复盘（1.56.0）

**发布。** 仅向声明了 `coc7.studio-suggestions-v1` 的 `coc7` 发布时，[所选适配](#studio-rules)可带 `mapEffects`（1–256 项，每图最多 32 项）。每项含图内唯一的 `id`、`resourceId`、`eventId`、`stepId`、可选 `slotId` 和 `kind`。`sanity` 另带文本 `source`、`success`、`failure`；`item` 带 `name`、`quantity`；`status` 带 `condition`、`major`。必须引用已关联章节的随稿模板，不传实桌卡号。不得从原稿或当前场景推断目击者。

**读取。** 已绑定的调查用 `GET /coc7/scenarios/{id}/studio/suggestions` 读取 `data: {suggestions, invitations}`。KP 按目标逐卡看到建议，或收到没有目标的提醒。玩家只见本人的理智邀请，不见 KP 清单。未绑定返回 404，仅旁观返回 403。封存后有权读取者得到两个空数组。

**裁定。** 调查中由 KP 向同一路径 `POST {suggestionId,operationId,confirm:true,action}`。`suggestionId` 原样取建议行的 `id`，每次新决定用新 UUID。`ignore` 和 `invite` 不加其他字段。写卡须加当前**角色卡** `version` 及下列字段：

| `action` | 附加字段 |
| --- | --- |
| `item` | `reason`、`name`、整数 `quantity`（1–99999）。满包（`409 COC_BACKPACK_OCCUPIED`）时仍待处理。 |
| `status` | `reason`、`condition`（`normal`、`unconscious`、`dying`、`dead`）、布尔值 `major`。 |
| `sanity` | 先邀请，再用 `rollMessageId` 和 `rollChannel`（`table` 或 `whisper`）关联合格且未结算的检定。提交 `actualLoss`（0–999），可选 `reason`、`sourceKey`。 |

以返回的 `state`（`ignored`、`invited`、`applied`）为准，邀请不扣 SAN。丢响应时在调查中按原号原参数重试，不重掷或另行改卡。遇 `409 COC_STALE` 先重读，同号改判返回 `409 COC_OPERATION_CONFLICT`。与手册动作不同，封存后即便是 KP 原样重试也返回 `409 COC_ROOM_CLOSED`。见[实桌操作](coc7-play.zh-CN.md#studio-suggestions)。

**复盘。** 无论是否绑定，已结算的调查仅结团时的 KP 和在席玩家可见。支持 `coc7.studio-recap-v1` 时，已开场的绑定桌封存后，`GET /coc7/scenarios/{id}/room` 可带 `studioRecap: {clues, outcomes}`。线索含 `name`、`detail`、`audience`、`createdAt`；已生效的裁定只含 `kind`、`characterName`、`createdAt`。玩家须匹配原账号与原卡。缺少复盘时不展示面板。TXT `/export` 和 ZIP `/archive` 按同一范围附复盘，不附手册原件或未裁建议。

## 4. 完成业务流程

```mermaid
sequenceDiagram
  participant KP as GM／守密人
  participant API as API服务端
  participant P as 玩家客户端
  KP->>API: 创建任务／剧本
  P->>API: 使用合规角色报名
  KP->>API: CoC审核当前版本角色卡
  KP->>API: 开始任务
  P->>API: 读取房间、消息和允许操作
  P->>API: 提交行动，由服务端计算
  KP->>API: 结束任务
  Note over API,P: TA：个人报告、审核、统一结算
  Note over API,P: CoC：历史只读，按权限导出私聊
```

TA：获取 `/ta/catalog`、`/ta/characters/me`，带当前版本保存允许字段，再经 `/ta/missions` 列表／领取任务并进入返回的房间。掷骰调用 `/ta/rooms/:id/rolls`。异常能力用途须选本人 `abilityId` 并填写非空用途 `label`，素质由服务端绑定；QA 改骰调用 `/ta/rooms/:id/rolls/:rollId/adjust`，不能直接覆盖原骰。主持人调用 `/ta/missions/:id/complete` 后，每名玩家 PUT `/ta/missions/:id/reports/me`；主持人逐份审核，再调用 `/ta/missions/:id/finalize`（临时总经理提交返回 `202`，需平台 GM 经 `/ta/missions/:id/settlement/approve` 核准或 `/ta/missions/:id/settlement/reject` 退回）。实现表单前应阅读完整 Schema。

CoC：获取 `/coc7/catalog`，创建 `/coc7/generation-batches`，五组选一，再POST `/coc7/characters`，请求 `{batchId,choice,method,profile,stats?}`。profile至少填写 `name,age,occupationId`，服务端补职业固定项。随机卡忽略客户端属性，手动卡按购点声明，幸运独立由服务端生成。Excel导入先预览，再明确声明来源并确认，不得标记为已认证随机卡。

向 `POST /coc7/scenarios/{id}/join` 提交 `{characterId,password?}` 默认用原卡。仅在有 `coc7.copy-enrollment-v1` 且玩家明确选择[复制报名](coc7-play.zh-CN.md#copy-enrollment)时，加传 `copy:true`、原卡 `cardVersion` 和新 UUID `operationId`。重试须同号同参。以实际席位的 `participants[].characterId` 和可选标记 `participants[].copied: true` 为准，不要沿用原卡号。

KP 以 `{characterId,cardVersion,decision,note?}` 调用 `/reviews/:userId`，全员当前卡通过后才能 `/start`。尊重返回的 `editAccess`：从报名到退出／结束锁定在席卡的局外编辑；仍参加其他未结束剧本时继续锁定。调查中的背包、KP 状态与成长走专用接口。

CoC 自定义武器仍通过角色 `profile.backpack.weapons` 保存：六槽中首槽固定 `unarmed`，其余槽可设 `typeId:'custom'`，或在原目录 ID 上附加 `custom:{skill,damage,range,attacks,ammo,malfunction,impale}` 覆盖模板属性。`custom` 的七项全部必填；前六项为非空文本，`damage` 最多100字符，其余最多80字符，`impale` 为布尔值。全新自定义类型必须携带此对象；模板不携带它时沿用原属性。Web 可在角色卡的背包装备中选择“自定义武器”，或对现有模板启用“自定义属性”。

例如 `damage:'2d3+db',skill:'手枪'` 可表示经 KP 同意的剧本平衡武器。服务端按实际技能计算成功率，并在返回的计算武器中标记 `customized`；客户端不能自行填写成功率。`damageFormula` 支持大小写不敏感的 DB／半DB 代入，伤害原文仅供展示，不自动执行伤害或扣血。更新仍携带当前卡 `version` 与完整 `profile`；尊重报名锁定，GM 改卡会使招募期旧审核失效。完整字段与示例见 [CoC接口：自定义武器](../apps/server/COC7_API.md#自定义武器与剧本平衡)。

## 5. 版本与幂等

```javascript
const card = await client.request(`/coc7/characters/${cardId}`);
const pending = {
  version: card.version,
  operationId: crypto.randomUUID(),
  action: 'use', slot: 0, quantity: 1, consumable: true,
  reason: '包扎伤口',
};
// 在确认结果前保存这份完整请求。
await client.request(`/coc7/scenarios/${scenarioId}/characters/${cardId}/backpack`, {
  method: 'POST', body: pending,
});
```

示例假设第0格确有消耗品，实际必须展示物品并询问玩家。超时时，在支持幂等的接口上重试**相同请求体和UUID**。同编号换内容会409；新UUID代表新确认的行动，不代表网络重试。明确版本冲突后先重新读取和核对，再创建新操作。不要对所有POST套用自动重试：公共CoC文字／掷骰接口并不支持私聊的操作编号协议。

## 6. CoC公共消息与私聊

- 公共 `/coc7/scenarios/:id/messages` GET返回 `{items,hasMore}`，before为消息UUID。服务端有 `tables.push-v1` 能力时加入剧本的桌频道，收到 `coc7:changed` 再读取（见下文）；否则或Socket断开期间约4～5秒轮询，后台减少无效请求；切换房间取消旧请求，按消息ID去重，以createdAt再id排序，向前加载保持滚动位置。
- 发送公共文字 `{content,presentation?}`；玩家固定气泡，KP默认narration，可选bubble。使用服务端返回的authorRole／presentation，不把“全局GM身份”误当成其他剧本的读取权限。
- 私聊先GET `/whispers/peers`，再GET／POST `/whispers/:peerId/messages`；发送 `{content,operationId}`。私骰调用 `/whispers/:peerId/rolls`，传普通CoC掷骰参数加operationId。私聊状态与公共流彻底分开，切换对象立即清空旧会话显示。
- 只有双方能读私聊，KP调查期间不能旁观玩家互聊。完成后 `/export` 对KP包含全部私聊，对玩家只含本人参与的会话；未结束时完全排除私聊。发送前应说明该政策，不能等导出时才告知。

CoC技能示例：`{kind:'skill',key:'right-34',difficulty:'regular',bonus:0,purpose:'观察碑文'}`。玩家使用本人报名卡，KP可加参与卡characterId。目标值、奖励骰和结果由服务端确定。私聊目前不支持图片；公共图片走房间图片接口。

## 7. TA实时与恢复

Socket.IO不是裸WebSocket。兼容的v4客户端示例：

```javascript
import { io } from 'socket.io-client';
const socket = io(serverOrigin, { path: '/socket.io', auth: { token } });
socket.on('connect', () => {
  socket.emit('room:join', { roomId }, ack => {
    if (!ack.ok) showJoinError(ack.error);
    else reloadHistory();
  });
});
socket.on('message:created', mergeById);
socket.on('message:updated', replaceWithNewRevision);
socket.on('mission:updated', refetchPermittedMission);
socket.on('notification:created', showNotificationOnce); // also GET /notifications/pending after every connect
// 离开：socket.emit('room:leave', { roomId }); socket.disconnect();
```

请在自己的项目安装socket.io-client，示例中的UI回调由接入方实现。重连后重新加入并取历史，广播不是持久投递确认；事件可能重复或早于HTTP响应。REST是恢复依据。

CoC7（能力 `tables.push-v1` 与 `coc7.push-v1`）：`socket.emit('table:join', { tableId: scenarioId }, ack)` 接纳剧本的守密人、调查员和旁观的平台 GM，回执与房间相同为 `{ok, error?}`。之后服务端在剧本相应部分变化时发送 `coc7:changed {tableId, topic}`（`chat`、`room`、`scenario`、`whispers`、`combat`、`music`、`npcs`），只发给有权读取的人；剧本列表状态变化时向所有客户端发送 `coc7:scenarios {tableId}`。通知不含内容，请读取它指明的REST视图。每次加入和重连后都完整读取一次；保留慢速的兜底轮询（Web 为一分钟），忽略不认识的 topic。从不连接Socket的客户端照旧轮询。

## 8. 文件、档案与音乐

上传用 FormData，不手动写 multipart boundary。TA `/ta/media` 使用 purpose／room 参数，CoC 房间图片当前上限 1MB，Excel 导入 4MB；TA 媒体限制不同，应按接口读取。受保护图片带 Bearer 请求后转本地对象 URL，清理时 revoke；不要把令牌拼进 img.src 查询串。

档案和Playwall必须经授权API读取。Markdown关闭原始HTML、控制链接与媒体，不执行规则书指令，不为方便而给客户端打包全书索引。

<a id="table-music"></a>

### 桌内配乐（自 1.59.0 起，按实例启用）

仅当 `/protocol` 声明 `tables.music-v1` 且 `/modules` 中模块运行正常、`tables.features.music === true` 时才调用新桌接口。仓库快照不等于实例已启用。下文省略 `/api/v1`，用 `M` 表示 `/tables/{id}/music`（CoC7 使用调查 ID）。

[CoC7 Web 面板](coc7-play.zh-CN.md#table-music)在同一席位只用一条路径。已公告桌内配乐能力但模块开关缺失或关闭时隐藏入口；请求失败或无权时也不改走旧接口。新旧客户端共用一份歌单，旧端仍整单刷新。切换席位或登录会话前先退订并释放播放器。

分别检查[来源能力](music-library.md)，两者可并用，均无需网易云 Cookie 或逐桌绑定，不得回退到主持人登录。平台只按席位发放地址，离席不会使公开链接失效。

- `tables.music-library-v1`：用 `add` 添加管理员提供的 `library:10001` 这类编号。仅启用曲库时，旧数字编号保留但不可取源，清单无效会使添加及取源返回 `503`。
- `tables.music-netease-v1`（1.60.0）：进行中的现任主持人可用 `POST M/netease` 传 `{kind: 'search' | 'playlist' | 'song', input: string}` 预览。搜索传关键词，歌单和单曲传对应的 ID 或链接。`truncated` 表示仅返回部分结果；`inQueue` 仅对应返回的 `queueVersion`，歌单变化后须重新预览。预览信息不授予播放权。确认后用 `PATCH M` 传 `{action: 'import', ids: string[], version, operationId}` 原子追加 1～30 个不同的网易云单曲 ID 字符串（不是桌内曲目 ID）。使用音乐摘要的 `version`，不是 `queueVersion`。本桌歌单合计最多 30 首。

推送未连接或未成功入桌时，Web 仅用 HTTP 核对摘要，间隔约 5、10、20 秒，之后约 30 秒，均错峰执行。离线停止轮询，回网重新核对。播放许可被拒时不自动重试。

1. 有 `tables.push-v1` 时，复用已有连接，先监听 `table:music`，入桌后读一次 `GET M`，重连时重复。只有投递时仍在席的主持人和玩家收到摘要，旁观者不收。较新摘要可跨版本直接应用；忽略重复、迟到的旧响应和旧 `coc7:changed` 音乐提示。`GET M?since={version}` 复核席位与授权后返回摘要或 `{data:{unchanged:true,version}}`。
2. 进行中的主持人首次展开歌单才读 `GET M/queue`，之后仅在 `queueVersion` 改变时刷新。`PATCH M` 传音乐 `version`、UUID `operationId` 以及 `add/remove/select/play/pause/loop` 对应字段。回执只有 `version`，事件迟到时补读一次摘要。写入结果不明时用原请求和原编号重试，收到 `409` 先刷新，不换版本盲重放。
3. 仅主动加入的听众为当前播放项请求 `GET M/tracks/{trackId}/source`，使用前再核对桌、曲目和 `sourceRevision`。不得持久化或转发返回的 HTTPS 地址；失权、暂停或结团时停播。`429` 按 `Retry-After` 退避。不提供音频代理或共享会员回退。
4. `GET M/binding` 与 `PATCH M/binding` 仅供进行中的主持人。写入传 `version`、`operationId` 和 `action: "bind"` 加 `provider` 或 `action: "unbind"`。逐桌授权仅限曲目元数据。本人失去开桌资格后仍可用 `GET /me/music/accounts` 和 `DELETE /me/music/accounts/{provider}` 查询与撤销。`cleanup-only` 仅可删除旧登录，不可绑定。没有通用登录入口，也不授予播放权。

### CoC7 旧版音乐

没有 `tables.music-v1` 时，只有服务器和运行中的 CoC7 模块均声明 `coc7.music` 才使用旧面板。旧版 GET／PATCH `/coc7/scenarios/:id/music` 保留共享队列，只有 KP 控制播放。进行中仍可查询暂停或非当前的队列项；封存后取源返回 `409 COC_MUSIC_CLOSED`。尊重浏览器手势与本机音量，`sourceRevision` 变化时丢弃旧音源。

旧版 `/coc7/music/account` 要求具备开桌资格。GET 读取状态，PUT 验证本人登录，DELETE 删除。使用遮罩输入并在提交后清空；凭据不写入浏览器存储、URL、日志、导出或其他听众的请求。已启用桌内配乐的实例上，新旧取源路径均需听众独立许可，KP 的个人登录不授予整桌播放权。见[旧版账号配置](music-cookie.zh-CN.md)。

状态中的 `hasStored` 表示仍有加密凭证，即使配置不可用也可能为true。此时仍应提供移除操作；DELETE不依赖可用的音乐服务或密钥，删除后将 `hasStored` 清为false。

导出须鉴权下载，保留服务端隐私范围和截断提示。

## 接入验收

至少测试玩家、KP和局外人，会话过期，旧版本冲突，重连，重复请求，账号／私聊对象切换，上传失败，受限文档，完成后的私聊导出和结束后停乐。不能把私聊响应混入公共缓存。服务端保持权威，重要变更保留用户可读原因。已有覆盖见[验收记录](coc7-verification.md)。

## 官方与第三方客户端平等接入

参见[版本兼容约定](api-compatibility.zh-CN.md)和[接口变更日志](api-changelog.zh-CN.md)。跨语言完整流程：[PowerShell 7 示例](../examples/powershell/README.zh-CN.md)，运行 `npm run verify:independent-client` 自动在隔离库验证；`npm run verify:csharp-client` 验证[原生 C# Core](https://github.com/Slintchen/triangle-agency-client-winui/blob/main/README.zh-CN.md)及真实 Socket.IO，两者均不借用官方前端代码。

本次 CoC7 扩展的状态机、燃运窗口、私聊保护及旧消息同步，见[调查与战斗接口](coc7-play.zh-CN.md)。
