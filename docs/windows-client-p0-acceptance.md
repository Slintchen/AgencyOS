# Windows client P0 acceptance record

[简体中文](windows-client-p0-acceptance.zh-CN.md) · 2026-11-15 · 0.3.0

## Implemented scope

P0 functionality is ready for user acceptance: native TA/CoC7 login and roles, the two game loops, card editing and review, single-owner room transports, detachable surfaces, safe offline snapshots, encrypted authored-input recovery, explicit uncertain-operation reconciliation, error states and settings. P1 remains deferred. See the [status table](windows-client-status.md).

No new backend-only desktop API or business IPC was added. Existing public contracts remain at 1.1.0. Release synchronization to the online server was intentionally not performed.

## Automated evidence

`npm run verify:csharp-client` passed with local MongoDB:

- 69 Core assertions, including encrypted restart recovery; server/account/module/role isolation; unchanged retry ID/version/body after lost acknowledgment; blocked public replay; retained 409; logout writer revocation; corruption preservation; shared room leases; historical message ordering/cursors and reconnect gaps; 429 deadlines; 100%, 125%, 150%, 175%, 200% DIP geometry and removed-display clamping.
- Both complete C# TA and CoC7 workflows; **52 actual response operations** validated against OpenAPI. Added coverage includes work/life marking, document privileges, mail/announcements, free growth without striking other tracks, partial NPC creation/edit/private roll, full profile/custom weapons, public/private separation and idempotent inventory/growth.
- Native Debug/Release builds use warnings as errors. Publishing checks compiled PRI/XBF resources before creating the portable ZIP.

The headless test executable does not invoke official web/Electron code. Test databases are isolated and deleted by their owning verifier. Local UI fixtures use disposable accounts and a separate database.

## Observed native UI

On the available Windows host, the native client logged in, entered an active CoC investigation, detached stream and character sheet, showed docking placeholders and continued receiving a new Keeper message after main-window navigation away from the room. Normal close retained the unsent message; restart restored session, both detached windows and the draft in Recovery.

With the local API stopped, a remembered session reopened approved investigator snapshots with an explicit read-only banner, including its detached sheet. Live conversations were unavailable, as intended. After the API was resumed, the final candidate restarted into synchronized online scenario data. Logout returned to the login page. Earlier iteration evidence also covers native profile save, inventory consumption/public announcement, topmost and mode switching; the final Core/E2E run checks the underlying permissions and operations again.

## Measurements and limits

A local Debug restart recorded **682 ms** from process start to shell first frame and **751 ms** to authenticated data first frame. Manual credential-entry time was excluded by measuring a remembered-session restart. With main + message stream + investigator sheet, the same process used **231 MiB working set / 148.7 MiB private memory**. These are one-host samples, not maximums or a disk-cache-cleared cold-boot benchmark.

Geometry tests cover five scaling factors and a missing monitor mathematically. They do **not** establish physical mixed-DPI transitions, unplug/replug behavior, Windows 10 21H2 compatibility, ≤250 ms painting on every machine, exhaustive light/dark/high-contrast route/state combinations, Narrator operation or long-duration performance. Those remain release acceptance checks, rather than missing game features. A developer should run them on representative hardware before labeling the build production-ready.

## Recovery and release checklist

1. Extract the complete portable folder; verify EXE, PRI/XBF and licenses. Keep previous ZIPs for rollback. Do not copy a Debug `dev-profile` into Release.
2. Test a non-production server first. On older production APIs, optional offline snapshots remain unavailable until the public snapshot API is synchronized; the client explains legacy capability limits.
3. Simulate network loss after a write. Confirm original requests remain in Recovery; only replayable operations offer retry. Reconcile public chat/dice manually. Never replay writes automatically.
4. Reopen remembered-session snapshots offline; confirm no game writes, expiry hides stale data, and logout removes credentials, both module drafts and account snapshots. Closing the program retains drafts; logging out removes them.
5. Record physical Win10/dual-monitor/DPI/visual/accessibility/endurance acceptance separately. Do not replace missing measurements with target values.

See [client guide](../apps/windows/README.md) for local storage, diagnostic privacy and commands. Build archives are ignored by Git; source and these records are versioned.

## Portable artifact

`dist/windows/AgencyOS-0.3.0-win-x64-preview.zip` · 99700278 bytes · 95.08 MiB.

SHA-256: `4f6d78ee6115f8df1323a0b9743877ee040f586f1fcb876cbfa6a5533e6bb631`.

Verified EXE, PRI/XBF, both guides and licenses; no Debug profile, credentials, recovery files or cache database inside the ZIP. After native logout, both account cache tables had zero rows and credential/recovery files were absent.
