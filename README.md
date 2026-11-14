# 三角机构 · AgencyOS 跑团平台

《三角机构》专用平台，包含独立 MongoDB 服务端与 Web 客户端。桌面客户端暂不开发，后续可直接使用 `/api/v1` 与 Socket.IO 接口。

另含用户指定的独立 CoC7 DLC **直面深渊**：玩家／GM 侧栏确认后进入 `/coc`，使用独立调查员与剧本数据。CoC 模式允许多张卡，三角机构仍一人一卡。规则来源与建卡约定见 [CoC7 知识库](knowledge-base/coc7/README.md)，接口见 [CoC7 API](apps/server/COC7_API.md)。

CoC 属性已按用户更正改为原书的 3D6／2D6+6 掷骰分布，保留五组选一。剧本内有仅守密人可见的简版 NPC，支持文本与本机离线 OCR 预览、暗骰／公开检定及武器伤害。用户提供的核心规则书已生成本地按页 Markdown，来源说明见 [CoC7 核心书](sources/coc7-core-v1.2.1/README.md)。

## 本地启动

```powershell
npm install
npm run db:setup
npm run db:start
npm run dev
```

打开 [本机 Web](http://localhost:5173)。GM 账号通过服务端命令创建，没有默认管理员密码；具体命令、环境变量、构建及数据路径见 [开发与配置](docs/development.md)。

## 功能

- 直面深渊 DLC：五组属性选卡、独立幸运、购点建卡、指定 Excel 人物卡导入及来源声明；守密人发布剧本、设购点上限及人物建议，玩家选卡加入；调查房间图文通讯、百分骰与奖励／惩罚骰、状态管理、记录导出及封存。

- 世界观企业首页：机构介绍、职能部门、员工入职、员工登录、管理员登录。
- 三种认证页面共用机构语录公共 API：随机首条，每 8 秒轮播，乱码过渡与减少动态效果支持。
- 员工／总经理工作台：登录后总览个人状态、任务与报告待办、未读邮件及公告；摘要直达操作，独立聚合 API 可供后续客户端复用。
- 员工“公开档案”／GM“全部档案”：以用户指定的小侠语雀译本为主，收录 414 篇新译与 358 个旧译补充单元；公开、个人授权、GM 和模组资料由服务端分层过滤。
- 外勤“规则速查”：支持关键词、拼音／首字母、近似词与旧译名搜索，直接在外勤中阅读规则；76 项术语含 27 项初始能力统一新译名，历史快照与英文数据 ID 保留。
- 玩家唯一角色卡：ARC、QA、能力、补给、关系、成长轨和立绘；GM 档案书架及编辑。
- Playwall 文档：按三条成长轨道的代码格解锁，员工可点格阅读，GM 可核定其他条件授权；未解锁正文由服务端隔离。
- GM 创建任务、设定时间和人数，玩家主动领取；开始任务后建立外勤界面。
- 房间图文通讯、服务端 6d4 和骰记录、聊天历史及 TXT／JSON 导出。
- 每位参与玩家分别提交任务报告，由 GM 审阅并统一结算，防止重复发奖。
- 内部邮件：员工互发、收件箱／已发送、独立未读状态与回复；GM 可向全体员工群发。
- 机构公告：GM 发布一般／重要公告，重要公告自动置顶；员工进入工作区须逐条确认未读的重要公告。
- 数据、会话和图片（GridFS）均存于 MongoDB；本机安装与 Docker 两种数据库运行方式。

## 项目资料

- **阅读入口：**[知识库导航](knowledge-base/README.md)
- **后续开发依据：**[平台需求与领域模型](knowledge-base/08-platform-design.md)
- **规则疑点：**[待核事项](knowledge-base/09-open-questions.md)
- **原始资料：**[上游仓库副本](sources/triangle-agency-zh/README.md)
- **参考图映射：**[角色卡与报告字段](docs/reference-fields.md)
- **验收要求：**[业务与权限验收](docs/acceptance.md)
- **执行结果：**[本地验证记录与预览](docs/verification.md)
- **客户端接口：**[HTTP 与 Socket.IO API](apps/server/API.md)
- **视觉依据：**[第一方风格来源](docs/visual-direction.md)

来源为 [p33333333333333l/triangle-agency-zh](https://github.com/p33333333333333l/triangle-agency-zh)，中文交付版 `v22`，固定提交 `7f6d52f40bbd3ff1a6c383ba2431c9aecda283b1`。获取日期为 `2026-11-05`。知识库中的来源 ID、原文行号和链接均针对该提交。

## 目录

```text
sources/triangle-agency-zh/   上游完整 Git 克隆，保留授权和原稿
apps/server/                Fastify + MongoDB + Socket.IO 服务端
apps/web/                   React + TypeScript Web 客户端
docs/                       启动配置、字段映射、视觉方向和验收要求
knowledge-base/              自行归纳的规则、平台研究及阅读记录
knowledge-base/data/         版本清单、来源索引、ARC 目录、核心规则数据
scripts/kb.mjs               无第三方依赖的索引、检索与校验工具
.tools/                     项目便携 Git 与 MongoDB，不纳入源码
var/mongodb/                本地数据库及日志，不纳入源码
```

## 本地查询

在项目根目录使用已安装的 Node.js：

```powershell
node scripts/kb.mjs search "力竭"
node scripts/kb.mjs show TA.018
node scripts/kb.mjs search "天气事件" --scope gm
node scripts/kb.mjs show H4 --unlock H4
node scripts/kb.mjs validate
```

默认检索范围为玩家规则。`--scope all` 会包含完整 Playwall 剧透；这些过滤仅帮助本地阅读，不能替代服务端权限控制。

系统 PATH 中未找到 Git，因此在 `.tools/` 中放置了官方便携版 MinGit `2.56.0.4`，下载包 SHA-256 已与 GitHub 发布记录核对；未修改系统 PATH。更新上游可使用：

```powershell
& .\.tools\mingit\cmd\git.exe -C sources/triangle-agency-zh fetch origin
```

更新工作树前应比较提交差异；更新后重新构建索引、复核知识库，再运行校验。`build` 会将来源基线更新为当前克隆的 HEAD，不会自动证明摘要仍然准确。

## 资料边界

这是非官方中文资料的研究整理。上游对其有权授权的中文翻译、整理等材料采用 CC BY-NC-SA 4.0，并在 [NOTICE](sources/triangle-agency-zh/NOTICE.md) 中明确排除了不属于维护者的第三方权利。知识库保留来源和非官方标识；这些文件不构成平台整体已获公开分发或商业使用授权的声明。当前整理仅用于本地规则研究。

## 软件许可

本项目原创程序代码采用 **GPL-3.0-or-later**，完整条款见 [LICENSE](LICENSE)，适用范围与第三方材料说明见 [SOFTWARE_LICENSE.md](SOFTWARE_LICENSE.md)。字体、规则书、译文及参考资料继续适用各自的许可与权利声明。网站的「关于平台」页面集中展示字体使用与许可信息。
