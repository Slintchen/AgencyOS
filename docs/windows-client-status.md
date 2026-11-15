# WinUI implementation status / 原生客户端实施状态

2026-11-15. This is an engineering record; design targets are not measured results.

User decisions / 用户决定：C# / WinUI 3；免安装、自包含；Win11 主验、Win10 21H2 尽力兼容；先 P0；允许适度、可关闭的系统透明材质。Original plans remain under `plans/winui-client/`; user overrides are recorded separately.

| Area / 项目 | Evidence / 当前证据 | Remaining / 尚待完成 |
| --- | --- | --- |
| Native build | .NET 10.0.404 + Windows App SDK 2.6.5; command-line build succeeds without browser runtime | Signed release and clean Windows 10 machine |
| Authentication | Actual native login against isolated local server; C# login/register/logout end-to-end | Remembered session expiry/concurrent account UI matrices |
| Shared state | Core tests: four readers produce one HTTP request; write-through card update | Physical dual-screen timing measurements |
| Surfaces | All seven IDs registered; distinct investigator instances capped at four; native card detach | Full docked placeholder, refresh controls and keyboard/accessibility coverage |
| Core flow | C# TA character/join/chat/dice/Socket.IO/report/end/settlement and CoC generation/card/review/join/chat/roll/whisper/end pass; both public snapshot exports; 30 real response operations schema-checked | Full UI workflow and adversarial network matrix |
| Privacy | Credentials protected by DPAPI if opted in; cache scopes include server/account/module; no-store respected; logout clears account cache | Durable private draft / uncertain operation store with explicit retries |
| Card UI | Basic identity editing, summaries, occupation/catalog, generation and eligibility via server | Full point allocation, background/backpack/weapon and GM editing parity |
| Positioning | Stable monitor interface key attempt, DIP placement, primary-work-area clamping | DPI 100–200%, unplug/replug, normal geometry under maximize, independent min-size enforcement |
| Offline | Public contract 1.1.0 snapshot whitelist; 24h/session cap; remembered-login restore; read-only writes blocked; logout writer revocation tested | Physical offline UI/reconnect and large-cache stress matrix |
| Performance | Native single-process architecture; no browser control or runtime process; debug main + 1 card observed around 200MiB working set | Measure cold start ≤2.5s and main+2 windows ≤350MB; do not claim before measurement |
| P1 | Deferred by user | Reader, media, XLSX, BGM and export UI |
| Appearance | Native paper/ink resources, theme setting and optional supported system material | Full theme/gallery verification and the earlier custom-background requirement |

Final checks: 50 server regressions; 28 native Core assertions; C# workflows validate 30 public response operations. Native UI evidence includes login, mode switching, investigator card detach/topmost and CoC public chat/percentile rolls. Published-folder startup was verified after explicitly copying the compiled PRI/XBF resources. The final offline GUI pass was blocked by the desktop controller failing to activate the new window twice after recovery; it is not recorded as passed. No production deployment was performed in this change.

Tests / 复现：`npm run desktop:test`; with local MongoDB and built API, `npm run verify:csharp-client`. Build/release steps and explicit boundaries: [English](../apps/windows/README.md) · [中文](../apps/windows/README.zh-CN.md).

Portable preview / 免安装预览包：`dist/windows/AgencyOS-0.2.0-win-x64-preview.zip`, 95.0 MiB compressed; extract the entire `AgencyOS` folder before running `AgencyOS.exe`. The ZIP was checked for the executable, compiled PRI/XBF resources and software license. SHA-256: `14748E1BC08BC390E17AAA528292947C425CA4FEBD1C4F4D3AEBF55232A35881`. Build artifacts are excluded from Git. No production server was changed; the new offline API must be deployed before offline snapshots work against that server.
