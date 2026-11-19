# 三角机构 · AgencyOS 跑团平台

[English](README.md) | **简体中文**

面向 **《三角机构》** 的非官方跑团平台，包含独立 **CoC7「直面深渊」** 模块。项目包含独立 API 服务端、Web 与开发中的 **C# / WinUI 3 原生 Windows 客户端**；第三方客户端使用同一套版本化接口。Electron 原型已停止推进。

原生 Windows 客户端现单独维护于 **[triangle-agency-client-winui](https://github.com/Slintchen/triangle-agency-client-winui)**，提供 [English](https://github.com/Slintchen/triangle-agency-client-winui/blob/main/README.md) 与[简体中文](https://github.com/Slintchen/triangle-agency-client-winui/blob/main/README.zh-CN.md)说明。平台仓库迁移期保留 Windows 兼容验证副本；独立的 [Qt 客户端](https://github.com/Slintchen/triangle-agency-client-qt)有自己的实现和文档。

![企业风格首页](docs/verification/homepage.jpg)

## 功能

- 企业首页、员工入职、独立GM登录、工作台、内部邮件、公告及按权限过滤的档案。
- 三角机构：玩家唯一角色卡、ARC能力、QA、立绘、工作／生活轨道、文档解锁与特许；任务招募、外勤图文通讯、服务端掷骰、个人报告与GM统一结算。
- 直面深渊：多调查员卡、五组属性选一、购点剧本、Excel导入、职业模板、资产、背包与开团前强制审卡。
- CoC调查：私有NPC与本机OCR、百分骰、成长、状态公告、私聊及私骰、记录导出、KP可选消息样式及网易云API Enhanced背景音乐。

两个模块共享账号，**不共享角色资源和任务数据**。叙事条件与未决规则仍由GM／守密人裁定；项目不建设通用规则引擎，也不声称自动执行整本规则书。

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

没有默认管理员密码。GM通过服务端命令创建，普通注册只能成为玩家。账号创建、配置、必要来源文件和部署见[开发指南](docs/development.zh-CN.md)。

音乐是可选服务，见[音乐部署](docs/coc7-music.md)。`npm run dev` 不会启动该独立服务。守密人可选择[用本人的网易云Cookie登录](docs/music-cookie.zh-CN.md)，按账号权限请求完整音源，包括具备授权的VIP歌曲；保存凭证需配置服务端加密密钥，Cookie不会发送给玩家。未部署音乐服务时应取消 `COC7_NETEASE_API_URL` 配置，已标注的公开外链回退不保证所有曲目可播。

自定义骰、燃运、撤回、NPC 发言和战斗轮见 [CoC7 调查功能说明](docs/coc7-play.zh-CN.md)。

## Excel 人物卡（CoC7）

玩家可从 `.xlsx` 人物卡导入调查员（最大 4 MB）。支持的模板：

| 模板 | 识别依据 | 读取方式 |
| --- | --- | --- |
| COC七版半自动人物卡 v1.9.5（移动端） | “人物卡”表布局 | 固定单元格 |
| COC七版规则空白卡 18.11.1 | “更新说明”版本号 18.11.1 | `.st` 骰娘指令 + 技能表头 + 标签 |
| COC七版规则空白卡 CY23 Plus Final | “建卡”表含 CY23 | 同上 |
| 洛版空白卡 v10（洛儿 2025/10/10 更新） | “忠诚伙伴”表或洛儿署名 | 同上 |
| 其他含已计算 `.st` 指令的人物卡 | — | 同上（通用读取） |

- 导入八项属性、幸运、HP／MP／SAN、身份信息、技能（含职业／兴趣／成长分项）、专长、背景、背景故事、物品与武器；各模板覆盖范围略有不同。
- 职业按表格的职业序号确定（共 366 个职业，含 18.11.1 补充职业与洛版扩展职业），表格“职业”格填入人物卡的“职业名称”。
- 表格缺少或超出范围的数值会列出，由玩家手动补填；技能分配会对照职业与建卡规则自动检查，结果只作提示，保存在卡上供守密人审卡。超过 99 的属性照常导入，审卡时标红。
- 只读取已保存的公式结果；含宏、加密或超大内容的文件会被拒绝。

详细说明见 **[Excel 人物卡支持列表](docs/coc7-xlsx-support.md)**。

## 文档

| 文档 | English | 简体中文 |
| --- | --- | --- |
| 项目介绍 | [README](README.md) | [项目说明](README.zh-CN.md) |
| 开发与部署 | [Guide](docs/development.md) | [开发指南](docs/development.zh-CN.md) |
| 第三方客户端 | [Tutorial](docs/client-development.md) | [接入教程](docs/client-development.zh-CN.md) |
| 可运行HTTP示例 | [Example](examples/client/README.md) | [示例说明](examples/client/README.zh-CN.md) |

现有详细参考为中文：[TA API](apps/server/API.md)、[CoC7 API](apps/server/COC7_API.md)、[知识库](knowledge-base/README.md)、[TA验收](docs/verification.md)、[CoC验收](docs/coc7-verification.md)、[Excel 人物卡支持列表](docs/coc7-xlsx-support.md)。`GET /api/v1/openapi.json` 提供版本化的请求／返回字段、错误、文件与事件契约，仓库快照见 `contracts/openapi-v1.json`。

## 目录与检查

```text
apps/server/       Fastify、MongoDB与TA Socket.IO服务端
apps/web/          React / TypeScript / Vite客户端
apps/windows/      C# / WinUI 3 原生客户端、共享状态与可分离窗口
apps/desktop/      停用的 Electron 原型，不参与正式构建
examples/client/   无外部依赖的HTTP示例
docs/              开发、接入与验收文档
knowledge-base/    规则摘要、引用与设计决策
sources/           固定版本服务端资料，含剧透
scripts/           数据库、音乐与知识库工具
```

```powershell
npm run build
npm test
npm run kb:validate
```

测试需要 MongoDB，会使用并清理独立命名的测试数据库。服务端回归基线 **50 项通过**，原生 Core 检查 **90 项通过**；独立 C# 流程校验了 64 种公开接口响应。仓库已配置 CI，当前本地结果不代表远程 CI 已运行，详见[客户端实施状态](docs/windows-client-status.md)。

## 许可与署名

原创程序代码采用 **GPL-3.0-or-later**，见 [LICENSE](LICENSE) 与[软件和第三方材料边界](SOFTWARE_LICENSE.md)。字体、规则书、译文及第三方资产保留各自权利与许可。HarmonyOS Sans署名集中在站点「关于平台」页面，亦可查看[原始字体许可](apps/web/public/fonts/harmonyos-sans/LICENSE.txt)。

《三角机构》属于Haunted Table及相关作者，《克苏鲁的呼唤》属于Chaosium及相关权利人；项目与出版方没有官方隶属关系。来源优先级和固定版本见[知识库](knowledge-base/README.md)。不得将第三方规则改授软件协议，或向客户端公开仅供服务端使用的原稿。

## 官方项目客户端与接口兼容

运行 `npm run desktop`；Windows 打包用 `npm run desktop:package`。参见[客户端指南](docs/desktop.zh-CN.md)、[完整公开契约](contracts/openapi-v1.json)、[兼容约定](docs/api-compatibility.zh-CN.md)、[独立 PowerShell 客户端](examples/powershell/README.zh-CN.md)。官方与第三方平等接入业务 API。
