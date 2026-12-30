# AgencyOS · 跑团平台

[English](README.md) | **简体中文**

**平台包** `v1.0.1-rc.3` · **公开 API 契约** `1.60.0` · **规则模块 SDK** `0.3.17` · **主题清单格式** `1`

AgencyOS 是独立跑团平台，由 Web 应用与独立 API 组成，内置 **《三角机构》** 和 **CoC7「直面深渊」**，也可加载第三方规则模块。官方与第三方客户端共用公开 `/api/v1` 和事件协议。

官方 Windows 客户端单独维护于 **[triangle-agency-client-flutter](https://github.com/Slintchen/triangle-agency-client-flutter)**，提供 [English](https://github.com/Slintchen/triangle-agency-client-flutter/blob/main/README.md) 与[简体中文](https://github.com/Slintchen/triangle-agency-client-flutter/blob/main/README.zh-CN.md)说明。它取代了早先的 [WinUI 客户端](https://github.com/Slintchen/triangle-agency-client-winui)，后者保留作 C# 参考实现。独立的 [Qt 客户端](https://github.com/Slintchen/triangle-agency-client-qt)有自己的实现和文档。原生客户端接入见[客户端指南](docs/desktop.zh-CN.md)。Electron 原型已归档。

[快速启动](#快速启动) · [部署](#部署) · [文档](#文档)

![AgencyOS 平台首页](docs/verification/homepage.jpg)

## 功能

| 范围 | 功能 |
| --- | --- |
| 平台 | 模块大厅、主题、个人资料；可返回最近访问且仍有权限进入的跑团桌。 |
| 三角机构 · 内置 | [分公司与官网](docs/ta-branches.zh-CN.md)，每人每公司一张特工卡，成立当天即可使用内部邮件与公告。招募外勤、图文通讯、服务端掷骰和 QA、分别提交报告，由总经理审核结算。 |
| 直面深渊 · 内置 | 多调查员卡、[Excel 导入](docs/coc7-xlsx-support.md)、守密人审卡、可选[主持手册](docs/coc7-play.zh-CN.md#handbook)、[规则建议与分身份复盘](docs/coc7-play.zh-CN.md#studio-suggestions)、私聊和暗骰、NPC、[战斗](docs/coc7-play.zh-CN.md)及可选背景音乐。 |
| 通用桌 · 可选 | 平台管理开桌、入座、开始和结束；可配声明式角色卡，接入[私有剧本发布版与章节资源](docs/scenario-resources.zh-CN.md)。 |
| 跨模块桌内组件 | 通用桌和自管桌均可单独接入聊天与掷骰记录、PDF / Markdown 规则书、共享线索板、[战棋地图](docs/tactical-map.zh-CN.md)和 NPC 自律。 |
| 通用团（`dice-chat`）· 可直接跑团的选装模块，也是 SDK 示例 | 可复用角色卡样板、内置示例、卡底图与控件外观、受支持的 Dice! 指令。该模块默认采用平级开桌。 |

各模块共用账号，**不共用角色资源或团务数据**。各自的规则由模块实现，复杂或未厘清的裁定交总经理（GM）或守密人（KP）。

### 写新模块前，先试试通用团

[通用团（`dice-chat`）](examples/modules/dice-chat/README.zh-CN.md)不只是 SDK 示例，也是一个功能完整、可直接开团的通用跑团模块。它已提供开桌与入座、聊天和掷骰、可复用的自定义角色卡样板、个人角色卡书架、共享规则书、线索板和分场景战棋。不打算投入太多精力编写专用规则模块时，可以先试试这些功能是否够用；如果只差少量规则或流程，也可以在通用团的代码基础上修改，不必从头做。

## 快速启动

需要 Node.js **22+**、npm 和 MongoDB。在仓库根目录运行，Windows示例：

```powershell
npm ci
Copy-Item .env.example .env
npm run db:setup
npm run db:start
npm run dev
```

Web默认 **http://localhost:5173**，API默认 **http://127.0.0.1:3001/api/v1**。其他系统请自行提供MongoDB，或用 `docker compose up -d mongodb`；不要在27017端口同时启动两套数据库。

没有默认管理员密码。第一个平台 GM 通过服务端命令创建，普通注册只能成为玩家。此后在**模块大厅 → 系统设置**中按模块管理开桌权限、创建平台 GM、重置用户密码、配置发信邮箱和[上传声明式模块或完整 SDK 包](docs/module-sdk.zh-CN.md#14-服务器上的模块放置位置)。账号创建、配置和必要来源文件见[开发指南](docs/development.zh-CN.md)，部署到服务器见下方[部署](#部署)。

桌内配乐默认关闭。管理员可启用[授权曲库、网易云公开匿名访问，或两者并用](docs/music-library.md)。设置 `AGENCY_MUSIC_NETEASE=public` 可开启网易云搜索和歌单导入。两种来源均无需音乐账号或 Cookie，听众直连音源；搜到不代表可播。

旧版调查背景音乐是可选服务，见[音乐部署](docs/coc7-music.md)。`npm run dev` 不会启动该独立服务。守密人可选择[用本人的网易云Cookie登录](docs/music-cookie.zh-CN.md)，按账号权限请求完整音源，包括具备授权的VIP歌曲；保存凭证需配置服务端加密密钥，Cookie不会发送给玩家。未部署音乐服务时应取消 `COC7_NETEASE_API_URL` 配置，已标注的公开外链回退不保证所有曲目可播。

自定义骰、燃运、撤回、NPC 发言和战斗轮见 [CoC7 调查功能说明](docs/coc7-play.zh-CN.md)。

通用团可从系统设置安装[完整 SDK ZIP](examples/modules/dice-chat/README.zh-CN.md#安装)。也可在服务端 `.env` 配置通用团或主题后重启；同一模块只选一种安装方式：

```dotenv
AGENCY_MODULES=./examples/modules/dice-chat/index.ts
AGENCY_THEMES=./examples/themes/coc7-clue-board
```

## 部署

- **首次安装**：[Linux 部署指南](docs/deployment.zh-CN.md)包含简易部署和 systemd/nginx 完整部署。
- **已有打包部署的 systemd 服务**：使用[打包更新与回滚](docs/packaged-deployment.zh-CN.md)。从模块 SDK `0.3.0` 之前升级时，先查看[角色卡迁移与回滚](docs/sheet-migration.zh-CN.md)。
- **添加第三方规则模块**：见[服务器上的模块放置位置](docs/module-sdk.zh-CN.md#14-服务器上的模块放置位置)。

使用 HTTPS，MongoDB 和 API 监听端口不直接对公网开放。反代接管 `/api/` 和 `/socket.io/`，Web 只公开前端构建产物。服务端还需保留固定版本的规则资料，不能只上传 `dist/`。

## 文档

| 我要做什么 | 从这里开始 |
| --- | --- |
| 开发或自托管 | [开发指南](docs/development.zh-CN.md)、[Linux 部署](docs/deployment.zh-CN.md) |
| 编写服务端规则模块 | [规则模块 SDK](docs/module-sdk.zh-CN.md)、[通用团：直接使用或二次开发](examples/modules/dice-chat/README.zh-CN.md) |
| 制作平台主题 | [主题 SDK](docs/themes.zh-CN.md)、[深渊线索板示例](examples/themes/coc7-clue-board/README.zh-CN.md) |
| 开发 Web、桌面或命令行客户端 | [客户端接入教程](docs/client-development.zh-CN.md)、[JavaScript 示例](examples/client/README.zh-CN.md)、[PowerShell 示例](examples/powershell/README.zh-CN.md) |
| 查阅接口、能力或版本 | [内置 OpenAPI 快照](contracts/openapi-v1.json)、[错误码](contracts/errors-v1.json)、[变更日志](docs/api-changelog.zh-CN.md)、[兼容约定](docs/api-compatibility.zh-CN.md) |
| 查看规则参考、客户端与发布记录 | [文档总览](docs/README.zh-CN.md) |

目标服务的 `GET /api/v1/protocol` 报告运行时能力；选装模块的路由不一定在内置快照里，应查看目标服务的 `GET /api/v1/openapi.json`。示例客户端不等于生产 SDK。

## 目录与检查

```text
apps/server/       Fastify、MongoDB与TA Socket.IO服务端
apps/web/          React / TypeScript / Vite客户端
packages/module-sdk/ 规则模块 SDK 转发包（@agencyos/module-sdk）
contracts/         经审阅的 OpenAPI、错误码与主题 JSON Schema 快照
examples/modules/  可运行示例规则模块（通用团 dice-chat）
examples/themes/   可运行示例主题（深渊线索板 coc7-clue-board）
examples/powershell/ 独立 PowerShell 客户端
examples/client/   无外部依赖的HTTP示例
docs/              开发、SDK、接入、发布与验收文档（见 docs/README.zh-CN.md）
knowledge-base/    规则摘要、引用与设计决策
sources/           固定版本服务端资料，含剧透
scripts/           数据库、音乐与知识库工具
```

```powershell
npm run build
npm run test:web
npm run test:contract
npm run api:check
npm run kb:validate
```

测试需要 MongoDB，会使用并清理独立命名的测试数据库。平台 CI 检查规则快照、公开 API 和独立 PowerShell 客户端。原生客户端的构建及联调入口见[客户端指南](docs/desktop.zh-CN.md)。

## 贡献者

[Doby（@doby00221-hub）](https://github.com/doby00221-hub) 开发了首版 [Dice! 独立骰娘桥接](examples/modules/dice-chat/DICE-BRIDGE-README.zh-CN.md)，并重绘了 [AgencyOS-64px](apps/server/assets/character-packs/README.md) 的角色素体和分层部件。

[查看全部贡献者](https://github.com/Slintchen/AgencyOS/graphs/contributors)

## 许可与署名

原创程序代码采用 **AGPL-3.0-or-later**，见 [LICENSE](LICENSE)，并有关于署名、来源与名称的[附加条款](apps/web/public/licenses/AGPL-ADDITIONAL-TERMS.txt)。任何人都可以使用、制作分支并以此盈利；分发修改版，或通过网络让他人使用修改版，须向这些使用者提供完整源码。[示例客户端](examples)仍采用 [MIT 许可](examples/LICENSE)。本站美术设计（含 AgencyOS 标识）版权属于[亚楠观光团团长](https://space.bilibili.com/14678542)所有，采用 **[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.zh-hans)**。官方美术资源来自三角机构官方第三方资源库，权利归 Haunted Table, LLC 所有。各自范围见[软件、美术和第三方材料边界](SOFTWARE_LICENSE.md)。字体、规则书、译文及第三方资产保留各自权利与许可。HarmonyOS Sans署名集中在站点「关于平台」页面，亦可查看[原始字体许可](apps/web/public/fonts/harmonyos-sans/LICENSE.txt)。

《三角机构》属于Haunted Table及相关作者，《克苏鲁的呼唤》属于Chaosium及相关权利人；项目与出版方没有官方隶属关系。来源优先级和固定版本见[知识库](knowledge-base/README.md)。不得将第三方规则改授软件协议，或向客户端公开仅供服务端使用的原稿。
