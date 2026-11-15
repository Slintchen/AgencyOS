# AgencyOS · Native Windows client

**English** | [简体中文](README.zh-CN.md)

C# / WinUI 3, version **0.3.0**, P0 functional acceptance candidate. TA and the independent CoC7 DLC share the same public `/api/v1` and event contracts available to third-party clients. No WebView2 control or Chromium runtime is used. Windows App SDK can include WebView2 interop/loading DLLs without starting a browser.

## Build and distribution

On Windows, from the repository root:

```powershell
npm run desktop:test
npm run desktop
npm run desktop:package
```

The script uses `.tools/dotnet/dotnet.exe` first, then PATH; SDK 10.0.404 and Windows App SDK 2.6.5 are pinned. Publishing produces `dist/windows/AgencyOS/` and `AgencyOS-0.3.0-win-x64-preview.zip`. Extract the **entire folder** and run `AgencyOS.exe`. The self-contained portable build includes .NET, Windows App SDK, PRI/XBF resources and licenses; it is unsigned and has no installer or automatic updater.

Windows 11 is the primary platform; Windows 10 21H2 (19044) is best effort. Physical Windows 10 and mixed-DPI hot-unplug acceptance remain unverified. See the [acceptance record](../../../docs/windows-client-p0-acceptance.md).

## P0 features

- Player registration, server-verified login and roles, TA/CoC7 switching, optional Windows-user-encrypted remembered session, legacy-server detection and expiry handling.
- TA dashboard, full agent editing including relationships, requisitions, custom tracks/counters and onboarding; sequential work/life marking, GM time allocation and document privileges; mission publishing/editing, enrollment, room, QA adjustment, report review and settlement with free growth rewards.
- CoC7 five-set creation, point buy, profile/skills/background, ten item and six weapon slots including custom weapons, server-calculated assets; scenario creation/editing, card review, joining/leaving, investigation, public/private chat and rolls, inventory, Keeper resources and both growth modes; partial NPC editing/text preview and Keeper-private NPC rolls.
- Internal mail and announcements, including important-announcement acknowledgment.
- Seven detachable surfaces, up to four investigator sheets, shared state and a single room transport, independent room-window leases, docking placeholders, always-on-top, keyboard shortcuts, scoped layout restore, DIP positioning and work-area clamping.
- Public offline snapshot whitelist, read-only restart, expiry removal and explicit reconnect. Chat and private conversation responses are never cached to disk. Missing snapshots display an unavailable state rather than fetching unauthorized data.
- DPAPI-encrypted authored drafts and immutable pending requests, separated by server/account/module. The recovery center survives restart, preserves conflicts and allows explicit retries only where the public API supports safe replay. Public chat and public dice are never automatically replayed. Logout clears both modules and revokes late writes.
- Paper/ink themes, system-theme selection, optional system material, local background selection and opacity, reduced motion, style/state gallery, inline errors and rate-limit countdowns. Backgrounds stay local; layout structure is fixed.

P1 remains deferred: archive reader, media/upload, XLSX import, BGM and export UI. A native feature list is not a claim of complete Web parity.

## Recovery, privacy and diagnostics

Drafts are saved after a 350 ms debounce and flushed on normal close. An abrupt termination can lose the latest unflushed keystrokes. Requests are encrypted before transmission. An uncertain operation blocks replacement input until you reconcile it in Recovery; a conflict never silently acquires a new operation ID or version. Stored editing requests can include their submitted profile fields; these are distinct from response caches. Passwords, tokens and music cookies are excluded from recovery.

Release data lives in `%LOCALAPPDATA%/TriangleAgencyClient`; Debug uses `dev-profile` beside its executable. Credential/recovery files use Windows current-user DPAPI. Settings/layouts and approved SQLite snapshots are local data, not encrypted backups. Diagnostics keep only bounded event names, timestamps and durations; startup errors contain exception type/HResult/stack, not request payloads. Do not share local data folders as bug reports.

## Developer verification

```powershell
npm run db:start
npm run verify:csharp-client
```

The isolated C# verifier covers both rule systems using HTTP and real TA Socket.IO, validates actual responses against OpenAPI, and drops only its own test database. Current evidence: **69 Core assertions and 52 validated response operations**. See [implementation status](../../../docs/windows-client-status.md), [public compatibility policy](../../../docs/api-compatibility.md), [original plans](../../../plans/winui-client/INDEX.md) and [user decisions](../../../plans/winui-client/DECISIONS.md).

No production deployment is included. The optional public offline snapshot API must be synchronized to an older server before offline export works there; legacy login and core operations remain compatible.
