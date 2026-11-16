# AgencyOS · 原生 Windows 客户端

[English](desktop.md) | **简体中文**

当前维护入口为 **[triangle-agency-client-winui](https://github.com/Slintchen/triangle-agency-client-winui)**，其根目录 README 提供不依赖平台源码的构建／测试／打包命令。本仓库的 `apps/windows` 是迁移期兼容验证快照。

官方项目客户端现采用 **C# / WinUI 3**。用户于 2026-11-15 因内存占用反馈停止推进 Electron 原型。

[构建、运行、打包及当前限制](../apps/windows/README.zh-CN.md) · [实施状态](windows-client-status.md) · [用户决定与原始方案](../plans/winui-client/DECISIONS.md)

仓库根目录执行 `npm run desktop:test`、`npm run desktop`、`npm run desktop:package`。需要 Windows 与 .NET 10 SDK。免安装输出在 `dist/windows/AgencyOS/`，保留完整目录后运行 `AgencyOS.exe`。

当前是首轮原生实现，P0 仍有待验收项目，尚未覆盖 Web 全部功能。Windows 11 主验、Windows 10 21H2 尽力兼容，P1 后续。允许可关闭的系统材质效果，正文保留实色底。全部业务与第三方使用同一公开接口。

[Electron 旧说明](desktop-electron-archive.zh-CN.md)仅作历史留档，其中 Electron 命令不再代表正式构建流程。
