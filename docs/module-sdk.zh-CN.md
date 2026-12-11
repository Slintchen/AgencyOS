# 模块 SDK（`@agencyos/module-sdk`）

[English](module-sdk.md) | **简体中文**

**当前 SDK 版本**：`0.3.0` · **平台公开契约**：`1.18.0` · **文档索引**：[文档总览](README.zh-CN.md)

AgencyOS 通过模块 SDK 将规则模块接入平台：平台负责账号、会话、通用桌生命周期、桌内聊天、掷骰记录、规则书阅读器、共享线索板、主持授权与实时推送；规则模块只关注自身规则、角色卡结构、检定语义与扩展接口。

完整可运行参考实现见 [`examples/modules/dice-chat`](../examples/modules/dice-chat/README.zh-CN.md)。

---

## 1. 快速开始

### 1.1 导入方式

规则模块**只能**通过 `@agencyos/module-sdk` 导入平台类型与辅助工具，不得直接导入服务端内部文件：

```ts
import { ApiError, defineModule, detectImage, obj, str } from "@agencyos/module-sdk";
import type { GenericTable, ModuleContext } from "@agencyos/module-sdk";
```

> 在本仓库内，`@agencyos/module-sdk`（位于 [`packages/module-sdk`](../packages/module-sdk/README.zh-CN.md)）转发到服务端 SDK；服务端使用 `tsx` 运行时通过 `tsconfig.json` 的 `paths` 映射到源码，生产构建后转发到 `apps/server/dist/sdk/`。

### 1.2 最小可运行模块

模块文件应可直接被 Node.js 22+ 原生剥离类型运行（类型导入使用 `import type`，避免 `enum`、参数属性等需编译语法），或发布为标准 ESM JavaScript：

```ts
import { defineModule } from "@agencyos/module-sdk";

export default defineModule({
  id: "my-rules",
  name: "我的规则模块",
  version: "0.1.0",
  sdk: "0.3.0",
  routePrefixes: ["/my-rules"],
  capabilities: ["my-rules"],
  tables: {
    openHosting: true,
    peerHosting: true,
    generic: {
      kind: "session",
      async started(ctx, table) {
        await ctx.chat.system(table.id, "冒险开始！");
      },
    },
  },
  dice: { freeRolls: true },
  async register(ctx) {
    return { chat: ctx.chat };
  },
});
```

### 1.3 安装与排查加载状态

在服务端 `.env` 中配置 `AGENCY_MODULES`（逗号分隔，路径相对平台根目录，也支持已安装的包名）并重启服务端：

```ini
AGENCY_MODULES=./examples/modules/dice-chat/index.ts
```

启动后调用 `GET /api/v1/modules` 查看每个模块的状态：

- `running`：加载并初始化成功，模块能力已合入 `GET /api/v1/protocol`，接口契约已合入 `GET /api/v1/openapi.json`。
- `refused`：启动时被拒绝，附带明确拒绝码：
  - `MODULE_LOAD_FAILED`：入口文件无法导入，或未默认导出合法清单。
  - `MODULE_INVALID`：清单字段不合法（如 `id`、`version`、路径前缀、角色卡声明格式错误）。
  - `MODULE_SDK_UNSUPPORTED`：模块声明的 `sdk` 版本与当前服务端 SDK 不兼容。
  - `MODULE_CONFLICT`：`id`、路由前缀或能力标识与平台或其他已安装模块冲突。

> **安全边界提示**：规则模块在服务端进程内运行，拥有与平台服务端相同的权限，平台不提供进程沙箱隔离。**请仅安装你完全信任的模块。**

---

## 2. 模块清单（`ModuleManifest`）

使用 `defineModule(manifest)` 声明模块清单，自动推导 `register` 返回的 `Instance` 类型并透传给各生命周期钩子。

| 字段 | 必需 | 说明 |
| --- | --- | --- |
| `id` | 是 | 稳定唯一标识（小写字母、数字与 `-`）。用于命名桌、授权、掷骰记录、限流桶及集合前缀。 |
| `name` | 是 | 显示名称（用于错误提示与大厅卡片兜底）。 |
| `version` | 是 | 模块自身语义化版本号（如 `"0.5.0"`）。 |
| `sdk` | 是 | 编写时对应的 SDK 版本（当前为 `"0.3.0"`）。见[版本兼容规则](#8-sdk-版本与安全边界)。 |
| `routePrefixes` | 是 | 挂载在 `/api/v1` 下的路由前缀列表，第三方模块应仅使用 `["/{id}"]`。不得占用平台保留前缀。 |
| `capabilities` | 是 | 模块安装后暴露到 `GET /api/v1/protocol` 的能力标识列表，命名应以 `{id}` 或 `{id}.…` 开头。 |
| `tables` | 是 | 桌能力配置：`openHosting`（支持部署级多 GM 模式）、`peerHosting?`（GM 与玩家平级建桌，建桌者为桌级 GM）、`generic?`（接入平台通用桌流程）。 |
| `dice` | 是 | 掷骰配置：`{ freeRolls: boolean }`，决定玩家能否在已开始的桌上通过 `/api/v1/dice/rolls` 自由掷骰。 |
| `card` | 否 | 模块大厅卡片外观（材质、封面图、图标与强调色）。详见[第 3 节](#3-模块大厅卡片外观card)。 |
| `sheets` | 否 | 声明式角色卡定义（格式 `1`）。详见[第 5 节](#5-声明式角色卡sdk-030)。 |
| `client` | 否 | `{ web?: string }`：官方 Web 客户端专属入口路径；未提供且使用通用桌时，自动使用平台通用桌界面。 |
| `readyHeader` | 否 | `GET /api/v1/health` 报告就绪状态的响应头名称，默认 `X-Agency-{id}-Ready`。 |
| `contract` | 否 | `() => Promise<ModuleContract>`：向运行时 `GET /api/v1/openapi.json` 注册模块的路由、请求/响应模型、离线快照结构与实时事件。 |
| `register` | 是 | `(ctx: ModuleContext) => Promise<Instance>`：挂载路由、注册服务并返回模块实例。若失败，该模块路由返回 `503`，不影响平台其他模块运行。 |
| `offline` | 否 | `(instance, user) => Promise<OfflineResource[]>`：提供 `GET /api/v1/offline/snapshot?module={id}` 的只读离线快照。 |
| `realtime` | 否 | `{ roomAccess?, spectators? }`：自定义 Socket.IO 房间准入检查；`spectators: true` 允许非参与者的平台 GM 旁观本模块桌频道。 |
| `signedIn` | 否 | `(instance, user) => Promise<void>`：每次注册或登录后触发（失败仅记日志，不阻塞登录）。 |

---

## 3. 模块大厅卡片外观（`card`）

无论用户切换哪种[平台主题](themes.zh-CN.md)，大厅里的模块卡片始终保持其所属规则模块声明的外观：

```ts
card: {
  material: "pixel",
  coverUrl: "https://example.org/my-module/cover.webp",
  iconUrl: "/module-cards/my-module/icon.png",
  accent: "#237A67",
}
```

| 字段 | 可选值 / 格式 | 说明 |
| --- | --- | --- |
| `material` | `"ceramic"` \| `"enamel"` \| `"paper"` \| `"pixel"` | 卡片材质框架：`ceramic` 斜切拼板、`enamel` 机构档案白纸（墨线圆角 + 左侧强调色页边）、`paper` 旧羊皮纸、`pixel` 通用团像素桌卡。 |
| `coverUrl` | `https://…` 或 `/module-cards/…` | 满幅背景纹理图（支持 `.avif` / `.gif` / `.jpg` / `.jpeg` / `.png` / `.svg` / `.webp`，最长 2048 字符）。 |
| `iconUrl` | `https://…` 或 `/module-cards/…` | 卡片标题旁的小图标。 |
| `accent` | `#RRGGBB` | 主按钮强调色（`enamel` 材质同时用于左侧页边与标题）。 |

- 本仓库静态卡片素材放置在 `apps/web/public/module-cards/`，对应路径 `/module-cards/…`。
- 若未声明、字段非法或图片加载失败，大厅会自动回退到默认卡面，**绝不会阻止模块启动**。

---

## 4. 通用桌流程（`tables.generic`）

配置 `tables.generic` 后，模块无需自己维护桌表与房间状态，平台直接提供完整通用桌能力：

- **自动获得的平台能力**：建桌/招募/加入/退出/开始/结束（`/api/v1/tables`）、桌内聊天（`tables.chat-v1`）、掷骰记录（`dice.v1`）、**桌内规则书 PDF/Markdown 阅读器与 100 MB/桌配额**（`tables.rulebooks-v1`）、**多人实时共享线索板**（`tables.board-v1`）、以及结团只读角色卡快照（`sheets.snapshots-v1`）。
- **可挂载的三个钩子**：
  - `join(instance, table, user, sheet)`：玩家报名加入招募中的桌前触发，抛 `ApiError` 即可拒绝（如满员）。平台采用乐观锁，仅当桌状态未变化时写入，否则重跑钩子，天然防止并发超员。
  - `started(instance, table)`：主持人开桌后按序、至多一次调用（跨重启可恢复）。
  - `ended(instance, table)`：主持人结团后按序、至多一次调用（保证在 `started` 之后）。
- **可选字段 `kind`**：桌在客户端里的类型标识（如 `"session"`、`"adventure"`，小写字母/数字/连字符，最多 32 字符，默认 `"table"`）。

> **重要**：使用通用桌流程时，不要调用 `ctx.tables.registerModule()`；查询桌列表或按 ID 反查桌请使用 `ctx.tables.involving(user, { limit? })` 与 `ctx.tables.find(user, ids)`，二者只返回仍然存在的桌，避免已删除桌的残留模块数据泄露到视图里。

---

## 5. 声明式角色卡（SDK `0.3.0`）

从 SDK `0.3.0` 起，角色卡归规则模块所有；平台通过统一的 `/api/v1/sheets` 与 `/api/v1/tables/{id}/sheets` 对外提供服务，使任何客户端都能用一套通用渲染器绘制任意模块的角色卡。

### 5.1 清单声明结构（`SheetDeclaration`，`sheetFormat = 1`）

- **字段类型（7 种存储类型 + 派生只读）**：`text`（可多行 `multiline`、`maxLength`）、`number`、`integer`（可设 `min` / `max`）、`choice`（枚举选项）、`boolean`、`resource`（`{ current, max }` 资源池）、`list`（结构化表格行，每行自带平台维护的 UUID `id`），以及 `computed: true`（由模块 `compute` 钩子实时推导，禁止客户端直接修改）。
- **可见性与编辑权限**：
  - `see`：`"table"`（卡主及同桌可见，默认）｜`"owner"`（仅卡主与桌内可看秘密的主持）｜`"hosts"`（仅可看秘密的主持）。
  - `edit`：`"owner"`（默认）｜`"host"`｜`"both"`｜`"none"`（仅模块通过 `ctx.sheets.update` 修改）。
- **上桌与 NPC 席位**：
  - `seat`：`"required"`｜`"optional"`｜`"none"`（每个模块至多一种卡可作为玩家上桌卡）。
  - `hostSeat: true`（SDK `0.3.0`）：允许主持人将自己名下的此类角色卡作为 **NPC** 入座自己主持的桌（`POST /api/v1/tables/{id}/sheets`）；动作钩子通过 `call.seat` 区分 `"player"` 与 `"npc"`。
- **卡面动作（`actions`）**：在卡面暴露按钮，点击后调用服务端 `run` 钩子，通过 `call.roll(expr, ...)` 发起服务端掷骰并记录进桌内历史、通过 `call.say(text)` 发布系统说明；结团时会等待进行中的动作完成。

### 5.2 存储实现与自定义 `SheetProvider`

- **默认实现**：声明 `sheets` 后无需额外代码，SDK 自动将角色卡保存在模块集合 `{id}Sheets`（结团只读副本保存在 `{id}SheetSnapshots`，两个集合名为 SDK 保留）。模块内可直接用 `ctx.sheets.get(id)` 与 `ctx.sheets.update(id, values, { version? })` 读写。
- **自定义实现**：在 `register` 中调用 `ctx.sheets.use(provider)`（通常基于默认实现局部覆写：`ctx.sheets.use({ ...ctx.sheets.provider, read })`）。自定义实现必须遵守平台约束：按查看者权限过滤字段、主持修改与动作必须在 `ctx.sheets.platform.withWork` 内执行并携带写栅栏令牌（`SheetFence`）。如需第二套独立角色卡存储，可使用 SDK 导出的 `createSheetStore`。
- **历史数据迁移**：从 SDK `0.2.x` 升级到 `0.3.0` 的平台角色卡迁移机制见 [角色卡迁移说明](sheet-migration.zh-CN.md)。

---

## 6. 运行时上下文服务（`ModuleContext`）

`register(ctx)` 接收的 `ctx` 提供以下服务（SDK `0.3.0` 起不再交出平台底层 MongoDB 集合）：

| 服务 | 主要能力 |
| --- | --- |
| `ctx.app` | 模块隔离边界内的 Fastify 实例：路由仅允许挂在 `routePrefixes` 下，请求钩子仅影响本模块请求，`onReady` 钩子在插件加载完成后运行。 |
| `ctx.storage` | 模块私有存储：`collection(name)` 与 `bucket(name)`（GridFS）。名称必须严格遵循 `{id}CapitalizedName`（如 `my-rulesCards`），防止与其他模块或平台集合冲突。 |
| `ctx.tables` | 桌访问与权限查询：`seats`、`access`、`accessMany`、`isHost`、`get`、`sync`、`refresh`；通用桌专用 `involving(user, { limit? })` 与 `find(user, ids)`；自管桌模块调用 `registerModule(adapter)`。 |
| `ctx.chat` | 通用桌系统消息：`ctx.chat.system(tableId, text, operationId?)` 向全桌发布系统消息并推送实时通知；传入幂等 `operationId`（UUID）可在失败重试时避免重复写入。 |
| `ctx.dice` | `const dice = ctx.dice.registerModule(adapter?)`（通用桌不传 `adapter`）。支持发起规则检定、原子写入带奖惩调整的掷骰（`recordWithAdjustments`）、以及查询玩家基础统计 `actorStats(actorId)`（仅返回 `{ totalRolls, lastRollAt }`，大成功/大失败由模块自行记录统计）。 |
| `ctx.sheets` | 角色卡读写与提供者：`get`、`update`、`provider`、`use`、`platform`。 |
| `ctx.grants` | 主持授权查询服务（只读查询，不暴露底层集合）。 |
| `ctx.accounts` | 账号只读查询：`find(ids)`、`get(id)`、`countPlayers()`、`players()`（永不返回邮箱或密码哈希）。 |
| `ctx.realtime` | Socket.IO 推送（至多一次送达）：`broadcast`、`toRoom`、`toTable(tableId, audience, event, payload)`。`audience` 支持 `"table"`、`"secrets"`（排除所有曾作为玩家参桌的人，含平台 GM）或 `{ users: string[] }`。推送的事件名必须以 `{id}:` 开头并在 `contract().events` 中声明。 |
| `ctx.mail` / `ctx.announcements` | 仪表盘未读邮件与公告摘要查询。 |
| `ctx.options` | `buildApp(options)` 传入的只读扩展配置（支持通过 TypeScript `interface ModuleOptions` 声明合并扩展）。 |

---

## 7. OpenAPI 契约与工具函数

### 7.1 声明公开契约（`contract`）

模块可在 `contract()` 中声明 `routes`、`schemas`、`requestSchemas`、`offline` 与 `events`。SDK 内置轻量 JSON Schema 构造器：

```ts
import { arr, bool, date, en, int, nullable, num, obj, ref, str, uuid } from "@agencyos/module-sdk";
```

- 声明后，运行中的服务端会自动将模块接口合并进 `GET /api/v1/openapi.json`，且在开启 `AGENCY_VALIDATE_CONTRACT=1` 时对全部响应执行契约校验。
- 所有写操作均应通过 `schema`（Zod）或 `requestBody`（OpenAPI 对象）明确声明请求体结构。

### 7.2 其他导出工具

| 导出 | 用途 |
| --- | --- |
| `ApiError(status, code, message)` | 抛出规范化业务错误，平台统一包装为 `{ error: { code, message } }`。 |
| `detectImage(buffer)` | 仅凭真实二进制文件头魔数识别 `image/png` / `image/jpeg` / `image/webp` / `image/gif`，不信任文件名或客户端声明的 MIME；非支持图片返回 `null`。 |
| `isPlatformGm(user)` | 判断账号是否为平台级 GM（注意桌级权限应使用 `ctx.tables` / `seat.of(user)`）。 |
| `hashPassword` / `verifyPassword` | 平台同款加盐 `scrypt` 密码哈希与校验（适用于私有桌密码等场景）。 |
| `publicDoc(doc)` | 将 MongoDB `_id` 转为对外 `id`。 |
| `facesOf(roll)` | 提取掷骰结果中各骰面原始点数数组，供模块规则判定使用。 |
| `sdkVersion` | 当前服务端 SDK 版本常量（`"0.3.0"`）。 |

---

## 8. SDK 版本与安全边界

- **版本匹配规则**：在 `1.0.0` 之前，次版本号（minor）变更可能引入不兼容改动，因此服务端仅加载主、次版本均一致且补丁版本不高于当前服务端的模块（例如当前 `0.3.0` 会拒绝所有 `0.2.x` 模块，返回 `MODULE_SDK_UNSUPPORTED`）。升级指南见 [角色卡迁移说明](sheet-migration.zh-CN.md)。
- **平台保留前缀**：`/auth`、`/health`、`/protocol`、`/openapi.json`、`/grants`、`/dice`、`/mail`、`/announcements`、`/notifications`、`/offline`、`/modules`、`/tables`、`/sheets` 归平台保留，任何模块不得占用。
- **集合命名隔离**：`ctx.storage` 强制要求集合与 GridFS 桶以 `{id}` 开头后接大写字母，且模块不得在聚合管道（`$lookup` / `$out` / `$merge`）中越界访问其他模块或平台集合。
- **上传与输入安全**：接收图片或富媒体上传的模块应结合 Fastify 路由级 `bodyLimit`、字节大小上限与 `detectImage(buffer)` 魔数校验（可参考 `examples/modules/dice-chat/index.ts` 的 5 MB 背景图魔数与结构校验实现）。
