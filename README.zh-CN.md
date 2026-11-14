# 三角机构 · AgencyOS 跑团平台

[English](README.md) | **简体中文**

面向 **《三角机构》** 的非官方跑团平台，包含独立 **CoC7「直面深渊」** 模块。项目包含独立API服务端与Web客户端；桌面客户端尚未开发，第三方客户端可使用同一套版本化接口。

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

## 文档

| 文档 | English | 简体中文 |
| --- | --- | --- |
| 项目介绍 | [README](README.md) | [项目说明](README.zh-CN.md) |
| 开发与部署 | [Guide](docs/development.md) | [开发指南](docs/development.zh-CN.md) |
| 第三方客户端 | [Tutorial](docs/client-development.md) | [接入教程](docs/client-development.zh-CN.md) |
| 可运行HTTP示例 | [Example](examples/client/README.md) | [示例说明](examples/client/README.zh-CN.md) |

现有详细参考为中文：[TA API](apps/server/API.md)、[CoC7 API](apps/server/COC7_API.md)、[知识库](knowledge-base/README.md)、[TA验收](docs/verification.md)、[CoC验收](docs/coc7-verification.md)。`GET /api/v1/openapi.json` 提供路由目录和部分字段结构，不是可直接生成完整客户端的完备规范。

## 目录与检查

```text
apps/server/       Fastify、MongoDB与TA Socket.IO服务端
apps/web/          React / TypeScript / Vite客户端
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

测试需要MongoDB，会使用并清理独立命名的测试数据库。编写本文时最近一次功能回归 **42项通过**，范围见有日期的验收记录；这不代表配置了CI或存在公开生产站点。

## 许可与署名

原创程序代码采用 **GPL-3.0-or-later**，见 [LICENSE](LICENSE) 与[软件和第三方材料边界](SOFTWARE_LICENSE.md)。字体、规则书、译文及第三方资产保留各自权利与许可。HarmonyOS Sans署名集中在站点「关于平台」页面，亦可查看[原始字体许可](apps/web/public/fonts/harmonyos-sans/LICENSE.txt)。

《三角机构》属于Haunted Table及相关作者，《克苏鲁的呼唤》属于Chaosium及相关权利人；项目与出版方没有官方隶属关系。来源优先级和固定版本见[知识库](knowledge-base/README.md)。不得将第三方规则改授软件协议，或向客户端公开仅供服务端使用的原稿。
