# AgencyOS · Windows 客户端

[English](desktop.md) | **简体中文**

**Windows 独立客户端暂不对外开放。** 旧版 Flutter 客户端的功能已明显落后于网页版。参加游戏时，请直接用浏览器打开主持人提供的服务器地址，无需安装桌面客户端。

## C# 参考客户端

以下步骤仅供有权访问旧版 WinUI 工程的开发者使用。该工程的 C# Core 用于独立验证[公开契约](api-compatibility.zh-CN.md)，不是玩家安装指南。

联调平台变更时，先在独立目录检出要验证的 WinUI 版本。启动本机测试 MongoDB，准备 .NET SDK 10.0.404，然后在平台根目录运行：

```powershell
$env:AGENCY_WINUI_ROOT = "C:\path\to\triangle-agency-client-winui"
npm run verify:csharp-client
```

验证脚本会启动隔离 API，让独立客户端经 HTTP 和 Socket.IO 跑业务流程，按公开契约校验实际 JSON 响应，最后清理临时库。平台 CI 逐次运行 PowerShell 独立客户端验证。两个仓库均为私有，原生联调作为单独检查运行。

[WinUI 历史验收](windows-client-p0-acceptance.zh-CN.md) · [Electron 原型存档](desktop-electron-archive.zh-CN.md)
