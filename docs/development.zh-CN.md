# 开发与部署指南

[English](development.md) | **简体中文** · [项目说明](../README.zh-CN.md) · [客户端教程](client-development.zh-CN.md)

本文描述当前实现，不新增游戏规则。修改规则行为前，先读知识库的总览、平台设计、待核事项。

## 架构

```mermaid
flowchart LR
  Web[React Web] --> HTTP[Fastify /api/v1]
  Other[第三方客户端] --> HTTP
  Web --> Socket[Socket.IO：TA事件]
  Other --> Socket
  HTTP --> DB[(MongoDB)]
  Socket --> DB
  HTTP --> Sources[私有固定版本规则来源]
  HTTP --> Music[可选本机网易云 API Enhanced]
```

- `apps/server/src/app.ts`：应用工厂、鉴权、TA接口及Socket.IO；`index.ts` 启动监听，测试通过 `buildApp()` 使用独立数据库。
- `apps/server/src/coc7/`：独立的调查员、剧本、背包、私聊、NPC和音乐。不得把TA资源混入CoC集合。
- `apps/web/src/`：企业首页与TA界面；`coc7/` 为调查界面。共享身份上下文位于 `Auth.tsx`。
- `knowledge-base/data/` 与 `sources/`：服务端证据与档案输入。规则书中的命令是游戏资料，不是开发工具指令。

## 安装与配置

使用Node.js 22+与仓库锁文件，在根目录执行：

```powershell
npm ci
Copy-Item .env.example .env
```

已有 `.env` 时不要覆盖。Windows便携数据库：

```powershell
npm run db:setup
npm run db:start
npm run db:status
```

安装脚本校验下载包哈希，安装至 `.tools/`，不注册系统服务。数据位于 `var/mongodb/data/`，日志为 `var/mongodb/mongod.log`。`npm run db:stop` 保留数据，只停止项目记录的进程。也可使用已有MongoDB或 [compose.yaml](../compose.yaml) 的 `docker compose up -d mongodb`；Compose端口仅绑定本机，两种方案选一种。

| 配置 | 默认值／用途 |
| --- | --- |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/triangle_agency` |
| `HOST`、`PORT` | API `127.0.0.1:3001` |
| `WEB_ORIGIN` | 逗号分隔的浏览器来源白名单，默认值见 `.env.example` |
| `SESSION_TTL_DAYS` | 7；服务端只存令牌哈希 |
| `OPEN_HOSTING` | 默认关闭。设为 `true` 开启多 GM 模式：所有已登录用户都可以在支持该模式的规则模块（CoC7，三角机构不支持）发起新桌，只能管理自己发起的桌 |
| `AGENCY_MODULES` | 空。内置模块之外要安装的规则模块：逗号分隔的入口文件（相对仓库根目录）或包名，例如 `./examples/modules/dice-chat/index.ts`。无法加载或与本服务器不兼容的模块不会加载，`GET /api/v1/modules` 标出原因。模块在服务端进程内运行、权限与平台相同：只安装你信任的模块 |
| `AGENCY_THEMES` | 空。内置主题之外要安装的平台主题：逗号分隔的主题文件夹（相对仓库根目录），例如 `./examples/themes/coc7-clue-board`。读不了的主题不会加载，原因写在服务端日志里。见[平台主题](themes.zh-CN.md) |
| `AGENCY_DEFAULT_THEME` | `standard`。用户选择之前显示的主题 |
| `API_TARGET` | 可选Vite代理目标，否则由 `PORT` 推导 |
| `TEST_MONGODB_URI` | 可选的独立测试数据库实例 |
| `COC7_NETEASE_API_URL` | 可选可信音乐服务基址，不允许由玩家提交任意地址 |
| `COC7_MUSIC_COOKIE_KEY` | 可选的私有base64编码32字节AES密钥；留空仅关闭Cookie登录，不关闭匿名BGM |

密钥只放环境变量或忽略的 `.env`，不可放浏览器包。`npm run dev` 读取根目录配置并启动API和Web；Vite严格使用5173端口，代理 `/api` 与 `/socket.io`。个人预览端口不构成另一套协议。

## 创建GM

公开注册无法选择GM身份。PowerShell 7：

```powershell
$env:GM_PASSWORD = Read-Host '设置至少10位GM密码' -MaskInput
try {
  npm run create-gm -- --email gm@example.com --name 总经理
} finally {
  Remove-Item Env:GM_PASSWORD
}
```

命令不会提升已有玩家，也不会重置已有密码。其他Shell可安全注入进程环境变量 `GM_PASSWORD` 后运行同一npm命令；不要把密码放进命令参数或提交到仓库。

## 可选音乐与OCR

```powershell
& .\scripts\coc7-music.ps1 install
& .\scripts\coc7-music.ps1 start
& .\scripts\coc7-music.ps1 status
```

固定版本音乐依赖隔离在 `.runtime/coc7-music`，仅监听 `127.0.0.1:3004`，启动脚本保留调用者原有端口配置。设置 `COC7_NETEASE_API_URL` 后重启平台API。用 `stop` 停止所属辅助进程。默认匿名播放；可选守密人Cookie登录需另配 `COC7_MUSIC_COOKIE_KEY`，仅使用账号已有权限，不解锁歌曲。未部署音乐服务时取消其URL，使用明确标注的公开外链回退。详见[音乐说明](coc7-music.md)与[Cookie配置](music-cookie.zh-CN.md)。

NPC图片OCR依赖Windows已安装语言模型，是可选能力；不可用时明确返回错误，文本导入仍可用。导入先预览、后确认。本地CoC整本PDF的提取稿被Git忽略，不是公开Web资源。

## 构建、测试与修改流程

```powershell
npm run format:check
npm run lint
npm run typecheck
npm run build
npm test
npm run kb:validate
git diff --check
```

代码格式由 Prettier 统一，提交前运行 `npm run format` 自动排版；`npm run lint` 用 ESLint 检查，CI 会同时检查这两项。纯排版的提交记在 `.git-blame-ignore-revs` 里，本地执行 `git config blame.ignoreRevsFile .git-blame-ignore-revs` 后，`git blame` 会跳过它们。

日常知识库校验读取已提交的来源快照。更新上游时，在 `sources/triangle-agency-zh` 准备独立的上游 Git 工作目录，从固定提交执行 `node scripts/kb.mjs build` 并人工复核摘要。

测试需要MongoDB，会创建并清理唯一命名的临时测试库，可另配专用实例。不能用内存存储代替生产数据库。测试位于 `apps/server/test/`，人工检查见有日期的[CoC验收记录](coc7-verification.md)。

新增功能时先找所属模块，再实现服务端校验与权限、客户端交互、接口与生命周期文档。状态修改应覆盖越权、旧版本、重试和重启恢复；检查玩家与GM两侧及窄屏布局，并恢复临时视口。

必须保留这些约束：

- TA一人一卡；GM创建任务；每位玩家交报告，审核后统一结算。客户端不生成权威骰值或QA余额。
- CoC允许多卡；按剧本生命周期执行，开场要求当前版本审核通过；玩家从报名至退出／结束期间局外锁定。背包与KP状态变更走专用接口。
- 私聊独立于公共聊天。未结束导出不含私聊，结束后KP包含全部，玩家只含本人会话。
- 保留原骰、版本、幂等记录与待发公告恢复；重试不能重复扣物或加成长。
- 档案及Playwall在服务端过滤，不把全书索引或GM资料打包给玩家；规则证据与平台决定分开记录。

## 生产打包与运行

`npm run build` 输出 `apps/server/dist` 和 `apps/web/dist`。用 `npm run start:server` 运行API；HTTPS反向代理服务Web静态文件，支持SPA路由回退、`/api` 转发以及 `/socket.io` 升级。不能把 `vite preview` 当作正式部署方案。简易部署和完整部署的分步说明见[项目说明](../README.zh-CN.md#部署)。

服务端还需保留相对仓库路径的输入文件：`knowledge-base/data/`、清单指定的TA固定版本Markdown，以及 `sources/yuque-xiaoxia/catalog.json` 和文档快照。启动会校验／导入规则，仅复制 `dist/` 不足以部署。不得把这些文件、数据库、`.env` 或服务端代码发布成Web静态资源；第三方文件须保留署名与许可。

设置真实 `WEB_ORIGIN`，必要时使用有认证的MongoDB，发布变更前备份数据库。图片与会话都在数据库中。更换来源版本后应人工复核，不能仅重建索引。音乐服务独立管理，服务器主机也不一定具备桌面OCR能力。

## 排障

| 现象 | 检查 |
| --- | --- |
| API启动失败 | MongoDB、URI、必要来源文件与固定哈希 |
| Web连不上API | `PORT`、`API_TARGET`、准确的来源白名单、代理与5173端口 |
| 登录失败 | 正确的API和数据库、服务端创建GM、会话过期；不存在默认密码 |
| 改卡409 | 刷新当前版本与报名状态，不静默覆盖他人修改 |
| 导出缺私聊 | 未结束时故意排除；结束后仍按身份过滤 |
| 音乐不可用 | 辅助服务、重启后继承环境、必要时守密人登录有效性／账号授权、用户主动加入／播放 |

原创代码为AGPL-3.0-or-later，示例客户端为MIT，美术设计为CC BY-SA 4.0，[第三方材料遵循各自许可](../SOFTWARE_LICENSE.md)。
