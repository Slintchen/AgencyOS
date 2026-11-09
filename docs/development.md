# 本地开发与服务配置

此项目使用 Node.js（22 或更新版本）、npm、MongoDB；Web 为 React/Vite，服务端为 Fastify、Socket.IO 与 MongoDB 原生驱动。API 版本前缀 `/api/v1` 可由后续桌面客户端直接复用。

## Windows 本地启动

在项目根目录执行：

```powershell
npm install
npm run db:setup
npm run db:start
npm run dev
```

`db:setup` 从 MongoDB 官方分发站下载固定版本 Windows 社区版，按官方 SHA-256 校验后解压到 `.tools/mongodb/`；不注册系统服务、不改 PATH。已经存在时复用安装。`db:start` 只监听 `127.0.0.1:27017`，持久数据位于 `var/mongodb/data/`，日志为 `var/mongodb/mongod.log`。

开发地址：Web `http://localhost:5173`，API `http://127.0.0.1:3001/api/v1`。开发代理统一转发 API 与 Socket.IO，Web 不需要直接持有数据库凭据。

```powershell
npm run db:status
npm run db:stop
```

停止数据库会保留数据。停止操作只针对本项目启动并记录的 MongoDB 进程；如果同一端口已有其他实例，脚本不会自动终止它。

如果使用 Docker，可改用 `docker compose up -d mongodb`，不需要同时运行便携 MongoDB。两个方案都使用同一个本机端口，请只启动一个。

## 配置

复制 `.env.example` 为 `.env` 可覆盖本地默认值。`npm run dev` 与根目录 GM 创建命令会读取该文件。密码与远程 MongoDB 连接凭据只放环境变量或未跟踪的 `.env`，不提交到仓库。

| 变量 | 默认值／作用 |
| --- | --- |
| MONGODB_URI | `mongodb://127.0.0.1:27017/triangle_agency` |
| HOST | `127.0.0.1` |
| PORT | `3001` |
| WEB_ORIGIN | 两个本机开发 Web 地址，以逗号分隔 |
| SESSION_TTL_DAYS | 7；会话令牌只在数据库保存哈希 |
| TEST_MONGODB_URI | 集成测试 MongoDB 地址；测试使用独立数据库 |

## 创建 GM

普通员工入职只创建玩家身份和唯一角色卡。GM 不开放网页注册，使用服务端命令创建：

```powershell
# PowerShell 7；密码输入不回显，至少 10 位。
$env:GM_PASSWORD = Read-Host '设置 GM 密码' -MaskInput
try {
  npm run create-gm -- --email gm@example.com --name 总经理
} finally {
  Remove-Item Env:GM_PASSWORD
}
```

命令不会自动提升已有玩家为 GM，也不会重置已有密码。创建后从首页“管理员登录”进入。没有固定默认密码。

## 构建与检查

```powershell
npm run build
npm test
npm run kb:validate
```

集成测试需要 MongoDB 已运行，并会使用独立命名的测试数据库。应用数据与测试数据隔离。Web 输出在 `apps/web/dist/`；服务端输出在 `apps/server/dist/`。

生产运行服务端可用 `npm run start:server`。实际部署时，使用 HTTPS 反向代理服务 Web 静态文件、`/api` 和 `/socket.io`，配置真实 Web 来源以及带认证的 MongoDB 连接。项目内默认 MongoDB 配置是本机开发配置，不对公网暴露数据库。

规则文档服务启动时会校验固定来源并导入 MongoDB。部署服务端需同时保留项目 `knowledge-base/data/` 与 `sources/triangle-agency-zh/最终交付_v22/triangle_agency_zh.md`，不将它们放入 Web 静态目录。Vite 只开放 Web 源码与客户端依赖，并拒绝原稿、索引及服务端 workspace 别名路径。

## 当前规则自动化边界

普通骰在服务端生成和留档，当前处理基本 6d4、相关素质力竭、额外力竭、三重升华及混沌。任务奖励按 GM 最终核定的结果和报告质量结算；个人报告不会重复触发团队奖励。

Playwall 已实现按成长轨道代码格授予阅读许可和按个人权限阅读正文，其他条件可由 GM 核定授权。隐藏骰、文档内的成长／退休效果、QA 改骰的复杂时序及异常特殊规则仍依知识库与 GM 裁定，不能把当前界面误认为全书规则已经全部自动化。
