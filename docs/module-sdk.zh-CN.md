# 模块 SDK（`@agencyos/module-sdk`）

[English](module-sdk.md) | **简体中文**

**当前 SDK 版本**：`0.3.17` · **平台公开契约**：`1.60.0` · **文档索引**：[文档总览](README.zh-CN.md)

AgencyOS 通过模块 SDK 将规则模块接入平台：平台负责账号、会话、通用桌生命周期、桌内聊天、掷骰记录、规则书阅读器、共享线索板、主持授权与实时推送；规则模块只关注自身规则、角色卡结构、检定语义与扩展接口。

这是**服务端规则 SDK**。只改外观请使用[主题 SDK](themes.zh-CN.md)；开发 Web、桌面或命令行客户端请使用[公开 API 接入教程](client-development.zh-CN.md)。

完整可运行参考实现见 [`examples/modules/dice-chat`](../examples/modules/dice-chat/README.zh-CN.md)。
一个安装包如何支持两套规则，见[角色卡声明示例](#rule-sets)。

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

将下例保存为 `examples/modules/my-rules.ts`。

上线时可直接使用目标 Node 运行时支持的类型剥离语法（类型导入用 `import type`，避免 `enum`、参数属性等需编译的语法）。如果该运行时没有启用类型剥离，请先构建成 ESM JavaScript：

```ts
import { defineModule } from "@agencyos/module-sdk";
import type { ModuleChat } from "@agencyos/module-sdk";

export default defineModule<{ chat: ModuleChat }>({
  id: "my-rules",
  name: "我的规则模块",
  version: "0.1.0",
  sdk: "0.3.17",
  routePrefixes: ["/my-rules"],
  capabilities: ["my-rules"],
  tables: {
    openHosting: false,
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
AGENCY_MODULES=./examples/modules/my-rules.ts
```

用 GM 账号登录后可开测试桌。启动后，通过需要登录的 `GET /api/v1/modules` 查看每个模块的 `state` 和 `reason`。入口可默认导出清单，也可用名为 `module` 的导出。

- `running`：模块初始化成功。
- `failed`：启动失败；该模块的路由返回 `503`，其他模块继续可用。
- `refused`：启动时被拒绝，附带明确拒绝码：
  - `MODULE_LOAD_FAILED`：入口无法导入，或未通过上述两种方式导出清单。
  - `MODULE_INVALID`：清单字段不合法（如 `id`、`version`、路径前缀、角色卡声明格式错误）。
  - `MODULE_SDK_UNSUPPORTED`：模块声明的 `sdk` 版本与当前服务端 SDK 不兼容。
  - `MODULE_CONFLICT`：`id`、路由前缀或能力标识与平台或其他已安装模块冲突。

用 `GET /api/v1/protocol` 查看公告能力，但模块是否启动成功应以模块状态或 `/health` 就绪响应头为准。选装模块的契约查目标服务器的 `GET /api/v1/openapi.json`；仓库快照只覆盖平台和内置模块。

> **安全边界提示**：规则模块在服务端进程内运行，拥有与平台服务端相同的权限，平台不提供进程沙箱隔离。**请仅安装你完全信任的模块。**

### 1.4 服务器上的模块放置位置

平台 GM 打开「模块大厅 → 系统设置 → 安装模块」。同一个 ID 不能重复安装，网页安装无需修改 `.env`。所有模块均以系统设置中的开桌策略为准，优先于 `peerHosting` 和 `OPEN_HOSTING`。自管桌通过 `ctx.grants.startTable` 创建，不能仅按 `role` 判断。

**声明式包**：上传[示例 JSON](../apps/web/public/module.json) 或只含 `module.json` 的 ZIP。清单提供 `format: 1`、`id`、`name`、`version`、`sdk`、`tables.generic` 和 `dice.freeRolls`。可选 `card`、无需代码的 `sheets`、`tables.peerHosting`，以及 `tables.features` 的 `chat`、`board`、`rulebooks`、`tacticalMap`、`music`，战棋策略可写入 `tables.tactical`。不写 `entry`，不含脚本，当前实例立即启用。

**完整 SDK 包**（`admin.sdk-packages-v1`）：把入口、其他源文件和资源放入 ZIP，根目录必须有 `module.json`。不要再套一层文件夹。例如[通用团清单](../examples/modules/dice-chat/module.json)：

```json
{
  "format": 1,
  "id": "dice-chat",
  "name": "通用团",
  "version": "0.8.0",
  "sdk": "0.3.16",
  "entry": "index.ts"
}
```

- `entry` 是 ZIP 内的相对路径，使用 `/` 分隔，支持 `.mjs`、`.js`、`.cjs`、`.ts`、`.mts`。按 SDK 导出默认清单或具名 `module`，`id`、`name`、`version`、`sdk` 须一致。仍可声明自己的路由、事件、桌适配器、卡面和规则钩子。
- **可选网页**（`admin.sdk-web-v1`）：在 ZIP 清单加 `"web": true`，放入 `web/index.html` 和使用相对路径的资源（HTML、JS/MJS、CSS、JSON、TXT、MD、PNG、JPG/JPEG、WebP、GIF、SVG、ICO、WOFF2）。服务端入口必须在 `web/` 之外。模块运行后，`GET /protocol` 公告 `<id>.sdk-web-v1`，反向代理须将 `/api/module-web/<id>/` 及其子路径转发给 API。**网页无需登录，脚本与平台同源，可读取本站浏览器数据。** 不放秘密或私人资料，管理员须审查全部脚本；不会向平台主页面注入脚本。
- 可为已运行且原先无网页的同版 SDK 包补装一次。清单除 `web` 外须相同，原有服务端文件与依赖须逐字节相同（根目录 README.md 和 README.zh-CN.md 可更新）。这不是通用升级或卸载功能。
- **升级**（`admin.sdk-upgrade-v1`）：升级运行中的包须提高模块的三段数字版本并由管理员明确确认。须保留原 ID、名称、入口和已有网页。SDK 版本可保持不变；自 API 1.60.0 起，也可在主、次版本不变时上调到宿主支持的补丁版本（如 `0.3.7` → `0.3.17`），不可降级或跨系列升级。请先备份数据并验证卡和旧桌兼容性；平台会备份旧包，只有升级加载失败或中断才可[恢复旧包](api-compatibility.zh-CN.md#1390)，不回滚数据。
- ZIP 不超过 8 MiB，展开后总量不超过 24 MiB、最多 256 项，UTF-8 清单不超过 256 KiB。不要包含隐藏文件、软链接、`node_modules` 或加密条目。平台提供 `@agencyos/module-sdk`，其他依赖请打包进产物；平台不执行 `npm install` 或安装脚本。
- **代码与 API 同权限，能访问文件、数据库和服务密钥。** 上传只检查包结构，不导入代码。核对来源和 SHA-256 后才勾选信任并输入当前 GM 密码；指纹一致不代表代码安全。确认仅限同一会话、同一实例，5 分钟内一次有效。取消或超时不会安装。
- 确认后包保存在 MongoDB，独立 API 重载并执行 SDK 注册。在线用户可能短暂断线，请避开跑团时段。多实例部署请在其他实例滚动重启，嵌入式服务没有重载回调时需由宿主重启。API 账号须能写入平台的 `var/sdk-modules/`；不要将此目录对外公开。启动失败的包可在设置页移除，不清除团务数据，也不能撤销模块代码已产生的副作用。

**手动安装仍然可用**：API 启动时导入 `AGENCY_MODULES` 列出的入口，不会自动扫描目录。将代码和依赖放在 API 账号可读的私有目录，不能放在 `apps/web/public/` 或 `apps/web/dist/`。建议使用编译后的 ESM 入口（例如 `index.mjs`）。

以 `/opt/triangle-agency` 的[打包部署](packaged-deployment.zh-CN.md)为例，建议每个模块单独放一目录，例如 `/opt/triangle-agency/runtime/modules/my-rules/index.mjs`。打包更新会替换 `examples/` 和平台根目录的 `node_modules/` 等发布文件，但不会替换 `runtime/`。这个路径也便于 Node 向上解析平台提供的 `@agencyos/module-sdk`。平台升级后即使模块文件仍在，也应重新核对 SDK 兼容性。

在 API 服务实际生效的环境配置里，把新模块的**入口文件**追加到现有清单，用逗号分隔。`./` 路径从平台根目录起算。例如保留通用团，再加自己的模块：

```dotenv
AGENCY_MODULES=./examples/modules/dice-chat/index.ts,./runtime/modules/my-rules/index.mjs
```

使用 systemd 时，修改实际提供 `AGENCY_MODULES` 的 `EnvironmentFile`；后加载的服务补充配置可能覆盖主配置文件。重启 **API 服务**后登录，查看 `GET /api/v1/modules` 返回的服务端 `sdk` 和模块 `state`，正常应为 `running`。模块声明的 `sdk` 要与这台服务端兼容，不能只看自己开发机的版本。只使用平台支持的通用桌和角色卡界面时，不需要重建 Web；新增专属 Web 界面是另一项客户端改动。

---

## 2. 模块清单（`ModuleManifest`）

使用 `defineModule(manifest)` 声明模块清单，让生命周期钩子使用 `register` 返回的 `Instance`。钩子读取该实例时，像上面的示例一样显式标注实例类型，便于 TypeScript 在严格模式下校验。

| 字段 | 必需 | 说明 |
| --- | --- | --- |
| `id` | 是 | 稳定唯一标识（小写字母、数字与 `-`）。用于命名桌、授权、掷骰记录、限流桶及集合前缀。 |
| `name` | 是 | 显示名称（用于错误提示与大厅卡片兜底）。 |
| `version` | 是 | 模块自身语义化版本号（如 `"0.5.0"`）。 |
| `sdk` | 是 | 编写时对应的 SDK 版本（当前为 `"0.3.17"`）。见[版本兼容规则](#8-sdk-版本与安全边界)。 |
| `studioRules` | 否 | [按版次声明的工作室字段](#studio-rules)，与模块的 `scenario-rules-v1` 能力配套使用。 |
| `routePrefixes` | 是 | 挂载在 `/api/v1` 下的路由前缀列表，第三方模块应仅使用 `["/{id}"]`。不得占用平台保留前缀。 |
| `capabilities` | 是 | 模块安装后暴露到 `GET /api/v1/protocol` 的能力标识列表，命名应以 `{id}` 或 `{id}.…` 开头。 |
| `tables` | 是 | 桌能力配置：`openHosting`（支持部署级多 GM 模式）、`peerHosting?`（GM 与玩家平级建桌，建桌者为桌级 GM）、`generic?`（接入平台通用桌流程）、`features?`（独立选择桌内组件）。 |
| `dice` | 是 | 掷骰配置：`{ freeRolls: boolean }`，决定玩家能否在已开始的桌上通过 `/api/v1/dice/rolls` 自由掷骰。 |
| `card` | 否 | 模块大厅卡片外观（材质、封面图、图标与强调色）。详见[第 3 节](#3-模块大厅卡片外观card)。 |
| `sheets` | 否 | 声明式角色卡定义（格式 `1`）。详见[第 5 节](#5-声明式角色卡sdk-030)。 |
| `client` | 否 | `{ web?: string }`：专属 Web 路径的说明性元数据。官方 Web 只使用已有适配器，否则按能力使用通用桌或角色卡；声明路径不会安装前端代码。 |
| `readyHeader` | 否 | `GET /api/v1/health` 报告就绪状态的响应头名称，默认 `X-Agency-{id}-Ready`。 |
| `contract` | 否 | `() => Promise<ModuleContract>`：向运行时 `GET /api/v1/openapi.json` 注册模块的路由、请求/响应模型、离线快照结构与实时事件。 |
| `register` | 是 | `(ctx: ModuleContext) => Promise<Instance>`：挂载路由、注册服务并返回模块实例。若失败，该模块路由返回 `503`，不影响平台其他模块运行。 |
| `offline` | 否 | `(instance, user) => Promise<OfflineResource[]>`：提供 `GET /api/v1/offline/snapshot?module={id}` 的只读离线快照。 |
| `realtime` | 否 | `{ roomAccess?, spectators? }`：自定义 Socket.IO 房间准入检查；`spectators: true` 允许非参与者的平台 GM 旁观本模块桌频道。 |
| `signedIn` | 否 | `(instance, user) => Promise<void>`：每次注册或登录后触发（失败仅记日志，不阻塞登录）。 |

---

## 3. 模块大厅卡片外观（`card`）

无论用户切换哪种[平台主题](themes.zh-CN.md)，大厅里的模块卡片及续桌卡使用所属规则模块声明的外观：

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

`<模块 ID>.pixel-dungeon-v1` 启用像素地下城，`<模块 ID>.nc-sa-v1` 标注非商业使用、相同方式共享。`<模块 ID>.dnd-card-web-v1` 使用独立的 `/dnd-card/` 单机车卡和 Wiki；导入仅传桌卡字段，不上传原始备份。

---

<a id="studio-adapter"></a>

### 剧本工作室：通用桌与自管桌（SDK `0.3.9`）

在 `capabilities` 声明 `<模块 ID>.scenario-studio-v1`。通用桌沿用平台内置适配器，不必修改旧模块。**自管桌不需要改成通用桌**，而是在原来的 `ctx.tables.registerModule` 调用中增加 `studio: StudioTableAdapter`。只有声明、适配器和启动状态都就绪，`GET /modules` 才提供 `studio.launch`。平台保存个人草稿和只读发布版，模块保存各桌的进度。见[客户端接入](client-development.zh-CN.md#scenario-studio)及[自管桌完整测试示例](../apps/server/test/studio-adapters.test.ts)。

1. 可选 `check(manuscript)` 在平台检查引用、依赖与大小后接收 `StudioManuscript` 副本，含主持秘密，不含用户和数据库元信息。返回 `undefined` 通过，返回原因字符串拒绝（`409 STUDIO_RULE`）。不要记录、保留或向外发送正文。检查须无副作用且可重复：主动检查、保存、首次冻结和绑定新桌都会执行。重放已冻结的修订仍返回同一版。
2. 在自管开桌接口里先核对重试请求（指纹包含发布号），新桌用 `await ctx.studio.initial(req.user, releaseId)` 解析当前用户在本模块的发布版。服务未提供时拒绝绑定，不要静默改开普通桌。结果是 `ScenarioProgress`：`{ releaseId, chapterId: 首章编号, version: 0 }`。仍须调用 `ctx.grants.startTable`，在同一次建桌写入中保存进度，并 `ctx.tables.sync` 桌投影。使用服务端生成的 UUID 桌号；不要把进度或完整剧本混入公开投影。
3. `studio.load(tableId)` 从**同一次模块读**返回 `StudioTableState`，包含桌号 `id`、`module`、原开桌者 `createdBy`、当前 `hostIds` / `participantIds`、`status`、是否实际开团 `started` 和 `scenario`。不存在、未绑定或不属于本模块时返回 `null`。取消招募不算开团。移交后新主持可查本桌发布版，不获得原作者的草稿或历史。
4. `studio.advance({ tableId, hostId, releaseId, version, chapterId })` 必须在同一写入中匹配本模块的桌、当前主持、`active`、固定发布号与旧进度版本，设置新章节并将版本加一。仅匹配时返回 `true`，冲突返回 `false`（`409 STUDIO_PROGRESS`）。切章不改其他桌、草稿或发布版。

内置实例见 [CoC7 适配器](../apps/server/src/coc7/studio.ts)和[开桌恢复测试](../apps/server/test/coc7-studio-launch.test.ts)。重试须复用服务端已分配的桌号，即使前一次写入仍可能迟到。不能用旁观权限判断剧本阅读资格。

使用[章节资源](scenario-resources.zh-CN.md)前检查 `tables.scenario-resources-v1`。从发布版部署地图还需检查 `tables.tactical-setup-v1` 和运行模块的 `tables.features.tacticalMap`。发布版只保存模板编号，不保存实桌卡号。主持在招募时将角色位绑定到本桌玩家卡。

<a id="studio-rules"></a>

### 按版次声明工作室字段（SDK `0.3.12`）

在已有工作室能力之外声明 `<模块 ID>.scenario-rules-v1`，并在模块清单中填写 `studioRules`。每条含 `version: 1`、可选的 `edition`（1–40 字）和独立的 `blocks`、`people` 两组字段。例如：

```ts
studioRules: [{
  version: 1, edition: "v2",
  blocks: [{ key: "tier", label: "难度", type: "enum", options: ["普通", "困难"] }],
  people: [{ key: "armor", label: "护甲", type: "number", min: 0, max: 20 }],
}]
```

可声明 1–32 个不同版次，每组至多 24 项。键名符合 `[A-Za-z][A-Za-z0-9_]{0,39}`，组内唯一。标签、枚举选项为 1–80 字。可用 `text`（可选 `maxLength`，1–2000）、`number`（可选 `min`/`max`，限正负十亿以内）、`enum`（`options` 含 1–32 个不同选项）或 `boolean`。`required` 只约束已填写的适配条目，不要求每块或每个人物都填适配。声明公开，不含脚本或秘密。见 [CoC7 示例](../apps/server/src/coc7/module.ts)。

作者选版后，`check` 仅在 `manuscript.adaptation` 收到所选版。`current` 可带仅含本章内容块和关联人物的私有 `adaptation`。所有值均为静态参考，不能当作命令、改写人物、发聊天或推断权限。见[客户端选版](client-development.zh-CN.md#studio-rules)。

<a id="studio-executions"></a>

### 读取地图实际完成的步骤（SDK `0.3.13`）

先检查 `ctx.studio?.executions`，再调用 `await ctx.studio.executions(req.user, tableId)`。仅已开场且仍在进行中的桌，现任主持可读取本桌固定发布版的 `StudioExecution[]`。结果包含当前图和已暂停的章节地图中匹配的已完成步骤，不含地图模板或实桌状态。每项包含地图实例、执行编号、时间、来源、效果，以及**触发当时**的角色位绑定和目击者。

这些记录只供服务端核对，不授予写权限。应用裁定前须重新核对主持、桌状态和实际在席的账号与角色卡。不能从当前场景推断当时的目击者，也不能在信息不足时改发全桌。[CoC7 规则建议](client-development.zh-CN.md#studio-suggestions)只读取结构化的 `adaptation.mapEffects`，不执行剧本文字中的命令。

<a id="studio-current"></a>

### 开场后读取当前章（SDK `0.3.10`）

**开桌**时用 `initial`；**实际开场且仍在进行中**时，声明 `sdk: "0.3.10"` 的模块可用 `ModuleStudio.current(user: AuthUser, tableId: string): Promise<StudioCurrentChapter>`。在鉴权后的处理函数里先检查可选的 `ctx.studio`，缺失就拒绝本次操作。调用 `await ctx.studio.current(req.user, tableId)`，不要接收请求体自报的主持人编号。平台限定本模块，核对运行中的适配器、现任主持、`active` 状态与 `started`，移交后仍按原开桌者查找固定发布版。调用方不能任选作者、版本或章节。

`StudioCurrentChapter` 在 `ScenarioProgress`（`releaseId`、`chapterId`、`version`）之外提供公开正文 `text` 和按章内引用顺序排列的**全部** `resources`，包括私密资源。每项仅含 `id`、`kind`（`人物`、`线索` 或 `地图`）、`name` 和 `detail`。地图只含文字资料，不含模板；也不返回主持笔记、分支目标、原始内容块、草稿或其他章节。不得把整份快照作为玩家视图、推送、导出或离线记录。

只读结果不授予写权限。模块提交动作时，须在同一写入中重新核对本桌、现任主持、进行状态、固定发布版、章节、进度版本及涉及的席位，操作回执放在模块自己的存储里。例如 [CoC7](client-development.zh-CN.md#coc7-handbook) 只用 `text` 朗读、用 `人物` 关联 NPC、用 `线索` 发放快照，不把资源列表发送到聊天，也不因此授予线索板权限。

<a id="studio-map-switch"></a>

### 开场后切换章节地图（SDK `0.3.11`）

`StudioTableAdapter.withMapSwitch(change, commit)` 为可选钩子，旧适配器无需修改。支持[章节换图](client-development.zh-CN.md#chapter-maps)时，须原子核对本桌、现任主持、已开场且进行中、固定发布版、当前章及进度版本，再授予短时排他换图权限。CoC7 还核对 `tableVersion` 并拒绝战斗中换图。条件不符时直接返回 `false`，不调用 `commit`。

换图期间阻止移交、切章和封存。用数据库服务端时间确定截止时间 `until: Date`，调用 `await commit(until)`，仅成功后返回 `true`，在 `finally` 中释放占用。操作中断后占用须能自行到期。

## 4. 通用桌流程（`tables.generic`）

配置 `tables.generic` 后，模块无需自己维护桌表与房间状态，平台直接提供完整通用桌能力：

- **默认获得的平台能力**：建桌/招募/加入/退出/开始/结束（`/api/v1/tables`）、桌内聊天（`tables.chat-v1`）、掷骰记录（`tables.chat-v1`）、**桌内规则书 PDF/Markdown 阅读器与 100 MB/桌配额**（`tables.rulebooks-v1`）、**多人实时共享线索板**（`tables.board-v1`）、以及结团只读角色卡快照（`sheets.snapshots-v1`）。
- **可挂载的三个钩子**：
  - `join(instance, table, user, sheet)`：玩家报名加入招募中的桌前触发，抛 `ApiError` 即可拒绝（如满员）。平台采用乐观锁，仅当桌状态未变化时写入，否则重跑钩子，天然防止并发超员。
  - `started(instance, table)`：主持人开桌后按序、至多一次调用。重启只补领尚未认领的钩子，不会重跑已经认领或执行失败的钩子。
  - `ended(instance, table)`：主持人结团后按序、至多一次调用（保证在 `started` 之后）。
- **可选字段 `kind`**：桌在客户端里的类型标识（如 `"session"`、`"adventure"`，小写字母/数字/连字符，最多 32 字符，默认 `"table"`）。

> **重要**：使用通用桌流程时，不要调用 `ctx.tables.registerModule()`；查询桌列表或按 ID 反查桌请使用 `ctx.tables.involving(user, { limit? })` 与 `ctx.tables.find(user, ids)`，二者只返回仍然存在的桌，避免已删除桌的残留模块数据泄露到视图里。

### 独立声明桌内组件（`tables.features`，SDK 0.3.2）

`generic` 决定谁管理开桌和结团，`features` 决定桌上用哪些组件。下面的自管桌保留自己的聊天，同时使用平台的线索板；如果模块自行声明规则书或自律组件，也可按需接入：

```ts
tables: {
  openHosting: true,
  features: {
    chat: false,
    rulebooks: true,
    board: true,
    autoCombat: true,
    tacticalMap: true,
    music: false,
  },
},
```

- 未填写的 `chat`（聊天和桌内掷骰记录）、`rulebooks`、`board` 各自继承默认值：通用桌开启，自管桌关闭。`autoCombat` 默认关闭。旧版 `0.3.0` 模块无需改动。`generic: {}, features: { board: false }` 只关闭线索板。聊天关闭后不要调用 `ctx.chat.system` 或卡面动作的 `say`；`dice.freeRolls` 另行控制自由骰。
- 自管桌必须在 `register` 中调用 `ctx.tables.registerModule`，由 `load(tableId)` 返回权威投影；创建、座位或主持变更、状态变化、结束时都要 `await ctx.tables.sync(projection)`。用稳定 UUID，建议提供递增 `version`。桌内数据和推送按桌权限过滤；组件开关不授予成员或主持权限。结团时默认删除规则书，线索板保留并停止绘制。自管桌仍由模块提供列表和房间入口。
- **自动战斗需要模块自己实现规则。** `autoCombat: true` 只提供 `ctx.autoCombat.drain(state, adapter)` 和 `ctx.autoCombat.line(cue, overrides)`。没有内置的战斗规则或默认选敌策略，不能把 CoC7 规则当作其他模块的适配器。
- 实现 [AutoCombatAdapter](../apps/server/src/sdk/auto-combat.ts)：`running` 判断能否继续，`prepare` 复制并刷新状态，`decide` 返回本模块定义的行动或 `null`（等待玩家），`apply` 执行行动，`save` 校验版本并提交。单次最多 40 步，仍需继续时由 `save` 持久化 `pause`。权限、先后顺序、阵营、选敌、检定、资源、结算、结束条件和对外接口都归模块。平台不会自动创建战斗或修改角色。
- 台词辅助支持 `opening`、`halfHp`、`down`、`heal`、`attack`。`line` 只返回文字；模块自行决定何时触发并发布，未触发的台词不应进入玩家视图。`GET /modules` 的 `npcLinePresets` 提供公开预设，`""` 表示静音。
- `tacticalMap` 默认关闭。启用后，`tables.tactical` 声明回合、倒地规则、标注上限和音量。完整 SDK 模块还可通过 `tables.tacticalCards` 对接角色卡与 NPC。详见[战棋地图](tactical-map.zh-CN.md)。
- `tables.tactical.exhaust: true`（SDK 0.3.6）允许主持和事件在统一或顺序回合中使用 `manage` 的 `exhaust: true`。它只耗尽棋子本轮的剩余移动额度，与倒地姿态覆盖相互独立，不写入角色卡。省略该开关或设为 `false` 时不允许耗尽额度。
- `tables.tacticalEventAction`（SDK 0.3.5）接收已提交的事件步骤和稳定 `idempotencyKey`。模块必须将幂等记录与规则状态变更一起持久化。裁定和角色卡写入由规则模块处理，事件动作不能绕过模块规则。详见[战棋地图](tactical-map.zh-CN.md#每桌事件)。
- `sceneChat`（SDK 0.3.4）让每个场景拥有独立聊天频道，由主持按桌开启；玩家分属两个以上阵营时，每个阵营也有自己的频道。有沙盘和平台聊天的模块默认参与，声明 `false` 可退出。平台聊天、自由骰和卡面动作自动处理 `scene` 与 `faction`。模块自己的路由若会掷骰或发系统消息，在请求体中加入 SDK 导出的 `channelBody`，先用 `ctx.tactical.scenes.tag(tableId, user, body)` 校验，再用 `ctx.tactical.scenes.speakIn(tableId, fields, task)` 执行，期间的掷骰和系统消息就进入该频道。自带聊天的模块须显式声明 `true`，并用 `tag`、`reader`、`audiences` 以及 SDK 导出的 `readerFilter`、`seesChannel`、`channelQuery`、`channelFilter`、`channelView` 处理写入、读取和推送；完整示例见 [CoC7 模块](../apps/server/src/coc7/api.ts)。
- `music` 在通用桌和自管桌均默认关闭。声明 `tables.features.music: true` 需要 SDK `0.3.17` 或更高版本，声明式安装包同样适用。仅在已启用[桌内配乐](client-development.zh-CN.md#table-music)的实例生效。管理员可配置[公开曲库、网易云匿名访问或两者并用](music-library.md)。模块不能自行声明 `tables.music-v1`、`tables.music-library-v1` 或 `tables.music-netease-v1`、发送 `table:music` 或借此注册音源。未知组件字段和非布尔值仍然无效。
- 自管桌应在权威投影中提供从 `0` 开始的 `musicHostTerm`，每次换主持都和主持变更一起原子递增，包括原主持回任。没有任期时，服务拒绝绑定账号。歌单、回执和取源检查由平台管理，不把个人账号复制到桌记录。

---

## 5. 声明式角色卡（SDK `0.3.0`）

从 SDK `0.3.0` 起，角色卡归规则模块所有；平台通过统一的 `/api/v1/sheets` 与 `/api/v1/tables/{id}/sheets` 对外提供服务，使任何客户端都能用一套通用渲染器绘制任意模块的角色卡。

### 5.1 清单声明结构（`SheetDeclaration`，`sheetFormat = 1`）

- **字段类型（7 种存储类型 + 派生只读）**：`text`（可多行 `multiline`、`maxLength`）、`number`、`integer`（可设 `min` / `max`）、`choice`（枚举选项）、`boolean`、`resource`（`{ current, max }` 资源池）、`list`（结构化表格行，每行自带平台维护的 UUID `id`），以及 `computed: true`（由模块 `compute` 钩子实时推导，禁止客户端直接修改）。
- **可见性与编辑权限**：
  - `see`：`"table"`（卡主及同桌可见，默认）｜`"owner"`（仅卡主与桌内可看秘密的主持）｜`"hosts"`（仅可看秘密的主持）。
  - `edit`：`"owner"`（默认）｜`"host"`｜`"both"`｜`"none"`（仅模块通过 `ctx.sheets.update` 修改）。
- **上桌与 NPC 席位**：
  - `seat`：`"required"`｜`"optional"`｜`"none"`。未声明 `ruleSet` 时，每个模块至多一种卡可作为玩家上桌卡。
  - `hostSeat: true`（SDK `0.3.0`）：允许主持人将自己名下的此类角色卡作为 **NPC** 入座自己主持的桌（`POST /api/v1/tables/{id}/sheets`）；动作钩子通过 `call.seat` 区分 `"player"` 与 `"npc"`。
- **卡面动作（`actions`）**：在卡面暴露按钮，点击后调用服务端 `run` 钩子，通过 `call.roll(expr, ...)` 发起服务端掷骰并记录进桌内历史、通过 `call.say(text)` 发布系统说明；结团时会等待进行中的动作完成。

<a id="rule-sets"></a>

### 每桌选择一套规则（SDK `0.3.7`）

使用 `tables.generic` 的模块将稳定的规则版标识写在 `SheetKind.ruleSet`，不要放在玩家能编辑的字段里。例如在同一份清单中使用以下 `sheets` 声明：

```ts
import type { SheetDeclaration, SheetKind } from "@agencyos/module-sdk";

const sheets: SheetDeclaration = {
  format: 1,
  language: "zh-CN",
  kinds: ["2024", "2014"].map((ruleSet): SheetKind => ({
    id: `adventurer${ruleSet}`,
    label: `冒险者 · ${ruleSet}`,
    seat: "required",
    hostSeat: true,
    ruleSet,
    groups: [
      {
        id: "profile",
        label: "档案",
        fields: [{ id: "notes", type: "text", label: "笔记" }],
      },
    ],
  })),
};
```

- 标识是符合 `^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$` 的字符串。一旦启用，所有玩家上桌卡种都必须使用 `seat: "required"`，且各自的 `ruleSet` 不能重复。NPC 专用卡种（`seat: "none", hostSeat: true`）必须使用某个玩家卡种已有的规则版。不可入座的卡种不得声明 `ruleSet`。
- 主持在开桌时选定规则版。桌视图和生命周期钩子可读取 `GenericTable.ruleSet`。上例中，`"2024"` 桌允许玩家和主持分别用 `adventurer2024` 入座和放置 NPC，不接受 `adventurer2014`。服务端按卡上不可变的 `kind` 判断，不看卡名或笔记。
- 客户端检查 `tables.rule-sets-v1` 和 `GET /modules` 返回的 `sheets.kinds[].ruleSet`。详见[开桌、重试与入座](api-compatibility.zh-CN.md#1370)。规则版与工作室剧本发布版相互独立。

**可选兼职规则**：使用 SDK 默认卡片存储的通用桌模块可声明 `<id>.multiclass-v1`。在上桌卡中声明 `classId`（主职）、`level`（总等级）与 `multiclass`（副职列表，行含 `classId` 和正整数 `level`）。职业不重复，主职至少保留一级。桌主决定是否允许兼职，见[开桌选项](api-compatibility.zh-CN.md#1400)。完全自管存储的提供器不能复用 SDK 入座与改卡之间的版本校验，请勿声明此能力。

**升级模块时**，为新规则版分配新卡种 ID。默认存储在建卡时锁定规则版。不要给已发布卡种改版，也不要给原先无版的卡种补标。移除卡种或改变对应关系后，旧卡与快照仍在存储中，但 SDK 不再按新声明展示、编辑或重算这些数据，旧卡也不能入座。自定义提供器须保持卡种及规则版不可变，入座时核对请求的卡号、卡主和模块。

### 建卡引导（SDK `0.3.7`）

`SheetKind.creation` 是可选的建卡提示，与 `ruleSet` 相互独立。例如在上例中与 `groups` 同级添加以下属性，让玩家选择并修改一条初始笔记：

```ts
creation: {
  fields: ["notes"],
  presets: [{ label: "斥候", values: { notes: "绘制北部山口的地图。" } }],
},
```

- `fields` 按展示顺序列出本卡种 1–40 个不重复的字段 ID。只允许 `see: "table"` 且 `edit` 为 `"owner"` 或 `"both"` 的非计算标量（`text`、`choice`、`number`、`integer`、`boolean`），不支持列表或资源池。
- `presets` 可包含 0–32 项预设，每项提供 `label`（纯文本或多语言标签）和非空的 `values` 对象。键只能来自 `creation.fields`，值必须符合字段类型、范围与选项。归一化后的整个 `creation` 对象不得超过 64 KiB。能读取模块模板的用户都能看到预设，不要写入秘密。
- 宣告 `sheets.creation-v1` 时，`GET /modules` 的 `sheets.kinds[].creation` 将标签统一为按语言索引的对象。Web 根据提示预填表单。用 `POST /sheets` 的 `values` 提交用户最终确认的字段值，不传预设本身或标签。服务端仍会校验字段权限和取值。

### 5.2 存储实现与自定义 `SheetProvider`

- **默认实现**：声明 `sheets` 后无需额外代码，SDK 自动将角色卡保存在模块集合 `{id}Sheets`（结团只读副本保存在 `{id}SheetSnapshots`，两个集合名为 SDK 保留）。模块内可直接用 `ctx.sheets.get(id)` 与 `ctx.sheets.update(id, values, { version? })` 读写。
- **自定义实现**：在 `register` 中调用 `ctx.sheets.use(provider)`（通常基于默认实现局部覆写：`ctx.sheets.use({ ...ctx.sheets.provider, read })`）。自定义实现必须遵守平台约束：按查看者权限过滤字段、主持修改与动作必须在 `ctx.sheets.platform.withWork` 内执行并在写入时携带工作令牌（`SheetFence`）。`ctx.sheets.get`／`update` 仍访问默认存储；入座和快照的语义见[提供器契约](../apps/server/src/sdk/sheet-provider.ts)。如需第二套独立角色卡存储，可使用 SDK 导出的 `createSheetStore`。
- **历史数据迁移**：从 SDK `0.2.x` 升级到 `0.3.0` 的平台角色卡迁移机制见 [角色卡迁移说明](sheet-migration.zh-CN.md)。

---

## 6. 运行时上下文服务（`ModuleContext`）

`register(ctx)` 接收的 `ctx` 提供以下服务（SDK `0.3.0` 起不再交出平台底层 MongoDB 集合）：

| 服务 | 主要能力 |
| --- | --- |
| `ctx.app` | 模块隔离边界内的 Fastify 实例：路由仅允许挂在 `routePrefixes` 下，请求钩子仅影响本模块请求，`onReady` 钩子在插件加载完成后运行。 |
| `ctx.storage` | 模块私有存储：`collection(name)` 与 `bucket(name)`（GridFS）。名称必须严格遵循 `{id}CapitalizedName`（如 `my-rulesCards`），防止与其他模块或平台集合冲突。 |
| `ctx.tables` | 桌访问与权限查询：`seats`、`access`、`accessMany`、`isHost`、`get`、`sync`、`refresh`；通用桌专用 `involving(user, { limit? })` 与 `find(user, ids)`；自管桌模块调用 `registerModule(adapter)`。 |
| `ctx.studio` | 可选；[开桌时解析发布版](#studio-adapter)、[开场后读取当前章](#studio-current)或[读取地图实演步骤](#studio-executions)，均不授予开桌权限。 |
| `ctx.tactical` | 启用 `tables.features.tacticalMap` 时提供。先校验本桌访问权限。[`board(tableId)`](tactical-map.zh-CN.md#sdk-board)（SDK `0.3.8`）包含隐藏棋子位置，仅限服务端使用。`await ctx.tactical?.visibleTokens?.(tableId, req.user.id)`（SDK `0.3.15`）返回当前用户沙盘视图中的卡片棋子 `{ version, ids }`，主持可见隐藏棋子。用户不在桌上或本模块没有已启用的沙盘时返回 `null`。用户 ID 必须取自登录身份，不能由客户端指定。方法不可用、返回 `null` 或版本不一致时，不得用 `board()` 向玩家展示目标。 |
| `ctx.chat` | 启用平台聊天的桌：`ctx.chat.system(tableId, text, operationId?)` 向模块自己的桌发布系统消息并推送实时通知；传入幂等 `operationId`（UUID）可在失败重试时避免重复写入。 |
| `ctx.dice` | `const dice = ctx.dice.registerModule(adapter?)`（通用桌不传 `adapter`）。支持发起规则检定、原子写入带奖惩调整的掷骰（`recordWithAdjustments`）、以及查询玩家基础统计 `actorStats(actorId)`（仅返回 `{ totalRolls, lastRollAt }`，大成功/大失败由模块自行记录统计）。 |
| `ctx.sheets` | 角色卡读写与提供者：`get`、`update`、`provider`、`use`、`platform`。 |
| `ctx.grants` | 主持授权服务方法，不暴露底层集合。 |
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

- 声明后，运行中的服务端会自动将模块接口合并进 `GET /api/v1/openapi.json`，非生产环境可用 `AGENCY_VALIDATE_CONTRACT=1` 检查契约。
- 接收请求体的写操作须用 `schema`（Zod）、`requestSchemas` 或 `requestBody`（OpenAPI 对象）声明。内置快照用 `npm run api:check` 检查；选装模块用运行时 OpenAPI 检查。

### 7.2 其他导出工具

| 导出 | 用途 |
| --- | --- |
| `ApiError(status, code, message)` | 抛出规范化业务错误，平台统一包装为 `{ error: { code, message } }`。 |
| `detectImage(buffer)` | 仅凭真实二进制文件头魔数识别 `image/png` / `image/jpeg` / `image/webp` / `image/gif`，不信任文件名或客户端声明的 MIME；非支持图片返回 `null`。 |
| `isPlatformGm(user)` | 判断账号是否为平台级 GM（注意桌级权限应使用 `ctx.tables` / `seat.of(user)`）。 |
| `hashPassword` / `verifyPassword` | 平台同款加盐 `scrypt` 密码哈希与校验（适用于私有桌密码等场景）。 |
| `publicDoc(doc)` | 将 MongoDB `_id` 转为 `id`，不会过滤其他字段。请先构建或投影安全的对外视图。 |
| `facesOf(roll)` | 提取掷骰结果中各骰面原始点数数组，供模块规则判定使用。 |
| `sdkVersion` | 当前服务端 SDK 版本常量（`"0.3.17"`）。 |

---

## 8. SDK 版本与安全边界

- **版本匹配规则**：在 `1.0.0` 之前，次版本号（minor）变更可能引入不兼容改动，因此服务端仅加载主、次版本均一致且补丁版本不高于当前服务端的模块。`0.3.16` 及更早的 `0.3.x` 模块无需改动即可运行在 `0.3.17` 服务端上；反过来，`0.3.16` 服务端会拒绝声明 `0.3.17` 的模块，返回 `MODULE_SDK_UNSUPPORTED`。从 `0.2.x` 升级见[角色卡迁移说明](sheet-migration.zh-CN.md)。
- **平台保留前缀**：`/auth`、`/admin`、`/health`、`/protocol`、`/openapi.json`、`/grants`、`/dice`、`/mail`、`/announcements`、`/notifications`、`/offline`、`/me/music`、`/modules`、`/tables`、`/scenario-studio`、`/sheets` 归平台保留，任何模块不得占用。
- **从 0.2.x 移植**：用 SDK 服务接口替换 `ctx.tables.collection` 和 `ctx.grants.collection`；角色卡通过 `ctx.sheets` 访问。更新线上数据前先阅读迁移与回滚指南。
- **集合命名隔离**：`ctx.storage` 强制要求集合与 GridFS 桶以 `{id}` 开头后接大写字母，且模块不得在聚合管道（`$lookup` / `$out` / `$merge`）中越界访问其他模块或平台集合。
- **上传与输入安全**：接收图片或富媒体上传的模块应结合 Fastify 路由级 `bodyLimit`、字节大小上限与 `detectImage(buffer)` 魔数校验（可参考 `examples/modules/dice-chat/index.ts` 的 5 MB 背景图魔数与结构校验实现）。

## 外部骰娘

SDK `0.3.16` 为声明 `<模块 ID>.dice-bridge-v1` 的模块新增两个可选接口：

- 自管聊天的模块（如 CoC7）通过 `ctx.diceBridge?.registerChat?.(adapter)` 注册 `ModuleBridgeChat`，负责读取和确认指令、复核权限，并按原可见范围幂等投递回复。
- 向独立版 Dice! 同步数值（`tables.dice-bridge-sheets-v1`）时，通过 `ctx.diceBridge?.registerSheet?.(reader)` 注册 `BridgeSheetReader`。读取器接收 `(tableId, userId)`，异步返回 `{ cardId, values, aliases }` 或 `null`。先核对活跃桌席位和卡片归属；改值时保持 `cardId` 不变，换卡时使用不同标识。只提供允许同步的数值和别名，不传整卡或秘密。

启用平台聊天的模块可在 `capabilities` 增加 `<模块 ID>.dice-bridge-v1`，通过 `await ctx.diceBridge?.active(tableId)` 确认自己的桌是否已启用外部骰娘。将指令发往所选频道即可转发，避免再次执行模块指令。详见[接入说明](../examples/modules/dice-chat/DICE-BRIDGE-README.zh-CN.md)。

新增 `tables.dice-bot-setup-v1`。支持聊天且声明 `<模块 ID>.dice-bridge-v1` 的通用桌模块可在 `POST /tables` 传入 `diceBotId`，省略即使用内置掷骰。只可选用自己的个人骰娘或平台级骰娘。`PATCH /dice-bridge/bots/{botId}` 接收 `{name,description}`。个人连接由所有者编辑和撤销，平台级连接由平台 GM 管理。原有桌绑定接口保留。
