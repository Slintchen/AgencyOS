# AgencyOS API v1

用户新增的独立 CoC7 DLC“直面深渊”使用 `/api/v1/coc7`，详见 [COC7_API.md](COC7_API.md)。共享登录凭证，人物与剧本数据独立。

本文描述 AgencyOS 平台共享接口与内置《三角机构》模块。Web、Flutter 官方 Windows 客户端和第三方客户端使用同一 `/api/v1` HTTP API 与 Socket.IO 事件协议。所有状态持久化于 MongoDB，三角机构图片使用 GridFS；不提供内存数据库替代生产存储。

## 运行与环境

要求 Node.js 22+ 与 MongoDB。根目录 `.env` 会由启动器和 GM 创建命令读取。

| 环境变量 | 默认值 |
| --- | --- |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/triangle_agency` |
| `HOST` | `127.0.0.1` |
| `PORT` | `3001` |
| `WEB_ORIGIN` | `http://localhost:5173,http://127.0.0.1:5173`，逗号分隔 |
| `SESSION_TTL_DAYS` | `7` |
| `OPEN_HOSTING` | 默认关闭；`true` 开启多 GM 模式，见“身份与主持授权” |
| `AGENCY_MODULES` | 空。要额外安装的规则模块，逗号分隔的入口文件（相对平台根目录）或包名，见“规则模块与通用桌” |
| `AGENCY_THEMES` | 空。要额外安装的平台主题，逗号分隔的主题文件夹（相对平台根目录），见“平台主题” |
| `AGENCY_DEFAULT_THEME` | `standard`。用户选择之前显示的主题 |

```powershell
npm run dev
npm run typecheck --workspace @triangle/server
npm run test --workspace @triangle/server
```

测试使用随机 `triangle_test_*` 数据库并在结束后清理该测试库；可设置 `TEST_MONGODB_URI` 指向专门测试实例。测试不会清理正式库。

首个 GM 由服务端命令创建，后续可在系统设置中创建。普通注册不能指定权限。通过当前进程的 `GM_PASSWORD` 环境变量提供密码（至少 10 位），再执行：

```powershell
npm run create-gm -- --email gm@example.com --name 总经理
```

命令不会提升已有玩家账号或覆盖其密码，也不会向终端输出密码。

## 公共约定

成功：`{ "data": ... }`。失败：`{ "error": { "code": "...", "message": "...", "details": [] } }`；`details` 仅验证错误可带。

登录／注册返回 `{data:{token,user,expiresAt}}`。`user` 含 `id,email,displayName,role`。后续使用 `Authorization: Bearer <token>`；服务端仅存令牌哈希，注销立即撤销会话并断开对应 Socket。密码使用随机盐 scrypt 哈希。无公共 GM 注册入口。

资源公开 ID 均是字符串，业务 ID 为 UUID；客户端不依赖 Mongo `_id` 或 GridFS 的内部 ObjectId。日期响应是 ISO 字符串，任务排期请求需 ISO 8601 带偏移。

三角机构的接口从契约 1.8.0 起位于 `/api/v1/ta/` 下，本文写作 `/ta/…`。原来不带 `/ta` 的路径（如 `/missions/:id`）是弃用别名，行为相同，至少保留到 2027-06-01；它们的响应带 `Deprecation`、`Sunset` 和指向新路径的 `Link`。客户端在 `GET /protocol` 列出 `ta.prefixed-routes` 时使用新路径。Socket.IO 事件不变。

`GET /health` 校验 Mongo 连通性。`GET /openapi.json` 返回 OpenAPI 3.1 文档。`GET /ta/catalog` 仅返回初始 ARC 玩家目录，不公开知识库的总经理、全书索引或 Playwall 正文。

## 登录页机构箴言（公共 API）

以下接口无需登录，供 Web、桌面客户端共用。10 条语录及署名为用户提供的机构文案，存于 MongoDB `agencyQuotes`，不属于规则书正文。当前不开放写入接口。

| 方法 | 路径 | 返回 |
| --- | --- | --- |
| GET | `/auth/quotes` | `{data:{items:[{id,text,author}],rotation:{intervalMs:8000,transitionMs:700,effect:"scramble"}}}` |
| GET | `/auth/quotes/random?exclude=agency-01` | `{data:{quote:{id,text,author},rotation:{intervalMs:8000,transitionMs:700,effect:"scramble"}}}` |

`exclude` 可选，用上一条语录 ID 排除相邻重复；未知 ID 不影响随机抽取。目录缓存 300 秒，随机接口 `no-store`。`text` 不包含外层「」，`author` 不包含前缀“——”，由客户端排版。

Web 获取一次目录后随机首条，每 8 秒选择不同于当前的一条；用约 700ms 乱码逐字恢复正文与署名，不需要每轮请求服务器。后台页面暂停轮播；系统偏好减少动态效果时保留轮播、跳过乱码；屏幕阅读器不读出动画乱码。请求失败时显示本地备用语录，登录／注册表单不受影响。

## 平台主题（公共 API）

契约 1.16.0，能力 `themes.v1`。主题改变平台首页、模块大厅或两者的外观，模块卡片始终保持其模块声明的样式。平台自带 `standard`（标准：平台首页和档案袋大厅，默认）和 `simple`（简洁：平台首页和卡片网格）；部署者用 `AGENCY_THEMES` 安装更多主题，用 `AGENCY_DEFAULT_THEME` 设置默认主题。主题是数据（`theme.json` 与它用到的文件），服务端启动时按 SDK 的 schema（`apps/server/src/sdk/theme.ts`，导出为 [contracts/theme-v1.schema.json](../../contracts/theme-v1.schema.json)）检查，读不了的主题被拒绝并在日志中写明原因。制作主题见 [docs/themes.zh-CN.md](../../docs/themes.zh-CN.md)。

| 方法 | 路径 | 返回 |
| --- | --- | --- |
| GET | `/themes` | `{data:{format:1,default,themes:[Theme]}}`，内置主题在前；缓存 300 秒 |
| GET | `/themes/:id/files/:name` | 主题文件夹里的文件原样返回，按扩展名给出类型；缓存一天；不存在时 `404 THEME_FILE_NOT_FOUND` |

两个接口都无需登录。`Theme` 与清单相同，但没有 `$schema` 和 `format`，多了 `bundled`，且每个文件名（`stylesheet`、`background`、`image`、`icon`，以及大厅外框 `hall.shell` 的 `background`）都换成了 `/api/v1/themes/{id}/files/{name}?v={version}` 形式的网址。`home.layout` 为 `agency` 或 `sections`，`hall.layout` 为 `grid`、`dossier` 或 `board`，`hall.shell` 是工作区侧边栏和顶栏的配色与字体（没有时取大厅的 `surface` 等颜色）；客户端把不认识的布局或区块当作不存在。`stylesheet` 只供官方 Web 客户端使用。文件响应带 `X-Content-Type-Options: nosniff` 和禁止脚本、禁止外部加载的 `Content-Security-Policy`。

用户的选择保存在各自的浏览器里，按首页和大厅分别保存；每个页面依次显示用户的选择、`default`、`standard`。

## 规则文档与成长解锁

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/ta/documents` | 员工自己的授权目录、三轨解锁门槛，不接受其他员工 ID |
| GET | `/ta/documents/:code` | 按代码读取正文；GM 可预览，员工须本人已获授权 |
| GET | `/ta/gm/characters/:id/documents` | GM 查看指定角色的授权目录和门槛 |

目录返回 `{characterId,version,unlockedCodes,documents:[{code,title}],tracks:[{id,name,milestones:[{position,code,unlocked,title?}]}]}`。员工未解锁的门槛只含代码、格序和锁定状态，不含标题或正文。GM 响应可含未解锁标题，预览不改变授权。

正文返回 `{code,title,sourceCommit,sections:[{sourceId,printedPages,markdown}]}`。同一代码的所有来源片段合并，例如 D4 含 TA.152 和 TA.153，不携带邻项。Markdown 仅作为文本数据；Web 禁用原始 HTML、远程图片和原稿外链跳转，阅读器不会执行原书的叙事指令。接口回复 `private, no-store` 并按 Authorization 区分，未解锁返回 403，不能通过其他角色 ID 借用权限。

依据 TA.016／TA.069／TA.115，A1 初始开放。GM 通过原有 `PATCH /ta/gm/characters/:id` 保存 `workLife`，同一次版本 CAS 写入将所有“已标记”代码格加入 `unlockedCodes`；划去不解锁，也不能用标记总数推断。已有卡的已标记代码格即时可读，无须重新建卡。具体 27 个格位与证据见 `docs/reference-fields.md` 及知识库规则数据。

既有授权默认持续保留。GM 明确提交 `unlockedCodes` 时可纠错或授权其他条件文档，但 A1 与当前仍已标记的代码格会保留；要撤销误授的轨道文档，先取消对应标记并提交修正后的授权列表。未知代码返回 400，普通玩家不能写 `workLife` 或 `unlockedCodes`。授权不会自动发放文档内的收益、执行退休、或根据提到的其他代码递归解锁。

来源固定于知识库提交，启动时校验主书 SHA-256，将对应 Playwall 代码正文导入 MongoDB `ruleDocuments`。原稿、知识库、数据库目录与服务端源码均不在 Vite 允许公开的文件范围。客户端无需持有全书索引。

## 机构公告

契约 1.29.0 的 `ta.company-comms-v1` 将公告、邮件和提醒限定在公司内。请求携带 `X-TA-Branch`，省略时选择总公司。公司成立后即可发布公告，仅本公司总经理可发布。所有公告保留供长期查阅，重要公告优先，其内按发布时间倒序、ID 倒序稳定排列。发布后不提供编辑或删除接口。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/announcements?offset=0&limit=20` | 公告页，limit 为 1–50，返回 `{items,total,offset,limit}` |
| POST | `/announcements` | GM 发布，返回公告，首次状态 201、相同请求重试 200 |
| GET | `/announcements/pending` | 当前员工未确认的重要公告，返回 `{items}`，单次最多 50 条 |
| POST | `/announcements/:id/acknowledge` | 当前员工确认“我已了解”，请求体 `{}`，幂等返回 `{acknowledged:true,announcementId}` |

发布体为 `{operationId:UUID,title:string,content:string,level:"important"|"normal"}`。标题 1–160 字符、内容 1–20000 字符，均去除首尾空白；未知字段被拒绝。发件人来自 GM 会话。同一 GM 的 operationId 重试不重复发布，改内容复用则返回 409。

公告字段为 `{id,title,content,level,author:{id,displayName},createdAt}`，内部哈希及其他员工的确认记录不会公开。员工确认保存在 MongoDB，跨设备、重新登录和 API 重启保留。确认不删除公告，也不影响其他员工；新入职员工同样需确认现有重要公告。一般公告不进入待确认队列。

Web 员工工作区进入时、页面获得焦点和可见时每 30 秒检查提醒；浮层禁止 Esc／遮罩关闭，逐条点击“我已了解”并保存成功后关闭。确认失败时保留提醒供重试；超过 50 条时继续获取下一批。GM 只需在公告页查阅，不弹员工确认框。

## 内部邮件

邮件仅存于机构内部 MongoDB，不通过互联网 SMTP 投递。通讯录仅返回账号 ID、显示名、身份，不公开登录邮箱。员工可向一位同事（玩家或 GM）发信，GM 可指定最多 50 位收件人，或向本公司全体员工群发。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/mail/contacts` | 内部通讯录 |
| GET | `/mail?box=inbox&offset=0&limit=20` | 本人收件箱；`box=sent` 查看已发送；limit 为 1–50 |
| POST | `/mail` | 发送邮件；必须带唯一 operationId |
| GET | `/mail/:id` | 读取正文，仅发件人／收件人可访问 |
| PATCH | `/mail/:id/read` | 当前收件人标记已读，请求体 `{}` |

发送体：`{operationId:UUID,audience:"selected",recipientIds:[UUID],subject:string,body:string}`。主题去除首尾空白后 1–160 字符，正文 1–20000 字符；拒绝未知字段，发件人由会话确定。GM 全员邮件使用 `audience:"all",recipientIds:[]`。全员名单固定为发送时本公司已入职的员工，之后入职的员工不会收到历史群发；其他 GM 不在全员范围内。

列表响应 `{data:{items,total,unreadCount,offset,limit}}`，邮件摘要为 `{id,sender,recipients,audience,subject,createdAt,isRead}`，详情增加 `body`。联系人为 `{id,displayName,role}`，列表不包含正文；读取详情不会自动标为已读，客户端打开收件时调用 read。每位收件人的已读状态互不影响，发件人不能查看他人的阅读记录。

同一发件人的 operationId 和相同内容重试，返回同一封邮件；内容不同返回 409。发送接口每 IP 限 20 次／分钟。邮件正文按纯文本展示；GM 无权查看自己未参与的玩家私人邮件。未授权读取返回 404。

## 新消息通知

能力 `notifications.feed-v1`。每封新邮件为每位收件人生成一条通知；每条新公告为发布时本公司的每位成员生成一条。发件人或发布者本人不会收到。邮件或公告以相同 operationId 重试时，不会重复生成或重复推送通知。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/notifications/pending?limit=50` | 本人尚未展示的通知，按发生时间从早到晚（同时刻按 ID）；limit 为 1–50，返回 `{items,total}` |
| POST | `/notifications/delivered` | 报告已向本人展示的通知：`{ids:[UUID]}`，1–50 个；返回 `{delivered}`，即本次新标记的数量 |

通知字段为 `{id,kind,sourceId,title,actor:{id,displayName},level,createdAt}`。`kind` 为 `mail` 或 `announcement`；`sourceId` 是邮件或公告 ID；`title` 是邮件主题或公告标题；`level` 对公告为 `important`／`normal`，对邮件为 `null`。不含邮件正文、公告正文或其他收件人。

只能标记本人的通知，别人的 ID 和重复报告都不会出错，只是不计入 `delivered`。未展示的通知一直保留；已展示的通知保留 90 天后自动清理。标记通知不会把邮件设为已读，也不会确认重要公告。

在线时，服务端通过 Socket.IO 事件 `notification:created(Notification)` 只推送给该用户在本公司的连接。握手中 `auth.taBranchId` 传公司编号，省略时选择总公司，`null` 关闭公司通知。推送最多一次，不代表已经展示。客户端应在每次连接（含重连）后读取 `/notifications/pending`，与推送按 `id` 合并去重，真正展示后再报告 `delivered`，这样离线期间积压的通知可以在上线时按顺序显示。Web 端在页面可见时依次弹出提示，同时最多显示三条，每条最多停留五秒。

## 掷骰服务

能力 `dice.v1`。掷骰是平台服务：按 `XdN` 说明掷什么骰，平台只返回骰面和总和，不判断成败；成败由规则模块判断。表达式支持 `XdN`、`khK`／`klK`（保留最高或最低的 K 颗）、整数常量和加减，例如 `6d4`、`1d100`、`1d6+1d4+2`、`2d20kh1`，大小写和空格不限。每项最多 100 颗，面数 2–1000，最多 10 项。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/dice/rolls` | 自由掷骰：`{expression,tableId,purpose?,visibility}`，返回 `201` 和记录 |
| GET | `/dice/rolls/:id` | 按可见性读取一条记录及其调整条目 |

自由掷骰只能在本人参与或主持、已经开始且尚未结束的桌上掷；目前 `tableId` 是任务 id 或剧本 id。是否开放由桌所属的规则模块决定：三角机构按规则不开放（`403 DICE_FREE_ROLLS_DISABLED`），CoC7 在调查进行中开放。找不到本人参与的桌返回 `404 DICE_TABLE_NOT_FOUND`，桌尚未开始或已结束返回 `409 DICE_TABLE_NOT_ACTIVE`，表达式不合法返回 `400 DICE_EXPRESSION`；桌所属的规则模块不可用时返回 `503`，与该模块自己的接口一致。该请求没有操作编号，不要自动重试。

记录字段为 `{id,module,tableId,actorId,expression,terms,modifier,total,purpose,visibility,createdAt,adjustments}`。`terms` 按顺序列出骰子项 `{sign,count,sides,keep,faces,kept}`，`kept[i]` 表示 `faces[i]` 是否计入总和；`modifier` 是常数项之和。`visibility` 为 `table`（全桌）、`hosts`（总经理或守密人）或 `private`（仅本人）；掷骰者本人总能读取，无权读取时与不存在一样返回 `404 DICE_ROLL_NOT_FOUND`。不在任何桌上的记录（例如 CoC7 建卡时的属性组）只有本人能读。

规则检定仍由模块在服务端发起，客户端不能指定结果或重掷。三角机构外勤的标准 6d4 同样经过掷骰服务，记录 `tableId` 为任务 id；现有房间接口的响应不变。只有使用这次掷骰的操作生效时才写入记录：模块把骰子随自己的写入一起保存，随后立即记录。记录未能立即写入时，请求仍返回已发布的掷骰，记录在后台重试，重放该操作或下次启动也会补记；QA 改骰和燃运先补齐原始记录，再扣点。自由骰返回的 id 可以立即读取，记录尚在写入时也按同样的可见性返回。记录写入后不再修改：用 QA 把骰子改为 3、CoC7 燃运等后续调整，作为追加条目列在 `adjustments` 中（`{id,actorId,purpose,faces:[{term,index,from,to}],result:{from,to}|null,createdAt}`）。

## 平台系统设置

契约 1.20.0，`admin.settings-v1`。以下 `/admin` 接口必须登录且为平台 GM（否则 401 或 `403 GM_REQUIRED`）。桌级 GM、持有授权的玩家不能管理平台。返回内容不缓存，不返回密码、哈希或授权码。`currentPassword` 指操作者本人的登录密码。

| 方法 | 路径 | 操作 |
| --- | --- | --- |
| GET | `/admin/settings` | 运行中且有桌服务的模块、开桌策略及脱敏 SMTP 配置 |
| PUT | `/admin/hosting/:id` | `{policy}`：`peers` 允许所有用户创建自己的桌；`gm` 仅平台 GM，可用的单次开桌授权也暂停，不能发新授权；`default` 恢复原清单、环境和授权逻辑。已有桌的主持权不变。 |
| GET | `/admin/users` | `q` 搜索昵称、邮箱或 ID，`role` 可选 `gm` / `player`，`offset` 默认 0，`limit` 默认 25、最大 100 |
| POST | `/admin/gms` | `{email, displayName, password, currentPassword}` 创建全新平台 GM，已有邮箱不提权 |
| POST | `/admin/users/:id/password` | `{currentPassword, temporaryPassword?}` 重置其他账号并注销其旧会话；发信开启时自动生成，不接受手填，关闭时必填。返回 `delivery`、`expiresAt`。自己的密码走 `/auth/password`。 |
| PUT | `/admin/smtp` | `{host, port, secure, username, from, enabled, password?, currentPassword}`。`secure=true` 为 TLS，`false` 强制 STARTTLS。保留连接配置时留空授权码则省略 `password`。 |
| POST | `/admin/smtp/test` | 使用已保存设置向当前 GM 自己的邮箱发测试邮件 |
| POST | `/admin/modules` | `multipart/form-data` 单个 `file`。声明式包返回 201 和 `{id,name,version}`。完整 SDK ZIP 返回 202 预览，不执行代码。见[模块包格式](../../docs/module-sdk.zh-CN.md#14-服务器上的模块放置位置)。 |
| POST | `/admin/modules/confirm` | `{previewId,sha256,currentPassword,trustServerCode:true}`。同一 GM 会话及 API 实例、5 分钟内仅一次。202 `{id,reloading}` 表示已保存，不是运行成功。 |
| DELETE | `/admin/modules/previews/:id` | 取消当前会话中的预览，未确认的包不持久化。 |
| DELETE | `/admin/modules/failed/:id` | 移除启动失败的 SDK 包；不清除桌、角色或模块业务数据。 |

`admin.sdk-packages-v1`：上传后须向管理员展示同权限执行风险、模块标识、版本、入口、SHA-256 及重载影响，不可自动确认。以 `GET /admin/settings` 的 `sdkModules[].state`（`pending`、`loading`、`running`、`failed`）核对结果。重载后刷新模块清单和接口契约。

`auth.temporary-password-v1`：临时密码 30 分钟内一次有效。`POST /auth/login` 验证后可返回 `409 TEMPORARY_PASSWORD`，以原请求加 `newPassword`（10–128 字符）设置不同的正式密码，原子更新后才发放会话。超时请重新重置。SMTP 发送失败返回 `503 SMTP_FAILED` 不改原密码；并发冲突 `409 ADMIN_RESET_CONFLICT` 时本次邮件无效。

## 身份与主持授权

能力 `grants.v1`。任务和剧本都是平台的**桌**，id 与任务或剧本相同。桌有主持人和玩家，平台还记录曾在这张桌当过玩家的人。

- **平台 GM**（`role: "gm"`）拥有全部身份，负责全平台动作：管理全部角色卡、公告、全员邮件、主持授权、确认结算。在一张桌上，只有主持这张桌时才是总经理；不主持的桌只能旁观：可读任务、外勤界面、聊天、报告和导出，不能写入。从未在这张桌当过玩家的平台 GM 看到的与主持人相同（GM 笔记、混沌池、全部报告）；正在或曾经当过玩家的，只看到玩家能看到的内容。
- 平台 GM 也可以当玩家：第一次调用 `GET /ta/characters/me` 时创建他自己的角色卡（每家公司最多一张），之后可以领取别人主持的任务、提交报告、用 QA 改骰、标记成长轨道；用这张卡偷看文档与员工一样受处罚，直接阅读文档不受影响。主持人不能领取自己主持的任务（`409 HOST_CANNOT_JOIN`）。
- 授权接口仅平台 GM 可用：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/grants` | `{userId,module,tableId?,expiresAt?,operationId?}`，返回 `201` 和授权；同一 `operationId` 重放返回原授权 |
| GET | `/grants` | 最多 500 条，可按 `userId`、`module`、`state` 筛选 |
| DELETE | `/grants/:id` | 撤销尚未用掉的“发起一张”授权，已用于某张桌的返回 `409 GRANT_IN_USE` |

`tableId` 为空表示允许对方在该模块发起一张新桌：他第一次发布任务（或剧本）时用掉，可设到期时间，用掉之前可撤销。带 `tableId` 表示把这张桌交给他主持：授予即算用掉，并替换原主持人。用于某张桌的授权持续到这张桌结束，不能撤销也不会到期。被授权者只在这张桌上是总经理，授权生效期间还能读档案库中 GM 可见的条目（Playwall 条目和机密文档仍按他自己卡的解锁进度）。在这张桌当过玩家的人不能被授权主持它。`state` 为 `available`（未用且有效）、`pending`（已用于一张写入结果不明、目前不存在的桌：不能再发起别的桌，也不带来权限，桌出现后变为 `active`）、`active`（已用于存在且未结束的桌）、`ended`、`expired` 或 `revoked`。`GET /auth/me` 另返回 `grants`（本人生效中的授权）和 `canLaunch`（本人现在可以发起新桌的规则模块）。公开注册拿不到任何主持权限。

**多 GM 模式**（仅在没有逐模块覆盖时使用；可选，默认关闭，部署时设 `OPEN_HOSTING=true` 开启）：所有已登录用户都可以在支持该模式的规则模块里发起新桌，并且只能管理自己发起的桌；是否支持由模块声明，CoC7 支持，三角机构总公司沿用授权规则，分公司由本公司总经理发布任务。这种模式下 `canLaunch` 对每个人都包含 `coc7`，不需要也不消耗授权。

## 规则模块与通用桌

能力 `modules.v1`、`tables.generic-v1`、`tables.chat-v1`（契约 1.10.0）。

**模块列表。**`GET /modules`（需要登录）返回 `{sdk, modules, npcLinePresets}`：本服务器的模块 SDK 版本，以及按注册表顺序列出的内置模块和部署者安装的模块，最后是被拒绝加载的安装模块。每项含 `id`、`name`、`version`、`sdk`、`bundled`、`state`（`running`、`failed` 启动失败、`refused` 拒绝加载）、`reason`（`{code,message}`：`MODULE_START_FAILED`、`MODULE_LOAD_FAILED`、`MODULE_INVALID`、`MODULE_SDK_UNSUPPORTED`、`MODULE_CONFLICT`）、`capabilities`、`tables`（`generic` 是否使用平台通用桌流程，`kind` 桌的叫法，`chat` 是否有平台聊天与掷骰记录，`spectators` 平台 GM 能否旁观推送频道，`openHosting.supported`／`enabled`）、`dice.freeRolls`、`offline`、`entry`（`api` 模块自己的路由前缀，`web` 官方 Web 里模块自己的页面）。客户端遇到不认识、`tables.generic` 为 true 的模块，用通用桌界面进入。列表不公开（登录后才能读）：它包含部署状态（哪些模块失败、为何被拒、是否开启多 GM 模式），登录前用不到；登录前的能力协商仍用公开的 `GET /protocol`。

**安装模块。**部署者在 `AGENCY_MODULES` 里写要额外装入的模块，例如 `AGENCY_MODULES=./examples/modules/dice-chat/index.ts`：逗号分隔，相对路径按平台根目录（`.env` 所在目录）解析，也可以写已安装的包名。服务端启动时导入每一项的默认导出（清单）。导入失败、清单无效、需要本服务器不能运行的 SDK 版本、与平台或其他模块的 id、路由前缀、能力、契约冲突的模块不会加载，服务端照常启动，`GET /modules` 标出原因，详细错误写入服务端日志。安装的模块的能力必须以模块 id 命名（`{id}` 或 `{id}.…`）。**进程内模块与平台权限相同**：它运行在服务端进程中，能做平台能做的一切，平台不对它做沙箱隔离。只安装你信任的模块。

**[战棋地图](../../docs/tactical-map.zh-CN.md)**（契约 1.21.0，`tables.tactical-v1`）。运行中模块须声明 `tables.features.tacticalMap`。桌主持和参与者通过 `GET /tables/{id}/tactical` 读取各自的 `TacticalView`，通过 `POST /tables/{id}/tactical` 提交 `{version, action}` 并接收更新后的个人视图。`table:tactical` 仅携带 `{module, tableId}`。版本冲突返回 `409 TACTICAL_VERSION`，重新读取后再决定是否操作。结束的桌只读。

**地图棋子使用内置素材**（契约 1.26.0，`tables.pack-pawns-v1`）。`publish` 的 `pawns[].sprite` 和 `design` 的 `sprite` 可以是 AgencyOS-64px 的配方 `pack1:agencyos-64px:{体型}:{部件}[:{配色}]`，视图原样返回。服务端只检查写法和素材包名，不检查部件是否存在；写错或用了其他素材包返回 `409 TACTICAL_RULE`。写法和画法见[棋子外观](../../docs/tactical-map.zh-CN.md#棋子外观)。

**场景与阵营频道**（契约 1.25.0，`tables.scene-chat-v1`）。主持在沙盘设置中打开 `sceneChat` 后，每个场景有独立频道；玩家分属两个以上阵营时，每个阵营还有跨场景的频道。`GET /tables/{id}/channels` 列出调用者现在能读的场景和所属阵营，`sceneChat`、`factionChat` 为 true 时才能分别往场景、阵营里发。`POST /tables/{id}/messages`、`POST /dice/rolls` 和 `POST /sheets/{id}/actions/{actionId}` 可带 `scene` 或 `faction` 之一，省略即全桌；`GET /tables/{id}/messages` 与 `GET /tables/{id}/rolls` 可用 `channel=table`、`scene={id}` 或 `faction={名称}` 筛选。玩家只读到现在所在场景或所属阵营里、说出时自己也在其中的内容，历史、游标、单条掷骰和推送规则相同。拒绝时返回 `409 SCENE_CHAT_OFF`、`403 SCENE_CHAT_FORBIDDEN`、`404 SCENE_NOT_FOUND`、`403 FACTION_CHAT_FORBIDDEN`、`409 FACTION_CHAT_OFF` 或 `400 CHANNEL_AMBIGUOUS`，内容不会改发全桌。

**外部骰娘**（契约 1.24.0，`tables.dice-bridge-v1`）。`/api/v1/dice-bridge` 提供个人与全局骰娘、桌内选择、消息轮询与幂等回执。独立版与 OneBot v11 二选一，1.26.0 起按全桌、场景或阵营发送，`botPrivate:true` 指定私聊骰娘，私聊回执只发给触发者。[接入与 API](../../examples/modules/dice-chat/DICE-BRIDGE-README.zh-CN.md)

**骰娘角色卡同步**（契约 1.58.0，`tables.dice-bridge-sheets-v1`、`coc7.dice-bridge-v1`）。CoC7 守密人可桌内切换骰娘。独立版在指令前单向同步本人合规数值，OneBot v11 不自动同步。向 `POST /dice-bridge/tables/{tableId}/sheet` 提交 `{}`，返回 `{"data":{"pending":true}}` 表示将在本人下一条指令前重新同步。[轮询和回执兼容要求](../../docs/api-compatibility.zh-CN.md#1580)

**角色素材包**（契约 1.23.0，`tokens.character-packs-v1`）。目录自带 CC0-1.0 的 `agencyos-64px`，不能覆盖或下架（409 `CHARPACK_RESERVED`）。登录后可 `GET /character-packs` 读取清单与分享开关、`GET /character-packs/{id}` 下载 ZIP。平台 GM 可 `POST /admin/character-packs`（multipart `file`，201）、`DELETE /admin/character-packs/{id}` 和 `PUT /admin/character-packs/sharing`（`{sharing: boolean}`，默认关闭）。个人包与角色卡离线传输，旧客户端不受影响；仅成品走原有上传棋子接口。[制作规格](../../docs/artist/character-packs.zh-CN.md)

**沙盘棋子目录**（契约 1.22.0，`tokens.library-v1`）。每个登录账号有自己的棋子目录：`GET /tokens` 返回 `{items, counts, limits}`，`items` 按新到旧排列。`POST /tokens {kind, name, sprite}` 新建，`kind` 为 `generated`（`sprite` 是生成器配方 `lpc1:…`／`mini1:…`）或 `uploaded`（`sprite` 是 3 列 5 行精灵图的 PNG data URL，`96×160` 或 `192×320`，解码后不超过 300 KB，`413 TOKEN_TOO_LARGE`）。生成的最多 50 个、上传的最多 10 个，分开计数（`409 TOKEN_LIMIT`）；并发保存不会超出。`PATCH /tokens/{tokenId} {name?, sprite?, version?}` 改名或换外观，不能换类（`400 TOKEN_KIND`），`version` 过期为 `409 TOKEN_VERSION`。`DELETE /tokens/{tokenId}` 删除并释放名额。上传的图片读 `imageUrl`（`/tokens/{tokenId}/image?v={sha256}`，`immutable` 缓存，`ETag`／`304`，`v` 过期为 `409 TOKEN_STALE`）。只能读写自己的棋子，其余一律 `404 TOKEN_NOT_FOUND`。

**独立组件**（契约 1.19.0，`tables.features-v1`）。`GET /modules` 的 `tables.features` 给出 `chat`、`rulebooks`、`board`、`autoCombat`、`tacticalMap`、`music` 布尔值；后三项默认关闭，`music` 预留。只使用 `running` 模块。前三项在 `tables` 下还保留同名兼容字段。`tables.generic` 仅决定桌生命周期；自管桌使用自己的桌 ID（任务或剧本 ID），无需先请求 `GET /tables/:id`。`tables.auto-combat-v1` 仅提供 SDK 有界驱动和台词预设，不提供跨模块战斗写接口或 CoC7 规则；接入模块必须自己实现 action、目标、掷骰、伤害和胜负。CoC7 仍由 KP 在原战斗接口选择模式，关闭自律后指定 `auto` 返回 `409 COC_AUTO_COMBAT_DISABLED`。

**NPC 台词**（`coc7.npc-combat-lines-v1`）。`GET /modules` 的 `npcLinePresets` 仅含公开预设 `{name, lines}`，没有运行中的自律模块时为空数组。CoC7 的 NPC 新建和更新可带 `combatLines: {opening?, halfHp?, down?, heal?, attack?}`，每项最多 200 字符；省略项回退默认，空串静音。更新时省略整个对象不覆盖已有设置。开战时记录快照，触发后单句作为 NPC 发言出现在原有消息接口，参见 [CoC7 战斗接口](../../docs/coc7-play.zh-CN.md)。

**通用桌**（模块在清单中声明 `tables.generic`）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/tables` | 运行中的通用桌模块的桌，新的在前，最多 200 张；`module`、`status`（`recruiting`、`active`、`ended`）可筛选；所有登录用户可读 |
| POST | `/tables` | `{module,title,summary?,password?,operationId?}`，返回 `201`；同一发起者重放同一 `operationId` 返回原桌（`200`），同时到达的副本等第一份完成后返回同一张桌，内容或密码不同返回 `409 TABLE_OPERATION_CONFLICT` |
| GET | `/tables/:id` | 读取一张通用桌 |
| POST | `/tables/:id/join` | `{}` 或 `{password}`，可加 `sheetId`（带来的角色卡，见下一节），招募中报名 |
| POST | `/tables/:id/leave` | 招募中退出 |
| POST | `/tables/:id/start` | 主持人开始 |
| POST | `/tables/:id/end` | 主持人结束（招募中或进行中） |

桌视图为 `{id,module,kind,title,summary,status,private,hosts,players,createdBy,createdAt,startedAt,endedAt,version,access}`，`hosts`／`players` 为 `{id,displayName}`，`access` 是调用者与这张桌的关系：`host`、`member`、`played`（参加过，含已退出）、`secrets`（能看秘密：主持人和从未在这张桌当过玩家的平台 GM）、`viewer`（能读聊天和掷骰记录：主持人、玩家和旁观的平台 GM）。密码只存哈希，从不返回。

- 发起：平台 GM、持有该模块“发起一张”授权的人（用掉授权），或多 GM 模式开启且模块支持时的所有人；否则 `403 TABLE_LAUNCH_FORBIDDEN`。`module` 不是运行中的通用桌模块时 `400 TABLE_MODULE` 或 `503 TABLE_UNAVAILABLE`。发起者是这张桌的主持人；“主持这张桌”的授权可以把桌交给从未在桌上当过玩家的人，与其他模块的桌相同。
- 报名：只在招募中（`409 TABLE_NOT_RECRUITING`），主持人不能报名（`409 TABLE_HOST_CANNOT_JOIN`），私人桌需要密码（`403 TABLE_PASSWORD`），已报名时原样返回。模块可以拒绝报名（错误码由模块定义）：平台只在桌与模块看到的一样时写入报名，否则让模块按新的桌重新判断，所以座位上限之类的判断不会被同时报名的人越过。平台 GM 也可以报名当玩家，此后在这张桌上看不到秘密。退出只在招募中（`409 TABLE_STATUS`）。
- 开始与结束只有主持人能做（`403 TABLE_HOST_REQUIRED`，状态不对 `409 TABLE_STATUS`）。结束前，已经接受的自由掷骰先记入记录。模块可以在开始和结束后做出反应（例如发系统消息）：同一张桌的钩子依次执行、各一次，开始的钩子总在结束的之前；失败只记日志。
- 自由掷骰只在桌进行中、且掷骰者仍是这张桌的主持人或玩家时被接受（同一次写入核对）；检查之后被换下的原主持人得到 `404 DICE_TABLE_NOT_FOUND`。

**桌内聊天与掷骰记录**（`tables.features.chat` 为 true；三角机构和 CoC7 沿用自有聊天，未启用时返回 `404 TABLE_CHAT_UNSUPPORTED`）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/tables/:id/messages?before=&limit=` | 文字、系统消息和本桌掷骰按时间合在一起，返回 `{items,more}`，旧的在前；`before` 为上一页最早一条的 id，`limit` 1–100（默认 50） |
| POST | `/tables/:id/messages` | `{text,operationId?}`，主持人和玩家在桌结束前发言（`403 TABLE_CHAT_FORBIDDEN`，`409 TABLE_ENDED`），返回 `201`；重放同一 `operationId` 返回原消息（桌结束后仍能读这张桌的人也可以重放）。自管桌按当前座位和同步后的桌投影接收消息。通用桌在同一次写入要求桌未结束、发言人仍是主持人或玩家，被结束、退出或换主持人赶上的发言照样报错、不会被读到或推送；结束前已接受的发言先进入聊天，桌结束后不会再出现玩家的新消息 |
| GET | `/tables/:id/rolls?before=&limit=` | 本桌掷骰记录 `{items,more}`，旧的在前 |

消息为 `{id,tableId,kind,authorId,authorName,text,roll,createdAt}`：`kind` 为 `text`、`system`（规则模块发的，`authorId` 为 null）或 `roll`（`roll` 为掷骰记录，`authorId` 是掷骰者）。按 `createdAt`、再按 `id` 排序。只有主持人、玩家和旁观的平台 GM 能读（`403 TABLE_READ_FORBIDDEN`）；退出的玩家不能再读，退出的平台 GM 按旁观者读。掷骰按可见性过滤，聊天、掷骰记录、`GET /dice/rolls/:id` 和推送一致：`table` 能读这张桌记录的人，`hosts` 能看秘密的人，`private` 只有掷骰者；本人总能看到自己的掷骰。

推送：加入这张桌的频道（`table:join`）后，新的消息和掷骰以 `table:message`（与列表中的条目相同的视图）发给有权读取的人：文字、系统消息和 `table` 掷骰发给整个频道，`hosts` 掷骰发给能看秘密的人和掷骰者，`private` 掷骰只发给掷骰者。通用桌发起、报名、退出、开始、结束或换主持人时，所有连接收到 `tables:changed {tableId,module}`（不含内容，请重新读取）。重连后重新读取最新一页并按 id 合并；掷骰的调整条目在下次读取时出现。

**规则书**（契约 1.17.0，能力 `tables.rulebooks-v1`；`GET /modules` 的 `tables.features.rulebooks` 为 true（当前三角机构和 CoC7 均为 false），其他模块的桌返回 `404 TABLE_RULEBOOKS_UNSUPPORTED`）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/tables/:id/rulebooks` | 本桌规则书，按添加顺序；能读这张桌的人可读（`403 TABLE_READ_FORBIDDEN`） |
| POST | `/tables/:id/rulebooks/pdf?title=` | multipart 一个文件，最大 50 MB，返回 `201`；不给 `title` 时用文件名（去掉 `.pdf`） |
| POST | `/tables/:id/rulebooks/markdown` | `{title,markdown}`，UTF-8 最大 200 KB，换行统一为 `\n`，返回 `201` |
| PATCH | `/tables/:id/rulebooks/:rulebookId` | `{title?,markdown?,version?}`，至少一项；`markdown` 只对 Markdown 文档 |
| PUT | `/tables/:id/rulebooks/:rulebookId/file` | 替换 PDF 的文件（multipart），旧文件删除 |
| DELETE | `/tables/:id/rulebooks/:rulebookId` | 删除，返回 `{deleted:true}`；桌结束后主持人仍可删除 |
| GET | `/tables/:id/rulebooks/:rulebookId/content?v=` | 内容：`v` 为列表里的 `sha256` 时 `immutable` 缓存一年，`ETag` 为哈希（`If-None-Match` 返回 `304`）；`v` 过期 `409 RULEBOOK_STALE`；不带 `v` 时 `no-cache` |

规则书为 `{id,tableId,kind,title,size,sha256,version,contentUrl,createdBy,createdAt,updatedBy,updatedAt}`，`kind` 为 `pdf` 或 `markdown`，`contentUrl` 已带 `v`。添加、修改和删除只有主持人能做（`403 TABLE_HOST_REQUIRED`），桌结束后除删除外都是 `409 TABLE_STATUS`。每张桌最多 10 本（`409 RULEBOOK_LIMIT`，同时添加也不会越过），合计最多 100 MB（`409 RULEBOOK_STORAGE_FULL`；替换 PDF 时新文件代替旧文件计入）。桌结束时服务端删除这张桌的规则书和文件；`AGENCY_KEEP_RULEBOOKS_AFTER_END=true` 时保留（`GET /modules` 的 `tables.rulebooksKept` 为 true），结束后仍可阅读，主持人仍能删除。PDF 前 1 KB 内必须有 `%PDF-`（否则 `415 RULEBOOK_TYPE`），超过 50 MB `413 RULEBOOK_TOO_LARGE`，没有文件 `400 RULEBOOK_FILE`；Markdown 超过 200 KB `413 RULEBOOK_MARKDOWN_TOO_LARGE`；对另一种格式用了只适用于一种格式的修改 `400 RULEBOOK_KIND`；`version` 与当前不同 `409 RULEBOOK_VERSION`。内容响应带 `X-Content-Type-Options: nosniff` 和 `Content-Security-Policy: sandbox`，PDF 为 `application/pdf`，Markdown 为 `text/markdown; charset=utf-8`。PDF 存在 GridFS（`tableRulebookFiles`），没被引用超过 1 小时的文件定期清理。

每次变化向这张桌的频道发 `table:rulebooks {tableId,module}`（不含内容，请重新读取列表）；重新加入频道后读取一次。客户端按 id 和 `sha256` 缓存内容，哈希不变就不再下载。官方 Web 把读过的规则书存在 IndexedDB（最多 400 MB，最久没读的先删），PDF 用 pdf.js 显示，Markdown 不渲染 HTML，图片只加载 https。

**线索板**（契约 1.18.0，能力 `tables.board-v1`；`GET /modules` 的 `tables.features.board` 为 true，其他模块的桌返回 `404 TABLE_BOARD_UNSUPPORTED`）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/tables/:id/board?since=` | 不带 `since` 为整块板（`reset: true`），带 `since` 为那之后的变化；能读这张桌的人可读，桌结束后也可以 |
| POST | `/tables/:id/board/ops` | `{ops}`，1–200 个 `put`/`patch`/`erase`/`delete`/`restore`，按顺序应用为一次变化；不能应用的列在 `rejected` |
| PUT | `/tables/:id/board/lock` | `{locked}`，主持人锁定或解锁（桌结束前） |
| DELETE | `/tables/:id/board` | 主持人清空，桌结束后也可以 |

坐标范围两个方向都是 -1000 到 1000（x 向右、y 向下）。对象种类：`stroke`（`points` 为从 `x,y` 起的 `[dx,dy,压力]` 三元组，最多 1500 点，`pressure` 表示来自压感笔）、`rect`、`arrow`、`text`、`card`（线索卡，图钉在上边中点）和 `link`（两张线索卡之间的红线）；颜色为小写 `#rrggbb`。笔迹、方框、箭头和文字可以带 `erase`（橡皮路径 `{w, p}`，相对对象的 `x,y`，最多 64 条、合计 2000 点），客户端用蒙版遮住擦过的地方；`erase` 操作追加路径，`restore` 把删掉的对象放回（撤销），作者不变。每块板最多 3000 个对象。主持人和玩家可以画，每人只能改删自己放的对象，主持人可以改删全部并可锁定；旁观的平台 GM 只能看（`403 BOARD_WRITE_FORBIDDEN`），锁定时非主持人 `409 BOARD_LOCKED`，桌结束后 `409 TABLE_STATUS`。逐项拒绝的代码：`BOARD_NOT_OWNER`、`BOARD_OBJECT_NOT_FOUND`、`BOARD_KIND`、`BOARD_INVALID`、`BOARD_OUT_OF_RANGE`、`BOARD_FULL`、`BOARD_LINK_TARGET`、`BOARD_ERASE_LIMIT`。删除线索卡时连在上面的红线一并删除。同一块板的写入依次进行（数据库租约），约 5 秒拿不到时 `409 BOARD_BUSY`。存储：`tableBoards`（编号、锁定、最近清空的编号）和 `tableBoardObjects`（每个对象一条，删除后留下墓碑以便按编号补齐）。

每次变化以 `table:board`（`BoardChange` 加 `module`）推送给这张桌的整个频道。客户端在编号连续时直接应用，跳号时用 `?since=` 补齐。官方 Web 在桌页右侧放一个可拉出的线索板（懒加载），压感笔按 Pointer Events 的压力绘制（perfect-freehand），识别到笔后手指只拖动和缩放；笔画结束后才发送。橡皮像画图软件一样擦掉经过的区域（笔的橡皮端也可以），整个擦掉的对象被删除；Ctrl+Z 或工具栏的撤销按钮撤销自己最近的改动（最多 50 步，清空线索板后不能撤销之前的）。

示例模块 [`examples/modules/dice-chat`](../../examples/modules/dice-chat/README.zh-CN.md)（MIT）只用这些平台功能：没有自己的规则、路由和页面。

## 模块声明的角色卡

能力 `sheets.v1`（契约 1.11.0）。规则模块在清单里用 `sheets` 声明自己的角色卡：有哪几种卡、字段怎么分组、每个字段的类型、谁能看、谁能改，以及模块在服务端算出的数值和卡上的动作。Web、Flutter、Android、HarmonyOS 用同一个渲染器画任何模块的卡。平台不解释规则：计算值由模块的 `compute` 钩子算出，动作掷什么骰、结果意味着什么由模块的 `run` 钩子决定。三角机构和 CoC7 不声明卡面，继续用各自的角色卡（本节之后的“角色卡”一节是三角机构的）。

**卡归规则模块所有**（SDK 0.3.0，契约 1.15.0）。平台只提供下面这些通用接口，把每个请求连同读者与卡所在各桌的关系（是否主持、是否玩家、能否看秘密、桌的状态）交给卡所属模块的 `SheetProvider`；由模块保存卡、检查数值、决定每位读者能看和能改什么。SDK 自带的默认实现（`createSheetStore`，存在模块自己的集合 `{模块 id}Sheets`，结束时留下的副本在 `{模块 id}SheetSnapshots`）给出本节描述的全部规则，模块可以在启动时用 `ctx.sheets.use` 换成自己的实现（通常包一层默认实现）。对客户端来说接口和规则不变；变化见下文“1.15.0 的变化”。1.15.0 之前的卡在平台的集合 `sheets` 里，服务端启动时搬进各模块自己的集合，见 [docs/sheet-migration.md](../../docs/sheet-migration.md)。

**声明**（`GET /modules` 每项的 `sheets`，没有时为 null）：`{format, language, kinds}`。`format` 目前为 1，客户端不认识的格式应拒绝绘制。每种卡 `{id, label, hint, seat, hostSeat, limit, groups, actions}`：`seat` 为 `required`／`optional`／`none`，表示玩家报名通用桌时是否带一张这种卡（每个模块最多一种可以入座）；`hostSeat`（契约 1.15.0）为 true 时主持人可以把自己这种卡作为 NPC 放到自己主持的桌上；`limit` 是每人最多几张（1–100，默认 20）。每个字段都带齐全部属性 `{id, type, label, hint, computed, see, edit, min, max, maxLength, multiline, options, maxItems, item, default}`：

| `type` | 值 | 约束 |
| --- | --- | --- |
| `text` | 字符串 | 最长 `maxLength`（默认 200）；除非 `multiline` 否则不能换行 |
| `number`、`integer` | 数字 | 在 `min`、`max` 之间（给出时）；`integer` 为安全整数 |
| `choice` | 字符串 | `options[].value` 之一 |
| `boolean` | 布尔 | |
| `resource` | `{current, max}` | 均为整数，`min`（默认 0）≤ current ≤ max ≤ 字段的 `max`（给出时） |
| `list` | 行的数组 | 每行 `{id, …}`，各列由 `item` 声明（不能嵌套列表），最多 `maxItems` 行（默认 50）；没有 `id` 的新行由服务器生成 |

`see`：`table` 卡主和能读卡所在桌的人；`owner` 卡主和能看卡所在桌秘密的人（主持人、从未在那张桌当过玩家的平台 GM）；`hosts` 只有后者。`edit`：`owner` 卡主；`host` 卡所在桌的主持人；`both`；`none` 只有模块（`ctx.sheets.update`）。卡主能改的字段必须是卡主能看的。`computed` 字段永远只读，类型限 `text`、`number`、`integer`、`boolean`。动作 `{id, label, hint, run, activeOnly, group, list, params}`：`run` 为 `owner`（坐在桌上的卡主）／`host`／`both`；`activeOnly`（默认 true）表示桌开始后才能执行；`list` 表示对该列表的一行执行；`params` 是执行前要填的参数（`text`、`number`、`integer`、`choice`、`boolean`）。标签 `label`、`hint` 是按语言标签的文字，总含 `language`（默认 `zh-CN`）。

**接口：**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/sheets?module=` | 本人的卡，新的在前 |
| POST | `/sheets` | `{module,kind,name,values?,operationId?}`，返回 `201`；`values` 只能含卡主能改的字段（主持人和模块的字段 `403 SHEET_FIELD_FORBIDDEN`），未给的字段取默认值；重放同一 `operationId` 返回原卡（`200`），内容不同 `409 SHEET_OPERATION_CONFLICT`；超过 `limit` 时 `409 SHEET_LIMIT` |
| GET | `/sheets/:id` | 卡主或能读它所在某张桌的人；其他人 `404 SHEET_NOT_FOUND` |
| PATCH | `/sheets/:id` | `{name?,values?,version?}`：只改给出的字段，列表整体替换；不能改的字段 `403 SHEET_FIELD_FORBIDDEN`；`version` 不符 `409 SHEET_VERSION` |
| GET | `/tables/:id/sheets` | 通用桌上的卡：先是玩家带来的（报名顺序），再是 NPC（放上的顺序）；主持人、玩家和旁观的平台 GM 可读（`403 TABLE_READ_FORBIDDEN`）。已结束的桌：结束时的主持人读到结束时留下的只读副本，其他人空列表 |
| POST | `/tables/:id/sheets` | `{sheetId}`（契约 1.15.0）：主持人把自己的一张 `hostSeat` 卡作为 NPC 放上桌，返回这张桌；已在桌上时原样返回 |
| DELETE | `/tables/:id/sheets/:sheetId` | （契约 1.15.0）任一主持人把 NPC 拿下，返回这张桌；对它进行中的修改和动作先完成；不在桌上时原样返回 |
| POST | `/sheets/:id/actions/:action` | `{tableId,item?,params?}`，返回 `201 {rolls,messages}` |

卡的视图 `{id,module,kind,name,owner,version,createdAt,updatedAt,access,values,editable,tables,snapshot}`：`values` 只含读者能看的字段（存储值与计算值，按字段 id），`editable` 是读者现在能改的存储字段，`access` 为 `{owner,host,secrets}`，`tables` 是卡所在、未结束的通用桌 `{id,title,status,seat,actions}`，`seat` 为 `player`（玩家带来的）或 `npc`（主持人放上的），`actions` 是读者现在能在那张桌上执行的动作；`snapshot` 对正常的卡为 null。玩家的卡只在报名时带上桌，退出时离开；桌结束后不再算在桌上，那张桌的主持人和读者也就不能再读或改它（结束时留下的副本见下文）。存储了但声明里没有的内容（模块升级后删掉的字段等）保留但从不返回；不再符合声明的存储值按默认值显示：列表逐行、逐列核对（只留有效 id 的行、声明的列），资源核对 current 和 max，仍符合的部分照常显示，所以模块增删列或收紧范围后其余内容仍可见。

**计算值**在每次修改写入之前由模块算出（失败或给出不符合声明的结果时修改被拒绝，`500 SHEET_COMPUTE_FAILED`）；模块换了版本后，服务端启动时在后台重新计算它的卡。

**动作**：执行者必须是动作允许的人（坐在这张桌上的卡主，或这张桌的主持人；否则 `403 SHEET_ACTION_FORBIDDEN`），卡必须在这张桌上（`409 SHEET_NOT_AT_TABLE`），`activeOnly` 的动作要等桌开始（`409 SHEET_ACTION_INACTIVE`）；`list` 动作的 `item` 是该列表一行的 id（`400 SHEET_ACTION_ITEM`）。模块通过 `call.roll` 掷骰（进入本桌掷骰记录和聊天，按给定的可见性）、通过 `call.say` 发系统消息，也可以用 `ctx.sheets.update` 改这张卡；它可以用自己的错误码拒绝，自身出错时 `500 SHEET_ACTION_FAILED`。没有操作编号，不要自动重试。

**桌等卡面操作完成。**主持人修改桌上的卡、以及每个动作，都先在桌的文档上登记（同一次写入要求桌未结束、执行者仍在座或仍主持、卡仍在桌上），完成后撤下。桌的结束、该卡玩家的退出、换主持人都等它们完成（最多约 10 秒，否则 `409 TABLE_BUSY`），所以它们的结果都在这些之前。登记没有时限：工作不论多久，完成前都挡住它们（每次请求最多等约 10 秒，之后可以重试），否则过时的工作仍可能在它们之后写入。只有停机会提前结束工作：每个服务端进程在数据库里有一条记录（每 5 秒刷新，正常关闭时标为已停止），登记只在它所属的进程确认已停止（记录标为已停止，或按数据库时钟 60 秒没有刷新）后才被清除；服务端启动时先清除这些登记，再恢复主持授权的交接。在同一个数据库上再启动一个服务端（哪怕它随后因端口被占用而启动失败）不会清掉仍在运行的服务端的登记。被接管的工作写不进去：接管先把登记标为作废，再收回它在卡上的写入凭证，最后才撤下登记；此后原服务端即使恢复，它的改卡（包括动作中经 `ctx.sheets.update` 改的其他卡）、掷骰和系统消息都会被拒绝（`409 TABLE_BUSY`），因为改卡要求卡上仍有这项工作的凭证，掷骰和消息要先在桌上以仍有效的登记接受。服务端关停时先停止接受新的操作，等已登记的操作结束（最多 30 秒），才把自己标为已停止；到时仍未结束的，记录保持不变，由其他服务端在 60 秒没有刷新后接管。登记由本进程中仍在执行的工作持有；登记或撤下登记时数据库出错而留下的登记（工作其实已经结束），在下一次结束、退出或交接等待时由本进程按操作核对后清除，不必重启。卡主改自己的卡不需要登记。

**推送：**`sheet:changed {sheetId,module,version}` 发给卡主本人的连接（自动加入），以及卡所在、未结束的桌的频道（玩家的卡和 NPC 都是）；不含数值，收到后重新读取。

**NPC**（契约 1.15.0，能力 `sheets.npc-seats-v1`）。主持人可以把自己的卡作为 NPC 放到自己主持、尚未结束的桌上：只能是本人的、声明里 `hostSeat` 为 true 的那种卡（否则 `400 TABLE_NPC_INVALID`），只有主持人可以（`403 TABLE_HOST_REQUIRED`），桌已结束 `409 TABLE_STATUS`，每张桌最多 50 张（`409 TABLE_NPC_LIMIT`）。已经是这张桌的 NPC 时原样返回，桌结束后也是（拿下一张不在桌上的同样原样返回）。同一张卡可以同时坐在几张桌上，但在一张桌上只坐一处：玩家带来的卡不能再放成 NPC，带着已作为 NPC 坐在桌上的卡（例如以前主持时放的）也不能报名，都是 `409 TABLE_SHEET_SEATED`。`Table.npcs` 按放上的顺序列出 `{sheetId, owner}`（`owner` 是放它的人，也就是卡主）。NPC 的字段按 `see` 过滤，和玩家的卡一样：能读这张桌的人看到 `table` 字段，能看秘密的人看到全部。主持人可以改它的 `host`、`both` 字段，执行 `run` 为 `host` 或 `both` 的动作；卡主在主持这张桌时也能执行 `owner` 动作（`call.role` 为 `owner`，`call.seat` 为 `npc`）。换主持人后，新主持人以主持人身份处理它，原卡主不再主持这张桌，也就不能再在桌上执行或修改它的主持人字段。任一主持人都可以把 NPC 拿下（对它进行中的修改和动作先完成，最多约 10 秒，否则 `409 TABLE_BUSY`），卡本身仍属于卡主。结束时 NPC 留在 `Table.npcs` 里，作为记录。

**结束时留下的卡**（契约 1.15.0，能力 `sheets.snapshots-v1`）。桌结束时（已经接受的修改和动作都完成之后），规则模块把桌上的每张卡（玩家的和 NPC）按当时的样子留一份：存储值、计算值、名称、版本。已经结束的桌的 `GET /tables/:id/sheets` 把这些副本给结束时这张桌的主持人：主持它的平台 GM、持授权的临时主持人、多 GM 模式下发起它的玩家。副本的 `snapshot` 为 `{tableId, takenAt}`，`editable` 和 `tables` 为空，字段按主持人能看的 `see` 过滤；之后对卡的修改不影响它。其他能读这张桌的人（玩家、旁观的平台 GM、换主持人前的原主持人）得到空列表，不能读这张桌的人仍是 `403 TABLE_READ_FORBIDDEN`。1.15.0 之前结束的桌没有副本，对所有人都返回空列表。留卡在结束的写入之后立即进行；如果那一刻数据库出错或服务端停机，下一次读取这张桌的卡或服务端下次启动时补上，那时卡若已被卡主改过，副本就是改过之后的样子（这种情况很少，见 docs/sheet-migration.md）。读取时补留又失败，返回 `503 SHEET_UNAVAILABLE`（稍后重试），而不是缺了副本的列表。已经留下的副本不会被再次写入。

**1.15.0 的变化**（对客户端）：除了上面新增的字段、接口和能力，有三处行为不同：已结束的桌对结束时的主持人返回留下的副本（以前是空列表）；已不再安装的模块的卡 `GET /sheets/:id` 返回 `404 SHEET_NOT_FOUND`（以前是 `503 SHEET_UNAVAILABLE`；已安装但未运行的模块仍是 503）；`POST /sheets` 的 `operationId` 在每个模块内各自唯一（以前在所有模块间唯一，不同模块用同一编号会冲突）。

## 角色卡

[公司与迁移说明](../../docs/ta-branches.zh-CN.md)。加入公司后按 `(branchId, ownerId)` 保证每人每公司一张卡。登录后先读取 `GET /ta/branches`，在三角机构业务请求中携带 `X-TA-Branch`。总经理按需创建自己的卡。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/ta/characters/me` | 玩家自己的卡 |
| PATCH | `/ta/characters/me` | 玩家修改自己的身份、ARC、故事、能力、关系等 |
| POST | `/ta/characters/me/qa/spend` | 仅减少当前 QA，记录理由，支持 `operationId` 幂等重试 |
| GET | `/ta/gm/characters` | GM 全部玩家档案书架 |
| GET/PATCH | `/ta/gm/characters/:id` | GM 查看／修改指定卡 |

PATCH 包含当前 `version`。版本过期返回 409，避免覆盖并发修改。服务端不接收任意字段或 `$` 更新操作。

卡含 `name,codename,pronouns,agencyTitle,agencyStanding,mvpCount,probationCount,anomaly,reality,competency,portraitMediaId,appearance,notes,commendations,demerits,additionalBurnout,qualities,realityTrigger,burnoutRelease,primeDirective,sanctionedBehaviors,abilities,requisitions,relationships,workLife,customTracks,customCounters,onboarding,unlockedCodes`。

### 选定异常共鸣后自动填入初始能力

`GET /ta/catalog` 的 `anomalies[].abilities[]` 新增 `template`：包含 `name,trigger,quality,onSuccess,onFailure,extraCondition,extraEffect,sourceReference,practiced,question,answers`。正文仅来自锁定提交的 TA.038–TA.046，共 9 种异常、27 项初始能力；不包含答案代码对应的 Playwall 正文。答案初始进度为 0，格数按原文保存（例如成长“眼睛”的 R7 为 1 格）。

创建时选择异常，Web 立即创建三份带独立 UUID 的能力卡，可编辑后保存。API 调用只提交 `{version,anomaly}` 也会自动创建对应三项完整能力；空能力的旧卡在保存时可补入。正常保存已有能力时保留内容、ID、练习与问答进度，不无条件重建。

切换已有能力的异常时，Web 先确认替换列表；API 须同时明确提交 `abilities`，否则返回 `409 ANOMALY_ABILITIES_REQUIRED`。提交 `abilities:[]` 会生成所选异常的标准三项能力，提交非空列表则保留已确认的自定义内容。未知异常 ID 返回 400；过期版本不落库。更换异常不自动调整 QA、轨道、文档权限或其他角色字段。

- `qualities` 九项英文 ID 各含 `{current,max}`，通常 `0 ≤ current ≤ max ≤ 9`。
- `workLife` 三轨各 30 个 `empty|marked|struck`。
- `abilities` 含 `id,name,trigger,quality,onSuccess,onFailure,extraCondition?,extraEffect,sourceReference?,practiced,question?,answers?`。答案含 `text,code,progress,capacity`。
- `relationships` 含 `id,name,playedBy,description,connection,networked,bonus,active`。
- `customTracks` 含 `id,name,capacity,value`；四个小计数器可用 `customCounters[{id?,name,max,value}]`。

玩家不能通过档案 PATCH 直接改嘉奖、处分、额外力竭、职级、信誉、评优次数、三轨和解锁代码。三轨须使用下述专用标记接口。QA 仅在初始全零时允许玩家一次分配总计 9，后续预算由 GM 管理。玩家消耗接口 `{quality,amount,reason,operationId?}` 返回 `{operationId,character,alreadyApplied}`。

### 幕间时间、轨道成长与特许

- 角色新增 `timeBudget`（当前可花额度，旧卡默认为 0）、`timeSpent`（已花普通生涯时间）、`growthEvents`（普通／奖励成长及实际划格历史）。不重写旧卡的轨道或原有授权。
- GM `POST /ta/gm/characters/:id/work-life/time`：`{version,availableTime,operationId}`。将当前可花额度设为 `availableTime`，须满足 `timeSpent + availableTime ≤ 30`。
- 员工 `POST /ta/characters/me/work-life/mark`：`{version,track,position,operationId}`。`track` 为 `competency|reality|anomaly`；`position` 为 1–30，只能是所选轨道首个 `empty`。原子扣 1 额度、标记该格、划去另两轨最后的 `empty`，解锁标中代码。不覆盖已标／已划格。额度不足、跳格或过期版本返回 409。
- 两接口返回更新后的角色，`operationId` 支持重试。员工不能撤销轨道；GM 档案编辑仍保留管理层纠错入口。
- GM 档案 PATCH 的 `unlockedCodes` 同时用于**特许**：指定有效代码即可阅读，无需标记。`GET /ta/documents` 的 `documents[].access` 区分 `initial|track|privilege`。文档阅读本身不自动授予能力或执行退休。

### 偷看（本桌规则）

`GET /ta/documents` 另返回仅含 Playwall 代码的 `peekableCodes`、该员工的 `peekCount` 与 `nextPeek`（兼容字段，客户端不提前展示累计次数或处罚预览）。未解锁标题和正文不会批量发布。

员工点击尝试偷看后 `POST /ta/documents/:code/peek`：`{operationId,expectedCount}`。返回正文及 `accessMode:'peek'`、`penalty:{count,commendations,demerits,message}`。所有代码共用员工累计次数；重复打开同一未解锁代码也是新一次偷看。首次谴责，第二次警告并扣 1 嘉奖，第三次起加处分 `2^(count-3)`。次数与奖惩在同一角色更新中原子写入。已授权代码不计罚，缺失文档不计罚；相同请求重试不重复计罚，编号不能跨文档复用。若 `expectedCount` 已变化，返回 409，要求重新确认；极端处分超过安全整数范围时拒绝继续扣账，交 GM 处理。

员工界面只在成功返回 `accessMode:'peek'` 后弹出此次通知：第一次谴责；第二次告知扣除 1 点嘉奖，并警告“禁止再次偷看，否则会有恐怖的事情发生”；第三次及以后统一使用“由于你的偷看行为，经机构研究决定，对你进行 N 次处分。”，N 为本次实际处分数。不在通知中透露累计次数或后续翻倍规律。已授权读取没有 `penalty`，不触发处罚弹框。

偷看不修改 `unlockedCodes`，常规 GET 仍锁定；只返回所选代码的 Playwall 片段，不开放 GM 手册或任务准备。原书警告、谴责与遮挡原样保留。指数处罚来自用户本桌裁定，不是规则书统一条文。

## 任务与报告

任务字段 `id,code,name,type,scheduledAt,summary,capacity,participantIds,participants,createdBy,hostIds,status,roomId,chaos,createdAt,updatedAt`。`hostIds` 是本任务的总经理：创建者，或经授权接手的人。下文的“GM”指本任务的总经理。本任务总经理和从未参加过本任务的平台 GM 的响应另有 `gmNotes`、混沌池；普通响应及广播不含这些字段，也不含他人报告。

类型：`retrieval|cleanup|disruption`。状态：`published → active → awaiting_reports → completed`。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET/POST | `/ta/missions` | 任务栏／平台 GM 或持“发起一张”授权的人发布任务，发布者成为总经理 |
| GET/PATCH | `/ta/missions/:id` | 详情／GM 修改未开始任务 |
| POST | `/ta/missions/:id/join` | 玩家原子领取，容量与状态在同次数据库更新校验 |
| POST | `/ta/missions/:id/leave` | 开始前退出 |
| POST | `/ta/missions/:id/start` | GM 开始，唯一外勤房间 ID 为任务 ID，重复开始幂等 |
| POST | `/ta/missions/:id/complete` | GM 结束外勤并关闭聊天写入 |
| GET | `/ta/missions/:id/reports` | 玩家仅自己的报告数组，GM 查看全员 |
| PUT | `/ta/missions/:id/reports/me` | 每名参与者提交／改写一份报告 |
| PATCH | `/ta/missions/:id/reports/:playerId/review` | GM `{status:'approved'|'changes_requested',note?}` |
| POST | `/ta/missions/:id/finalize` | GM 锁定共同结果及报告质量，统一结算；临时总经理提交时返回 `202`，待平台 GM 确认 |
| POST | `/ta/missions/:id/settlement/approve` | 平台 GM 确认临时总经理提交的结算，发奖并归档，重试不重复发奖 |
| POST | `/ta/missions/:id/settlement/reject` | 平台 GM 退回结算 `{note}`，主持人修改后可重新提交 |

报告请求含 `outcome:captured|neutralized|escaped|other,alias,behavior,focus,domain,reportedChaos,looseEnds,objectives:string[],narrative`，可另提交 `otherOutcome`、`looseEndEntries: {name,count,notes}[]` 和 `objectiveEntries: {objective,reward,agent}[]`。

`reportedChaos` 为特工自行核算的非负整数。外勤结束时，服务端保存当时的实际混沌值 `chaosAtEnd` 供 GM 核对。GM 可通过 `additionalAwards` 核定个别处分。已有报告可能缺少 `reportedChaos`，早期已归档任务也可能缺少结束快照。返回另含 `id,missionId,playerId,playerName,reviewStatus,reviewNote,submittedAt,reviewedAt?`。重新提交会撤销先前通过状态。报告嵌入任务，以玩家 ID 为键，每人天然只有一份。

所有报告均审核通过后，GM 提交：

```json
{
  "outcome": "captured",
  "reportQuality": "exemplary",
  "finalGrade": "AAA",
  "looseEnds": 0,
  "additionalAwards": []
}
```

`reportQuality` 为 `exemplary|complete|incomplete`，分别每人 +6／+3／0；收容每人 +3 嘉奖，中和无额外，逃脱每人 +3 处分。每人各交一份报告不意味着把该奖金重复发给全组。`additionalAwards` 可按 `{playerId,commendations,demerits,growth?:{competency?:number,reality?:number,anomaly?:number}}` 记录个别调整。成长格数各为 0–30，只顺序标记目标轨空格，不划其他轨，不消耗 `timeBudget`／`timeSpent`；空间不足返回 409，不静默丢失奖励。奖励收益选择仍由 GM 核定。

临时总经理（不是平台 GM 的主持人）提交的结算会永久改动其他玩家的角色卡，所以只锁定方案、不发奖：返回 `202`，任务仍为 `awaiting_reports`，`settlementApproval` 为 `{status:"pending",submittedBy,submittedAt,plan}`。平台 GM 确认后才按同样的方式发奖归档（成长记录的操作人为确认的平台 GM）；退回时方案清除，`settlementReview` 记录理由，报告重新开放修改。工作台为平台 GM 列出 `tasks.approvals`。

报告写入与结算计划通过同一 Mongo 文档及 `reportRevision` CAS 互斥。锁定后不可修改报告；逐玩家奖惩和成长在同一次角色更新中用 `settledMissionIds` 原子去重，服务中断后重试可续做。QA 在结算后恢复至上限；混沌池归零。MVP／观察期和复杂成长的具体收益仍由 GM 核定，不把未核实规则静默自动化。

## 外勤、实时消息与媒体

`GET /ta/rooms/:id` 返回 `{id,mission,participants,rollCount}`，仅参与者和 GM 可读。外勤中的员工还能读取本人 `qaRemaining`（素质 ID 到剩余点数的映射）。任务和房间的 `chaos`、`chaosAtEnd` 仅通过 GM 的鉴权 HTTP 请求返回。已结束任务可读历史，不可继续发消息或掷骰。

- `GET /ta/rooms/:id/messages?before=<cursor>&limit=50` 返回 `{items,cursor}`；items 按时间升序，cursor 用于加载更早消息。
- `POST /ta/rooms/:id/messages`：`{kind:'text',text}` 或 `{kind:'image',mediaId,text?}`。
- `POST /ta/rooms/:id/rolls`：`{purpose:'ability'|'ask_the_agency'|'direct_conflict',abilityId?,quality?,label?,additionalBurnout?}`。异常能力用途须提供本人的 `abilityId` 与非空 `label`（如何使用、想达成什么，最多 200 字）；服务端从当前角色卡核定能力和素质。可附 `quality` 检测打开表单后素质是否变化，不符返回 409。现实改写请求须提供 `quality`；直接冲突不使用素质，不需 `abilityId`。
- `POST /ta/rooms/:id/rolls/:rollId/adjust` 接收 `{dieIndex}`（从顶部顺时针，0–5），只允许掷骰特工在外勤中花 1 点相关素质 QA 将本人一枚非 3 的普通骰改为 3。同一骰位重复提交只返回已确认结果。
- `PATCH /ta/rooms/:id/chaos`：GM `{value,reason}`，系统消息公开变动量与理由。员工读取和导出的早期调整记录会隐藏当时的池总额。
- `GET /ta/rooms/:id/export?format=txt|json`：流式导出所有历史，包括每次掷骰原始骰面、结果、发送者与时间；图片导出媒体 ID，不生成公开图片链接。

骰子用服务端 `crypto.randomInt`，客户端不能提交骰面。记录含 `dice,threes,effectiveThrees,chaos,triscendence,success,burnout,purpose,quality,label,resolution`。新异常能力记录另存当时的 `abilityId,abilityName,abilitySourceReference?`，使用角色卡已有能力，包括后续获得或定制的能力，不从初始目录替代员工能力列表。未知／他人／重复编号的能力不允许掷骰，未填写有效素质的能力须先完善。GM 没有个人员工卡，不能以该用途冒用员工能力。

能力名称、素质和用途是掷骰快照，之后修改角色卡不会改写旧记录；文本和 JSON 导出均保留。历史记录可能没有能力字段，仍可查看和按原记录素质改骰。改骰追加 `adjustedDice` 和 `adjustments: {dieIndex,from,to,chaosDelta,at}[]`，保留原始 `dice` 及能力快照。有效 3 与混沌按调整后的骰面及原掷骰的力竭重算，天然升华仍由原始骰面判定。混沌差额计入任务池，若已支出的混沌导致无法回减，则交由 GM 裁定。直接冲突仅记录本轮计数。其他骰面调整及特殊能力覆盖由 GM 裁定。

异常能力记录另含 `extraThrees = max(0,effectiveThrees-1)`、`abilityExtraCondition` 与 `abilityExtraEffect`。前者按扣除力竭后的有效 3 计算，QA 修改后同步重算；后两者保存掷骰时角色卡上的额外效果条件与全文，不随之后改卡变化。现实改写请求与直接冲突的 `extraThrees` 为 0，不套用能力奖励。Web 区分展示“每个额外的 3”“每第三个 3”“六个或以上”等原有条件，不自动把数量兑换成奖励，也未记录效果花费。旧记录缺少这些字段时，Web 可计算数量并提示查阅能力档案，不用当前能力内容改写历史。文本与 JSON 导出均保留额外效果及数量（旧 JSON 记录可能缺少新增字段）。

媒体：`POST /ta/media?purpose=portrait` 或 `?purpose=chat&roomId=<id>`，multipart 的文件字段名 `file`。GM 代上传立绘可加 `ownerId`。仅接受 PNG、JPEG、WebP、GIF，最大 8MB，校验文件签名字节并拒绝 SVG。返回 `{id,mimeType,size,url}`。读取 `GET /ta/media/:id` 必须 Bearer 鉴权；图片响应 `private,no-store`，不会生成未鉴权静态路径。

Socket.IO 默认根命名空间和 `/socket.io` 路径。连接：`auth:{token}`。客户端事件 `room:join({roomId},ack)`、`room:leave({roomId})`；join 回 `{ok,error?}`。服务端事件包括 `message:created(Message)`、`message:updated(Message)`（已确认的 QA 改骰）、`mission:updated(Mission)`（仅向已加入该外勤房间的连接发送，省略混沌池总额和结束快照），以及只发给本人的 `notification:created(Notification)`（见[新消息通知](#新消息通知)）。消息先落库再广播。重连应重新获取历史，按消息 ID 和改骰记录长度合并。

按桌推送（契约 1.9.0，能力 `tables.push-v1`）：任何规则模块的桌（包括通用桌）都可用 `table:join({tableId},ack)`／`table:leave({tableId})` 加入或离开推送频道。接纳该桌的主持人、玩家，以及模块允许时的旁观者（既不主持也不参加的平台 GM；CoC7 允许，通用桌模块默认允许，三角机构不允许）；错误码 `INVALID_TABLE`、`SESSION_EXPIRED`、`TABLE_NOT_FOUND`、`TABLE_UNAVAILABLE`、`TABLE_FORBIDDEN`、`TABLE_JOIN_SUPERSEDED`（加入核对完成前同一连接又对这张桌发出加入或离开，以后者为准）。模块推送时为每个事件指定受众：全桌、能读秘密的人（主持人和从未在本桌当过玩家的平台 GM；当过玩家的人，包括已退出的平台 GM，永远收不到），或指定账号。受众在发送时按当前权限判断，已不在桌上的连接会被移出频道。三角机构暂不使用桌频道，任务房间的 `room:join` 与上述事件不变。

## 工作台聚合

`GET /api/v1/dashboard` 要求登录，以当前会话身份生成响应；不接受切换用户或提升身份的参数。响应头为 `Cache-Control: private, no-store`，适用于 Web 与后续桌面端。该接口只读，不确认公告、不将邮件标为已读、不消耗幕间时间。

响应 `data`：

- `role`：`player | gm`；`generatedAt`：ISO 时间。
- `stats`：精确计数，不受任何预览条数或既有任务列表 200 条上限影响。
- `missions: { active, upcoming, available }`：每组最多 5 个任务摘要，按任务时间、ID 升序。员工的 active/upcoming 仅包括本人参加且分别为 active/published 的任务；available 是尚未参加、未满员的 published 任务（即使预定时间已过仍可领取，与任务栏行为一致）。GM active/upcoming 包括全部相应任务，available 数组为空。
- `tasks: { reports, reviews, settlements }`：每组最多 5 条。员工 reports 只列本人的未交／退回报告；GM reviews 仅列 submitted 报告并按提交时间升序，settlements 仅列参与人数大于零且全员 approved 的 awaiting_reports 任务。员工 reviews/settlements、GM reports 为空。
- `character`：员工本人角色摘要；GM 为 null。
- `mail: { unreadCount, items }`：仅本人的未读收件箱，最多 5 条最新主题摘要。GM 同样无权旁观其他员工的私信。
- `announcements: { pendingCount, items }`：pendingCount 为本人尚未确认的重要公告数（GM 为 0），items 为重要优先、时间倒序的最多 5 条公告摘要。普通公告不需要确认。

计数口径：

| stats 字段 | 员工 | 总经理 |
| --- | --- | --- |
| activeMissions | 本人正在外勤的任务 | 全部正在外勤的任务 |
| upcomingMissions | 本人已领取、尚未开始的任务 | 全部尚未开始的任务 |
| availableMissions | 尚未领取且未满员的公开任务 | 全部尚未开始的任务 |
| pendingReports | 本人未交或被退回的报告 | 全部参与者未交或被退回的报告 |
| reportsInReview | 本人已交或已通过的报告，任务仍待结算 | 全部已交或已通过的报告，任务仍待结算 |
| pendingReviews | 0 | 待 GM 审阅的 submitted 报告 |
| readySettlements | 0 | 全员报告已通过的任务 |
| awaitingReportsMissions | 本人参与、等待报告／结算的任务 | 全部等待报告／结算的任务 |
| totalMissions | 本人参与的全部任务 | 全部任务 |
| employeeCount | 0 | 本公司员工数 |
| unreadMail | 本人未读邮件 | 本人未读邮件 |
| pendingAnnouncements | 本人未确认的重要公告 | 0 |

`MissionPreview` 字段：`id, code, name, type, scheduledAt, status, capacity, participantCount, roomId, joined`。不包含总经理备注、混沌池、参与者 ID、报告正文或结算内部计划。

`ReportTask`：`{ mission: MissionPreview, status: 'missing' | 'changes_requested', reviewNote }`。`ReviewTask`：`{ mission: MissionPreview, playerId, playerName, submittedAt }`。

`CharacterSummary` 字段：`id, name, codename, agencyTitle, agencyStanding, anomaly, reality, competency, anomalyName, realityName, competencyName, commendations, demerits, timeRemaining, qaCurrent, qaMax, needsSetup`。ARC 显示名来自公开目录；timeRemaining 是非负的可花幕间时间余额；QA 是九项素质当前值及上限之和；needsSetup 表示尚未填写完整 ARC 或尚无初始 QA，并非规则书意义上的自动建卡审核。没有角色卡时为 null，不在此读取动作中创建角色。

`MailPreview`：`{ id, subject, sender: { id, displayName, role }, createdAt }`，不含正文和收件人清单。`AnnouncementPreview`：`{ id, title, level, createdAt, acknowledged }`，不含正文；acknowledged 只对员工的重要公告有业务意义。


## 档案与外勤规则速查

- `GET /ta/archives?q=&category=&offset=&limit=`：目录及模糊搜索。q 最多100字符，offset默认0，limit默认20、最多50。返回 `{ items, total, offset, limit, categories, source }`；分类的 `{id,label,count}` 基于同一查询在当前账号可读范围内统计，未选择分类时列全部，选择分类后total为该分类命中数。
- `GET /ta/archives/search?q=&category=&limit=`：外勤速查，最多20项，每篇返回最匹配的正文段落。响应 `{items,total,query,limit}`，item在目录摘要之外有 `heading,excerpt,matchedTerms`。空查询返回可读目录的首段，搜索支持标题／正文、分词词序、标题拼音／首字母、标题短查询1至2字编辑距离，以及术语表旧译别名。
- `GET /ta/archives/:id`：读取完整正文。仅接受 YQ.xxx、TA.xxx 或 VAULT.xxx 来源编号；不存在与未授权都返回404。

目录摘要字段：`id,title,category,categoryLabel,path,source,visibility,code,recommendedAfterFirstMission`，查询时增加 `excerpt`。source为yuque或legacy，visibility为public、authorized、gm；目录不返回正文。

详情增加 `markdown,headings,sourceInfo`。sourceInfo含 `title,url,capturedAt,sha256,sourceId`；旧译另有sourceCommit，正文与出处分别保留，绝不将旧译引用标为新译。

分类：rules基础规则、preparation游戏准备、anomalies异常、realities现实身份、competencies职能、supplies补给、gm GM信息、playwall受限文档、missions任务模组、print可打印文档、legacy补充资料·旧译。

权限严格先于检索、摘要和计数：员工可读语雀公开档案及本人当前已授权代码的语雀受限文档；若某代码尚无语雀译稿，可读对应旧译受限片段，已有语雀同代码时不重复展示旧译。其余旧译正文仅供GM；GM可读全部语雀译本及旧译完整TA／VAULT来源单元。客户端scope、role参数不能改变身份。首次游戏后建议阅读只作说明，不增加硬锁。打印资料默认管理层范围，可由采集目录的明确visibility覆盖。原有个人文档、特许和偷看接口保持权限与奖惩行为；个人文档及偷看正文优先返回语雀同代码译稿，sourceCommit为null且提供sourceInfo真实来源，无语雀译稿时保留原固定提交与TA来源片段。

启动时验证语雀逐篇markdown哈希及旧译固定提交／整书哈希；尚未导入的语雀正文暂跳过，不以旧译冒充。接口使用private no-store和Vary:Authorization，不向Web公开原始来源目录或搜索索引。

## 公开契约与兼容性

完整字段、媒体类型和事件扩展见 [OpenAPI 快照](../../contracts/openapi-v1.json)；版本协商使用公开 `GET /api/v1/protocol`。维护要求见[中英兼容约定](../../docs/api-compatibility.zh-CN.md)。桌面程序不使用私有业务通道。

原生与第三方客户端可使用公开离线快照：见 [中文接口说明](../../docs/offline-snapshots.zh-CN.md) / [English](../../docs/offline-snapshots.md)。协议版本 1.1.0，最低客户端仍为 1.0.0。
