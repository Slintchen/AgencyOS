# AgencyOS · Native Windows client

**English** | [简体中文](README.zh-CN.md)

C# / WinUI 3 replaces the retired Electron prototype. This is an **initial native implementation, not completion of every P0 acceptance item**. It hosts no WebView2 control and ships no Chromium runtime. Windows App SDK may include WebView2 interop/loader DLLs as transitive runtime files; these do not start a browser. All game operations use the same public `/api/v1` and TA Socket.IO protocol as independent clients.

## Build and run

Windows with .NET SDK **10.0.404** (or a compatible 10.0.4xx patch). Packages are centrally pinned and restored through NuGet. No Visual Studio installation is needed for the verified command-line build. Run from the repository root:

```powershell
npm run desktop:test
npm run desktop
npm run desktop:package
```

The scripts use `.tools/dotnet/dotnet.exe` when present, otherwise the SDK on PATH. `desktop:package` creates a self-contained x64 folder at `dist/windows/AgencyOS/`. Keep the whole folder together and launch `AgencyOS.exe`. The build is unsigned; no installer, updater or privileged service is installed. Self-contained means the .NET and Windows App SDK runtime files are included; it is not a tiny single executable.

Windows 11 is the primary verification platform. Windows 10 21H2 is a best-effort target (`TargetPlatformMinVersion=10.0.19044.0`); no Windows 10 machine or physical multi-monitor hot-unplug acceptance has been verified in this run.

## Implemented slice

- Native login, configurable HTTPS server (HTTP loopback for development), TA/CoC mode switching, server-issued roles, optional DPAPI CurrentUser protected session storage.
- Native TA dashboard/card/mission/chat/dice/report controls and CoC character/scenario/review/room/NPC controls; server remains authoritative. The card editors currently cover basic identity, not all Web card fields.
- Seven registered surfaces, at most four distinct investigator-card windows, topmost where permitted, docking, shared in-process store, account/module generation guards, display-work-area clamping and saved placements.
- One TA Socket.IO connection with acknowledgement and REST recovery, one CoC polling owner, optional Mica on supported systems. Reading surfaces remain opaque; high contrast disables decorative transparency.
- SQLite card/catalog/brief snapshots through the public [offline export](../../../docs/offline-snapshots.md). Ordinary CoC `private, no-store` responses remain memory-only. Remembered, still-valid login plus an unexpired snapshot permits read-only restart without a network; logout clears the account's cache and revokes in-flight writers.

## Outstanding P0 acceptance

See [implementation status](../../../docs/windows-client-status.md). Full card and inventory editors, durable uncertain-write recovery, complete surface docking placeholders/keyboard/gallery/accessibility polish, normal bounds under maximize/DPI/hot-plug matrices and the specified performance targets are still pending. Room feeds currently follow the main room's lifetime. Do not infer feature parity with the Web client or production readiness from an end-to-end Core test.

P1 remains deferred: archives, images/media, Excel, BGM and export UI. P2 drag-to-detach, deep links and theme editors are not implemented.

## Architecture and verification

`src/TriangleAgency.Client.Core` has no Windows UI dependency. `App` adapts `IStateHub.Subscribe(DispatcherQueue, ...)` and owns windows, DPAPI and native controls. All windows share one root DI container; detached windows do not own API clients or polling loops. Network failures never automatically resend chat/dice. A 409 retains the form and requires explicit reconciliation.

```powershell
npm run db:start
npm run build --workspace @triangle/server
npm run verify:csharp-client
```

The independent C# workflow creates an isolated MongoDB database, executes TA and CoC login/card/join/chat/dice/end flows (including TA Socket.IO and report settlement), validates real responses against OpenAPI, then drops only that temporary database. Credentials are passed in the test process environment, not committed. [Public API policy](../../../docs/api-compatibility.md) · [source plans](../../../plans/winui-client/INDEX.md) · [user decisions](../../../plans/winui-client/DECISIONS.md).
