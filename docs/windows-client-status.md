# WinUI implementation status / 原生客户端实施状态

2026-11-15 · **0.3.0 P0 functional acceptance candidate / P0 功能验收候选版**.

The remaining P0 implementation is present. This does not certify an untested hardware/OS matrix. / 剩余 P0 功能实现已补齐；这不等于未测试硬件、系统与视觉矩阵已经通过验收。

| Area / 项目 | Implemented and checked / 实现与证据 | Acceptance limits / 验收边界 |
| --- | --- | --- |
| Authentication / 会话 | Native player registration/login/logout, server roles, DPAPI remembered session, expiry, legacy protocol fallback; restart restored session | No exhaustive multi-account UI matrix / 未穷尽多账号界面组合 |
| TA core / TA 核心 | Dashboard, ARC/QA/abilities, relationships/requisitions/custom tracks/counters/onboarding, work/life marking, GM time and privileges, missions, public chat/dice/QA, reports/review/settlement/growth | Reader/media remain P1 / 阅读器和媒体属 P1 |
| CoC7 core / CoC 核心 | Five-set/point-buy creation, skills/background/assets/custom weapons, review and enrollment lock, public/private chat and rolls, inventory/resources/growth, partial NPC and text preview | XLSX/OCR/media/BGM/export UI deferred / 相应界面暂缓 |
| Communications / 通讯 | Mail inbox/sent/compose, announcements and important acknowledgment | Shared public endpoints / 使用公开接口 |
| Recovery / 恢复 | Encrypted authored drafts, immutable write-ahead requests, explicit safe retries, conflicts retained; native restart showed unsent draft | 350 ms debounce; abrupt termination may lose last unflushed keystrokes / 最近未刷新输入可能丢失 |
| Windows / 多窗口 | Seven surfaces, max four investigator sheets, placeholders, topmost/docking, scoped layout, independent room leases; main + stream + card observed, both detached windows restored | Physical mixed DPI/hot-unplug pending / 混合 DPI、物理热插拔待测 |
| History / 历史 | ID merge, no stale QA rollback, paging cursors, reconnect gap tracking; detached stream received new message after main navigated away | No large-room endurance benchmark / 未做大房间耐久压测 |
| Offline / 离线 | Approved snapshots only, restart read-only, expiry removal, logout revocation; native card window restored while local API was stopped | Old online backend needs optional snapshot API deployment / 旧线上服务尚需同步接口 |
| Errors / 错误 | Inline details, 401 logout, 409 preserved input, 429 countdown and transport deadline, no automatic public write replay | Full adversarial UI matrix pending / 极端界面组合未穷尽 |
| Appearance / 外观 | Native paper/ink resources, light/dark/system, optional system material, background and opacity, reduced motion, keyboard/accessibility names, gallery | No exhaustive theme × route × state screenshots or screen-reader certification / 无全矩阵截图或读屏认证 |
| Performance / 性能 | Local Debug restart: shell first frame 682 ms, authenticated data first frame 751 ms. Main + two detached windows: working set 231 MiB, private 148.7 MiB | One host; not a disk-cache-cleared cold boot or universal guarantee / 单机测量，不是清空磁盘缓存冷启动 |

**Validation:** 69 native Core assertions; independent C# workflows validate **52 actual response operations** against OpenAPI, including TA Socket.IO and both complete rule-system flows. Build succeeds with warnings treated as errors. Source changes do not introduce new business endpoints. / **验证：**69 项原生 Core 断言，独立 C# 完整流程按 OpenAPI 校验 52 种真实响应操作，包含 TA Socket.IO。构建启用警告视为错误，本轮未新增业务端点。

Reproduction and remaining physical acceptance: [English record](windows-client-p0-acceptance.md) · [中文记录](windows-client-p0-acceptance.zh-CN.md). Usage/build/privacy: [English](../apps/windows/README.md) · [中文](../apps/windows/README.zh-CN.md).

No production deployment was performed. / 本轮未部署线上服务。

Portable candidate / 免安装包：`dist/windows/AgencyOS-0.3.0-win-x64-preview.zip` · 95.08 MiB. SHA-256: `4f6d78ee6115f8df1323a0b9743877ee040f586f1fcb876cbfa6a5533e6bb631`.
