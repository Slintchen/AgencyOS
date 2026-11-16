# AgencyOS · 原生 Windows 客户端

[English](README.md) | **简体中文**

独立维护仓库为 **[triangle-agency-client-winui](https://github.com/Slintchen/triangle-agency-client-winui)**。本目录保留为平台迁移及兼容验证快照，后续 Windows 客户端开发以独立仓库为入口。

C# / WinUI 3，版本 **0.4.1**，P0 功能验收候选版。三角机构与独立 CoC7 DLC 使用第三方同样可用的公开 `/api/v1` 与事件协议。没有使用 WebView2 控件或 Chromium 运行时；Windows App SDK 附带的 WebView2 互操作／加载 DLL 不会启动浏览器。

## 构建与分发

Windows 下，在仓库根目录运行：

```powershell
npm run desktop:test
npm run desktop
npm run desktop:package
```

优先使用 `.tools/dotnet/dotnet.exe`，否则使用 PATH；锁定 SDK 10.0.404 和 Windows App SDK 2.6.5。输出 `dist/windows/AgencyOS/` 和 `AgencyOS-0.4.1-win-x64-preview.zip`。**完整解压文件夹**后运行 `AgencyOS.exe`，不能只复制 EXE。自包含包携带 .NET、Windows App SDK、PRI/XBF 和许可文件；未签名，没有安装器或自动更新。

Windows 11 为主验平台，Windows 10 21H2（19044）尽力兼容。Win10 实机、混合 DPI 及拔插副屏尚未实测，详见[验收记录](../../../docs/windows-client-p0-acceptance.zh-CN.md)。

0.4.1 起，分发目录固定为：

```text
AgencyOS/
  AgencyOS.exe   双击启动
  app/           程序、运行库、主题和语言资源
  docs/          中英文使用说明
  licenses/      许可文件
```

`app/af-ZA`、`app/zh-CN` 等是 WinUI 运行库的控件语言资源，须与对应 DLL 保持相对位置，不能单独移动到 `tran/`。它们不表示 AgencyOS 已翻译为所有这些语言。根目录入口只负责启动子目录中的原生程序，启动后即退出。账号资料仍使用原位置，升级无需迁移；请完整解压新版到一个新文件夹，勿与旧版文件混放。

## P0 功能

- 玩家入职、服务端核验身份与权限、双模式切换、可选 Windows 用户加密记住登录、旧服务器兼容与会话过期处理。
- TA 工作台、特工完整编辑（关系、补给、自定义轨道／计数器、入职问答等）、顺序标记工作生活轨道、GM 时间分配与文档特许；发布／编辑任务、报名、通讯、QA 改骰、报告审核与统一结算，以及不划去其他轨道的奖励成长。
- CoC7 五组选一、购点建卡、职业技能与背景、十格背包、六武器槽及自定义武器、服务端资产计算；剧本发布编辑、审卡、进退调查、公开／私密聊天与检定、背包、KP 状态与两种成长；不完整 NPC 编辑、文本预览导入与仅 KP 可见的 NPC 检定。
- 内部邮件、公告页与重要公告确认。
- CoC7 公共／私聊自定义骰、燃运预览与确认、文字／公共图片撤回、KP 选择 NPC 发言；战斗部署（阵营、装备、火器准备、护甲、弹药、突袭）与攻击、应对、确认结算、装填、急救、结束行动及 KP 控制。旧服务器按能力显示入口，战斗冲突保留原请求与版本。
- 七类分离面板、最多四张调查员卡、共享状态与单一房间订阅、独立窗口继续同步、停靠占位、置顶、快捷键、账号范围内布局恢复、DIP 定位及工作区钳制。
- 公开离线快照白名单、只读重启、到期移除与主动重新联网；聊天／私聊响应不落磁盘。无有效快照时显示不可用，不越权获取。
- 按服务器／账号／规则模式隔离的 DPAPI 加密输入与待确认请求；恢复中心跨重启、保留冲突，仅对接口支持的安全重放提供主动重试。公共发言与公共掷骰不自动重发。注销清除双模式资料并撤销迟到写入。
- 纸墨主题、跟随系统、可关闭的系统材质、本机背景及可见度、减少动效、样式与状态预览、行内错误和限流倒计时。背景不上传，整体布局固定。

P1 按决定暂缓：档案阅读、媒体上传、Excel、BGM、导出界面。原生功能范围不代表已与 Web 完全一致。

## 恢复、隐私与诊断

输入在停止键入 350 毫秒后保存，正常关闭时立即刷新。突然结束进程可能丢失最后尚未刷新的文字。请求在发送前加密留档；结果不明时须到恢复中心核对后再处理，不会偷偷替换操作编号或版本。编辑请求可能包含待提交的完整资料字段，它与服务端响应缓存分开。密码、令牌与音乐 cookies 不进入恢复文件。

正式版资料位于 `%LOCALAPPDATA%/TriangleAgencyClient`；Debug 使用程序旁的 `dev-profile`。凭据与恢复文件由当前 Windows 用户 DPAPI 加密；设置、布局和获准 SQLite 快照是本机数据，不是加密备份。诊断只保留有上限的事件名称、时间与耗时；启动故障记录异常类型、HResult 和堆栈，不记录请求正文。不要把整个本机数据目录作为问题反馈上传。

## 开发验证

```powershell
npm run db:start
npm run verify:csharp-client
```

隔离 C# 验证器通过 HTTP 和真实 TA Socket.IO 跑通两套规则，实际响应按 OpenAPI 校验，最后仅删除自己的临时库。目前证据为 **90 项 Core 断言、64 种已校验响应操作**。参见[实施状态](../../../docs/windows-client-status.md)、[公开兼容政策](../../../docs/api-compatibility.zh-CN.md)、[原方案](../../../plans/winui-client/INDEX.md)和[用户决定](../../../plans/winui-client/DECISIONS.md)。

本轮不部署生产服务。旧服务器需要后续同步公开离线快照接口，才能使用离线导出；旧版登录和核心操作保持兼容。
