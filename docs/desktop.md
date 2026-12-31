# AgencyOS · Windows client

**English** | [简体中文](desktop.zh-CN.md)

**The standalone Windows client is not currently available to the public.** The older Flutter version lacks many features of the current web app. To join a session, open the server address your host shared in a browser. No desktop installation is required.

## C# reference client

The following steps are for developers with access to the earlier WinUI project. Its C# Core independently checks the [public contract](api-compatibility.md). These are not installation instructions for players.

To test that Core against a platform change, check out the desired WinUI revision separately. With local test MongoDB running and .NET SDK 10.0.404 available, run from the platform root:

```powershell
$env:AGENCY_WINUI_ROOT = "C:\path\to\triangle-agency-client-winui"
npm run verify:csharp-client
```

The fixture starts an isolated API, runs the external project's workflow over HTTP and Socket.IO, validates real JSON responses against the platform contract and removes the temporary database. Platform CI runs the PowerShell equivalent on each change. The native integration is a separate check because the two repositories are private.

[Historical WinUI acceptance](windows-client-p0-acceptance.md) · [Retired Electron prototype](desktop-electron-archive.md)
