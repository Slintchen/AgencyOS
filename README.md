# AgencyOS · 开源跑团平台

**简体中文** · [English](docs/overview.md) ｜ [第一次试团](#第一次试团) · [仓库关系](#仓库关系) · [快速启动](#快速启动) · [部署](#部署) · [开发与扩展](#开发与扩展) · [文档总览](docs/README.zh-CN.md)

**按下运行，开始跑团。**

AgencyOS 是一个可以自己部署的在线桌面角色扮演（TRPG）平台。主持人准备剧本和地图，玩家带着角色卡入座。大家打开浏览器，就能在同一张桌上对戏、掷骰、移动棋子、整理线索。

已经有朋友在开团？请向主持人索取**服务器地址和邀请**。加入现有团桌不需要下载源码，也不用自己架服务器。

> **[v1.1.0-beta.1](docs/releases/2027-01-01-beta.zh-CN.md) 公开测试中，欢迎[提 Issue](https://github.com/Slintchen/AgencyOS/issues/new)。** 按钮藏得太深、操作太繁琐、界面看着别扭，哪怕只是某一步让你犹豫了几秒，都值得告诉我。不用先确定这是 Bug，也不用想好解决方案。我会根据影响范围和修复难度，逐项安排改进。

![AgencyOS 首页：旧旅馆沙盘拆成地面、铺饰、物件、摆件、阻挡、光源、棋子和迷雾八层](docs/verification/homepage.jpg)

## 今晚跑什么？

| 规则 | 从哪里开始 | 这桌怎么玩 |
| --- | --- | --- |
| [直面深渊 · CoC7](docs/coc7-play.zh-CN.md) | 内置。守密人发起调查，玩家新建调查员或[从 Excel 导入](docs/coc7-xlsx-support.md)。 | 守密人审卡、扮演 NPC、发放线索，处理暗骰、理智检定、战斗与追逐。想保留原卡时，可以[复制一份报名](docs/coc7-play.zh-CN.md#copy-enrollment)。 |
| [三角机构](docs/ta-branches.zh-CN.md) | 内置。总经理先成立分公司，玩家在公司里建立特工档案。 | 在内部邮件和公告里铺设剧情，招募特工出外勤。任务结束后，特工分别提交报告，由总经理审核结算。 |
| [通用团 · dice-chat](examples/modules/dice-chat/README.zh-CN.md) | 随仓库提供，按需安装。适合已有规则书、想自己设计角色卡的团。 | 复用卡面样板，绑定快捷骰和棋子，按场景分开聊天。还可以接入[外部骰娘](examples/modules/dice-chat/DICE-BRIDGE-README.zh-CN.md)。 |

同一台服务器上的模块共用账号，角色和团务数据各自独立。**D&D 5e 等第三方规则需要另行安装**，可用模块以服务器的模块大厅为准。规则工具提供计算和提示，最终裁定留给主持人。

## 第一次试团

> 距拆桥还有十分钟。末班渡船空着回来，缆绳自己打了个结。水底响了三声铃。你们手中那半张蓝船票，正从断口一点点变湿。

**《第四声渡铃》** 适合 1–3 名玩家，约 15 分钟。找一位主持人，在已安装通用团的服务器上试试：

1. **备团。** 主持人下载[完整示例工程](examples/studio/fourth-bell.agency-studio.json)，在模块大厅打开「剧本工作室」，从「工程」导入。用玩家预览试走分支，检查哪些文字和资源会公开。完整工程含主持秘密，别直接发到玩家群里。
2. **开桌。** 把准备好的稿子[发布为私有快照](docs/studio.zh-CN.md#发布私有快照)，发布时选择「通用团」，开桌时选定版本。之后可以继续修改草稿，不会改掉这桌正在用的剧情。
3. **入座。** 公开桌可以从招募列表报名。只想和熟人玩时，创建非公开桌，通过好友邀请或邀请码报名。进入游戏后，主持人按进度[切换章节、展示资源](docs/scenario-resources.zh-CN.md)，玩家把证据连到线索板上。队伍分头行动时，可以在[沙盘](docs/tactical-map.zh-CN.md)开启场景独立聊天。
4. **下次继续。** 试着在第二章停下，用「今晚先停」给自己留一句提示。它只保存在本机，不会结束团桌。下次回到原桌再决定结局。

也可以口述开场，不绑定剧本。[剧本工作室](docs/studio.zh-CN.md)可以单独使用，分别导出主持稿和玩家讲义；从[剧本商店](docs/studio.zh-CN.md#剧本书架与免费商店)取得的工程也可以先放进个人书架。

### 电脑上对戏，手机看沙盘

在电脑和手机上使用**同一个服务器网址**，分别登录同一个账号。在电脑团桌点击「连接副屏」，选择手机要显示的内容。用手机扫码，或在手机首页「连接副屏」粘贴配对内容，确认后即可打开。配对码有效期 5 分钟，也可以直接从手机团桌顶栏打开「副屏」。

副屏默认只读。沙盘、角色、骰盘、线索、战斗和主持视图按模块和席位权限显示，玩家不会因此看到主持人的私有内容。

| 入口 | 说明 |
| --- | --- |
| Web（含 Windows） | 在浏览器中打开服务器地址即可参团。Windows 独立客户端暂不对外开放，旧版 Flutter 客户端的功能已明显落后于网页版。 |
| [Android 下载](https://github.com/Slintchen/AgencyOS-Android/releases/tag/v0.4.0) · [HarmonyOS 下载](https://github.com/Slintchen/AgencyOS-HarmonyOS/releases/tag/v0.4.0) | 移动客户端独立发布。Android 提供 APK；鸿蒙 `0.4.0` 预发布附件是未签名 HAP，需自行签名后安装。 |

## 仓库关系

**只想自己搭一台跑团服务器？从主仓开始即可。** D&D 规则模块和剧本商店目录按需接入。构建手机客户端时，需要主仓的 Web 源码、共享移动层，以及目标系统的客户端仓库。

| 仓库 | 与主平台的关系 |
| --- | --- |
| [AgencyOS](https://github.com/Slintchen/AgencyOS) | 主仓：Web、服务端、模块 SDK、内置规则、剧本工作室和通用团示例。 |
| [AgencyOS-DND](https://github.com/Slintchen/AgencyOS-DND) | 可选规则模块「远征手册」，支持 D&D 5e 2014 / 2024。由管理员另行安装，遵循[模块自身的非商用与相同方式共享许可](https://github.com/Slintchen/AgencyOS-DND/blob/main/LICENSE)。 |
| [AgencyOS-Mobile](https://github.com/Slintchen/AgencyOS-Mobile) | 复用主仓 Web 界面，为 Android 和鸿蒙提供共享适配与测试工具，不是独立安装包。 |
| [AgencyOS-Android](https://github.com/Slintchen/AgencyOS-Android) | Android 原生宿主，结合主仓和共享移动层构建 APK。 |
| [AgencyOS-HarmonyOS](https://github.com/Slintchen/AgencyOS-HarmonyOS) | 鸿蒙原生宿主，结合主仓和共享移动层构建 HAP。 |
| [AgencyOS-Scenario-Store](https://github.com/Slintchen/AgencyOS-Scenario-Store) | 剧本商店的内容仓库，收录完整工程与封面。工程包含主持秘密，玩家请留意剧透。 |

各仓库的版本和许可分别管理。遇到问题但不知道该找哪个仓库？直接到[主仓 Issues](https://github.com/Slintchen/AgencyOS/issues) 反馈即可。公开发帖前请遮住邮箱、邀请码、配对码、私聊和未公开的剧本内容。

## 快速启动

以下步骤用于**本机开发或试用**。准备 Git、Node.js 22+ 和 npm。MongoDB 可以按下面的步骤安装。已有源码的读者直接在仓库根目录运行 `npm ci`。

```sh
git clone https://github.com/Slintchen/AgencyOS.git
cd AgencyOS
npm ci
```

### 1. 配置环境和数据库

首次运行时复制 `.env.example` 为 `.env`，已有配置不要覆盖。**下列方式选一种**，不要让两套数据库同时使用 `27017`。

**Windows（PowerShell）**，使用项目提供的便携 MongoDB：

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm run db:setup
npm run db:start
```

**Linux / macOS**，使用 Docker Compose 启动 MongoDB：

```sh
test -f .env || cp .env.example .env
docker compose up -d mongodb
```

**已有 MongoDB**：在 `.env` 设置 `MONGODB_URI`，跳过数据库安装与启动命令。

### 2. 创建首位平台 GM

**没有默认管理员密码。** 首次搭建时，用尚未注册的邮箱[创建平台 GM](docs/development.zh-CN.md#创建gm)。命令从环境变量 `GM_PASSWORD` 读取至少 10 位的密码，不会把已有玩家提升为 GM。

<details>
<summary>PowerShell 7</summary>

```powershell
$env:GM_PASSWORD = Read-Host '设置 GM 密码' -MaskInput
try {
  npm run create-gm -- --email gm@example.com --name 总经理
} finally {
  Remove-Item Env:GM_PASSWORD
}
```

</details>

<details>
<summary>Bash</summary>

```bash
(
  read -rsp '设置 GM 密码: ' GM_PASSWORD; echo
  export GM_PASSWORD
  npm run create-gm -- --email gm@example.com --name '总经理'
)
```

</details>

### 3. 启动 Web 和 API

```sh
npm run dev
```

打开 [本地首页](http://localhost:5173)，从 GM 入口登录，在「模块大厅 → 系统设置」管理开桌权限、发信邮箱和注册验证。普通注册创建的是玩家账号。可访问 [API 健康检查](http://127.0.0.1:3001/api/v1/health) 确认服务是否启动。

想试跑上面的示例？在 `.env` 加入以下配置并重启服务。也可通过系统设置安装[通用团 SDK 包](examples/modules/dice-chat/README.zh-CN.md#安装)，同一模块只选一种安装方式。

```dotenv
AGENCY_MODULES=./examples/modules/dice-chat/index.ts
```

## 部署

| 使用场景 | 指南 |
| --- | --- |
| 给固定小团体搭一台 Linux 服务器 | [简易部署](docs/deployment.zh-CN.md#简易部署)：构建项目、启动 MongoDB、配置首位 GM，用 Caddy 提供 HTTPS。 |
| 长期对公网提供服务 | [完整部署](docs/deployment.zh-CN.md#完整部署)：使用 systemd 管理进程，由 nginx 反向代理。 |
| 升级已有服务 | [打包更新与回滚](docs/packaged-deployment.zh-CN.md)；从模块 SDK `0.3.0` 之前升级，先看[角色卡迁移](docs/sheet-migration.zh-CN.md)。 |

不要把开发服务器、MongoDB 或 API 监听端口直接暴露给公网。由 HTTPS 入口转发 `/api/` 和 `/socket.io/`，其余请求交给 Web。**只把前端构建产物放进公开目录**，服务端仍需保留固定版本的规则资料。密钥与 `.env` 留在服务端。

## 开发与扩展

如果只是想换一张卡或加几条骰令，先试试通用团的样板和快捷骰。需要新的规则流程、界面或客户端时，再选对应的扩展入口。

| 我想…… | 从这里开始 |
| --- | --- |
| 修改平台或运行测试 | [开发指南](docs/development.zh-CN.md) · [Web](apps/web/) · [服务端](apps/server/) |
| 写规则模块 | [模块 SDK](docs/module-sdk.zh-CN.md) · [可运行的通用团示例](examples/modules/dice-chat/) · [模块安装](docs/module-sdk.zh-CN.md#14-服务器上的模块放置位置) |
| 设计主题 | [主题 SDK](docs/themes.zh-CN.md) · [线索板示例](examples/themes/coc7-clue-board/README.md) · [平台视觉规范](docs/visual-direction.md) |
| 接入自己的客户端 | [接入教程](docs/client-development.zh-CN.md) · [JavaScript](examples/client/README.md) · [PowerShell](examples/powershell/README.md) |
| 查询接口和兼容性 | [OpenAPI 快照](contracts/openapi-v1.json) · [错误码](contracts/errors-v1.json) · [变更日志](docs/api-changelog.zh-CN.md) · [兼容约定](docs/api-compatibility.zh-CN.md) |
| 配置可选服务 | [桌内配乐](docs/music-library.md) · [旧版调查配乐](docs/coc7-music.md) · [外部骰娘](examples/modules/dice-chat/DICE-BRIDGE-README.zh-CN.md) |

模块代码与服务端拥有相同权限，只安装可信来源的模块。开发客户端时，先查询目标服务器的 `GET /api/v1/protocol`，再看 `GET /api/v1/openapi.json`。仓库快照不包含所有选装模块的路由。

## 许可与署名

- **原创程序代码**使用 [AGPL-3.0-or-later](LICENSE)，另有关于署名、来源与名称的[附加条款](apps/web/public/licenses/AGPL-ADDITIONAL-TERMS.txt)。允许使用、修改、分发和商用。分发修改版或通过网络向他人提供修改版服务时，须向这些使用者提供对应的完整源码。
- **示例客户端和示例规则模块**使用 [MIT 许可](examples/LICENSE)。仅通过公开 API 通信的独立客户端不会因此受 AGPL 约束。
- **平台视觉、标识与指定美术**由[亚楠观光团团长](https://space.bilibili.com/14678542)创作，采用 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.zh-hans)。[Doby](https://github.com/doby00221-hub) 绘制了 [AgencyOS-64px 角色素材](apps/server/assets/character-packs/README.md)（CC0 1.0），并开发了首版[独立 Dice! 桥接](examples/modules/dice-chat/DICE-BRIDGE-README.zh-CN.md)。

规则书、译文、字体和第三方素材保留各自的权利与许可。《三角机构》归 Haunted Table 及相关作者所有，《克苏鲁的呼唤》归 Chaosium 及相关权利人所有。AgencyOS 是独立项目，与上述出版方没有官方隶属关系。

[完整许可与第三方声明](SOFTWARE_LICENSE.md) · [规则来源与知识库](knowledge-base/README.md) · [所有贡献者](https://github.com/Slintchen/AgencyOS/graphs/contributors)
