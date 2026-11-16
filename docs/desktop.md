# AgencyOS · Native Windows client

**English** | [简体中文](desktop.zh-CN.md)

The active maintenance repository is **[triangle-agency-client-winui](https://github.com/Slintchen/triangle-agency-client-winui)**. Its root README documents standalone build/test/package commands without a platform checkout. The `apps/windows` tree here is the migration compatibility snapshot.

The official project client now uses **C# / WinUI 3**. The Electron prototype was retired on 2026-11-15 following the user's memory-usage feedback.

[Build, run, package and current limitations](../apps/windows/README.md) · [Implementation status](windows-client-status.md) · [User decisions and source plans](../plans/winui-client/DECISIONS.md)

From the repository root: `npm run desktop:test`, `npm run desktop`, `npm run desktop:package`. Windows and .NET 10 SDK are required. Output is a self-contained x64 folder at `dist/windows/AgencyOS/`; retain the whole folder and launch `AgencyOS.exe`.

The native client is an initial implementation with outstanding P0 acceptance, not a feature-complete replacement for Web. Windows 11 is the primary test platform; Windows 10 21H2 is best effort. P1 remains deferred. Optional system material is permitted; document content remains opaque. All business operations use the same public API as third-party clients.

The [old Electron write-up](desktop-electron-archive.md) is retained as history. Its Electron build commands no longer describe the active release pipeline.
