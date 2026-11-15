# AgencyOS · 原生 Windows 客户端

[English](README.md) | **简体中文**

C# / WinUI 3 取代已停止推进的 Electron 原型。本目录是**首轮原生实现，不代表 P0 全部验收完成**。没有使用 WebView2 控件，也不携带 Chromium 内核；Windows App SDK 仍会附带部分 WebView2 互操作／加载 DLL，它们不会启动浏览器。游戏操作均使用第三方同样可用的 `/api/v1` 和 TA Socket.IO 协议。

## 构建与运行

需要 Windows 和 .NET SDK **10.0.404**（或兼容的 10.0.4xx 补丁）。NuGet 依赖集中锁定；已验证命令行构建，不要求安装 Visual Studio。仓库根目录：

```powershell
npm run desktop:test
npm run desktop
npm run desktop:package
```

脚本优先使用项目 `.tools/dotnet/dotnet.exe`，否则使用 PATH 中的 SDK。打包输出 `dist/windows/AgencyOS/` 及同级带版本号的预览 ZIP；完整解压目录后双击 `AgencyOS.exe`。未签名，无安装器、自动更新或后台服务。自包含版会携带 .NET 与 Windows App SDK，因此不应理解为一个很小的单文件程序。

Windows 11 是主验平台，Windows 10 21H2 尽力兼容（最低目标 19044）；本轮没有 Windows 10 实机或物理拔插副屏的验收证据。

## 当前可用范围

- 原生登录、HTTPS 服务器设置（本机可 HTTP）、双模式切换、服务端身份、可选的 Windows 当前用户 DPAPI 加密会话保存。
- TA 工作台、任务、聊天、掷骰与报告；档案编辑支持 GM 选卡、初始 QA、ARC 联动能力、描述与核定资源。CoC 档案支持职业本职勾选与加点、结构化背景、十格背包、六武器槽、自定义武器属性，以及服务端计算的资产／装备预览。未保存输入在本次进程内随页面切换保留，注销时清除。
- CoC 调查中可展示／使用物品，使用时须明确是否为消耗品；KP 可添加、遗失／损坏物品，并直接加成长或掷成长骰。变更通过公开接口公告；明确重试保留原操作编号和内容，不自动重投。密语刷新保留输入，支持私密百分骰检定。
- 七类分离面板；最多四张不同调查员卡；支持置顶、停靠、共享状态、代数令牌防串台、显示器工作区钳制与位置保存。
- 单个 TA Socket.IO 连接（入房回执与 REST 恢复）、单个 CoC 轮询所有者；可选系统材质，可选择本机 PNG／JPEG 背景并调整可见度，不上传、不改变布局。正文面板保持实色，高对比度禁用装饰透明与背景图。
- 通过[公开离线导出](../../../docs/offline-snapshots.zh-CN.md)保存角色卡、目录和摘要的 SQLite 快照；原 CoC `private, no-store` 响应仍不落盘。选择记住登录且令牌／快照均有效时可离线重启查阅；退出时清理并撤销后台写入。

0.2.1 升级到明确的资源白名单时，会一次性清除旧磁盘缓存，需要联网重新取得允许保存的快照；已保存的登录凭据和外观偏好保留。公开聊天与私聊均不写入离线缓存。

## 尚待完成的 P0

详见[实施状态](../../../docs/windows-client-status.md)。TA 关系／补给／自定义轨道编辑与工作生活操作、跨重启的草稿与待确认写入恢复、完整停靠占位／快捷键／控件库／无障碍，以及最大化正常边界、DPI 与热插拔实机矩阵、性能目标仍待实现或验收。房间流目前仍跟随主窗房间生命周期。Core 流程通过不能替代完整 UI 验收，也不代表已与 Web 功能完全一致。本轮客户端迭代不部署线上接口。

P1 已依用户决定推迟：档案阅读、图片／媒体、Excel、BGM、导出界面。P2 的拖出标签、深链和主题编辑器未实现。

## 架构与验证

Core 无 UI 引用；App 层提供 `IStateHub.Subscribe(DispatcherQueue, ...)` 适配以及窗口、DPAPI 和原生控件。单进程共享一个 DI 容器，分离窗不独立拉取或轮询。网络错误不会自动重发公共聊天和骰子；409 保留表单并要求重新核对。

```powershell
npm run db:start
npm run build --workspace @triangle/server
npm run verify:csharp-client
```

独立 C# 验证器在临时 MongoDB 库中跑通两套规则从登录到结束的流程，涵盖真实 Socket.IO、报告与结算；实际响应按 OpenAPI 校验，随后仅清除该临时库。账号凭据不提交仓库。另见[公开兼容政策](../../../docs/api-compatibility.zh-CN.md)、[原方案](../../../plans/winui-client/INDEX.md)和[用户决定](../../../plans/winui-client/DECISIONS.md)。
