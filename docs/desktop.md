# AgencyOS · Native Windows client

**English** | [简体中文](desktop.zh-CN.md)

Builds, Core tests, portable packaging and Windows CI live in the [standalone WinUI repository](https://github.com/Slintchen/triangle-agency-client-winui). Its [README](https://github.com/Slintchen/triangle-agency-client-winui/blob/main/README.md) has the current commands, requirements and supported Windows versions. The app uses the same [public contract](api-compatibility.md) as third-party clients.

To test the native Core against a platform change, check out the desired WinUI revision separately. With local test MongoDB running and .NET SDK 10.0.404 available, run from the platform root:

```powershell
$env:AGENCY_WINUI_ROOT = "C:\path\to\triangle-agency-client-winui"
npm run verify:csharp-client
```

The fixture starts an isolated API, runs the external project's workflow over HTTP and Socket.IO, validates real JSON responses against the platform contract and removes the temporary database. Platform CI runs the PowerShell equivalent on each change. The native integration is a separate check because the two repositories are private.

[Historical WinUI acceptance](windows-client-p0-acceptance.md) · [Retired Electron prototype](desktop-electron-archive.md)
