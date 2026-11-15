# Historical Electron verification / Electron 原型历史验收

Superseded by the native WinUI direction on 2026-11-15. Current implementation and evidence: [Windows client status](windows-client-status.md). The checks below describe the retired prototype, not the current release.

Date / 日期: 2026-11-15. This records implementation checks, not rulebook changes.

- Windows x64 portable Electron 45.3.2 app packaged and launched as a native app. Verified both mode choices, public protocol discovery, bearer login into the CoC dashboard and native image selection / appearance persistence. Native UI check used a disposable local account and isolated `triangle_desktop_preview` database; no player data was edited.
- Official desktop business traffic uses the same `/api/v1` and TA `/socket.io` as Web. No MongoDB connection or private business IPC exists in the desktop shell.
- Public contract: OpenAPI 3.1 request/response models, multipart and file media types, errors, events and compatibility metadata. Route coverage prevents undocumented business routes. Inputs are shared with runtime handlers.
- Full server regression suite passes with actual JSON responses checked against the published schemas. The independent PowerShell 7.6.9 client separately passes 30 JSON response-operation checks, both rule workflows, text and JSON exports. It imports no official frontend or JS SDK. The test fixture alone runs Node and creates the temporary GM.
- Cross-language workflow: login → TA character/abilities → mission/join/start → received chat and authoritative 6d4 → end → report/review/finalize/export; then CoC generation/custom weapon → investigator → scenario/join/review/start → received chat/percentile roll/private message → end/private export. Sessions are revoked and only the isolated test database is dropped.
- First build is unsigned and Windows-only verified. Automatic updates, macOS/Linux distributions, offline campaigns and additional native integrations are not implemented.

中文版：已实测 Windows 原生客户端的双模式入口、公开协议发现、玩家登录 CoC 工作台、本地图片选择与外观保存。官方桌面壳无数据库连接或私有业务通道。完整服务端回归启用实际返回校验；独立 PowerShell 客户端通过两套规则的建卡至结团流程及 30 项 JSON 返回操作检查，并实际读取文本／JSON 导出。只使用隔离本机库，测试账号不会进入线上游戏。首版未签名，本轮只验证 Windows，不包含自动更新或离线跑团。

Reproduce / 复现:

```powershell
npm ci
npm run db:start
npm run build
npm run test:contract
npm run api:check
npm run verify:independent-client
npm run test --workspace @triangle-agency/desktop
npm run desktop:package
```
