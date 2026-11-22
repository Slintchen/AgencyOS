# WinUI implementation status / 原生客户端实施状态

2026-11-16 · **0.4.1 P0 functional acceptance candidate / P0 功能验收候选版**.

0.4.1 reorganizes distribution: the root contains only `AgencyOS.exe`, `app/`, `docs/` and `licenses/`. A short-lived launcher starts the native app under `app/`; the bundled runtime, themes and WinUI MUI language folders retain their required relative positions there. Account storage is unchanged. Packaging stages and validates a fresh directory before replacing generated output, so old flat files cannot leak into a new package. / 0.4.1 整理分发目录：根目录仅保留启动入口和三个子目录；原生程序、运行库、主题与 WinUI 语言资源收进 `app/`，账号资料位置不变。打包先在全新目录生成并校验，再替换旧输出，避免旧文件混入。

0.4.0 adds native public/private custom dice, Luck spending and recall, Keeper NPC speech and combat deployment/turn controls over public contract 1.2.0. It also exposes NPC firearm capacity, malfunction and impale fields. Capabilities gate newer controls on older servers. / 0.4.0 通过公开契约 1.2.0 补齐公共／私聊自定义骰、燃运、撤回、NPC 发言及战斗部署与回合操作，同时补上 NPC 武器弹容量、故障值与穿刺编辑。旧服务器按能力显示入口。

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
| Performance / 性能 | 0.3.0 local Debug restart: shell first frame 682 ms, authenticated data first frame 751 ms. Main + two detached windows: working set 231 MiB, private 148.7 MiB | Historical 0.3.0 sample; not a 0.4.0 benchmark / 旧版单机样本，未作为 0.4.0 性能实测 |

**Functional baseline (0.4.0):** 90 native Core assertions; independent C# workflows validate **64 actual response operations** against OpenAPI 1.2.0, including TA Socket.IO and both complete rule-system flows. Native combat commands use the same frozen-version builder as the verifier. / **0.4.0 功能基线：**90 项原生 Core 断言、64 种真实接口响应校验，包含 TA Socket.IO 与双模式完整流程；战斗复用原版本指令构造。

**0.4.1 packaging validation:** warning-as-error builds passed for the app and launcher; staged layout/required resources/runtime agreement/no-user-data checks passed. An isolated Debug payload launched through the grouped root entry point from a different working directory, repeat launch retained one instance, and loaded CoreCLR/WinUI modules came from `app/`. Release archive contents were checked. This is packaging acceptance, not a new full gameplay or OS/hardware test matrix. / **0.4.1 打包验证：**主程序与启动入口构建通过；目录、资源、运行时一致性和用户资料排除检查通过。隔离 Debug 程序通过根入口及不同工作目录启动，重复启动保留单实例，实际 CoreCLR／WinUI 模块均来自 `app/`；Release ZIP 已核对。本次不冒称重新完成游戏流程或系统硬件全矩阵验收。

Reproduction and remaining physical acceptance: [English record](windows-client-p0-acceptance.md) · [中文记录](windows-client-p0-acceptance.zh-CN.md). Usage/build/privacy: [English](https://github.com/Slintchen/triangle-agency-client-winui/blob/main/README.md) · [中文](https://github.com/Slintchen/triangle-agency-client-winui/blob/main/README.zh-CN.md).

No production deployment was performed. / 本轮未部署线上服务。

Portable candidate / 免安装包：`dist/windows/AgencyOS-0.4.1-win-x64-preview.zip` · 99,812,544 bytes · 95.19 MiB. SHA-256: `14c2f74e97ba663559d4804246b3b9fdae6c8ba26b5754457cda670f68720e4a`. EXE/PRI/XBF, guides and licenses checked; no local profiles, credentials or caches in ZIP. Previous ZIPs remain available for rollback. / 已核对程序、资源、指南与许可，包内无用户目录、凭据或缓存；保留旧版 ZIP 供回退。
