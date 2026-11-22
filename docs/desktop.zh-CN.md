# AgencyOS · 原生 Windows 客户端

[English](desktop.md) | **简体中文**

[独立 WinUI 仓库](https://github.com/Slintchen/triangle-agency-client-winui)负责构建、Core 测试、免安装打包和 Windows CI。当前使用命令、环境要求和支持的 Windows 版本见[中文 README](https://github.com/Slintchen/triangle-agency-client-winui/blob/main/README.zh-CN.md)。客户端与第三方应用使用同一份[公开契约](api-compatibility.zh-CN.md)。

联调平台变更时，先在独立目录检出要验证的 WinUI 版本。启动本机测试 MongoDB，准备 .NET SDK 10.0.404，然后在平台根目录运行：

```powershell
$env:AGENCY_WINUI_ROOT = "C:\path\to\triangle-agency-client-winui"
npm run verify:csharp-client
```

验证脚本会启动隔离 API，让独立客户端经 HTTP 和 Socket.IO 跑业务流程，按公开契约校验实际 JSON 响应，最后清理临时库。平台 CI 逐次运行 PowerShell 独立客户端验证。两个仓库均为私有，原生联调作为单独检查运行。

[WinUI 历史验收](windows-client-p0-acceptance.zh-CN.md) · [Electron 原型存档](desktop-electron-archive.zh-CN.md)
