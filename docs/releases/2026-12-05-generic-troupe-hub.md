# AgencyOS v1.0.0-rc.4

**English** | [简体中文](2026-12-05-generic-troupe-hub.zh-CN.md)

This release candidate brings the general multi-module platform foundation, the neutral Web workspace and module lobby, account/session improvements, and the upgraded Generic Troupe module (`dice-chat` `0.4.0` on SDK `0.2.6`) with peer GM/player hosting, an overview workbench, and an owned-sheets bookshelf.

## Platform & Public API (`1.4.0` → `1.14.0`, SDK `0.2.6`)

- **Rules module architecture & generic tables.** Added `GET /modules` (`modules.v1`, `modules.card-v1`) for built-in and `AGENCY_MODULES`-installed modules, platform-managed generic tables and table chat (`tables.generic-v1`, `tables.chat-v1`), and module-declared character sheets (`sheets.v1`) with fenced table operations and strict field-whitelisted views.
- **Platform dice, host grants & per-table push.** Added `POST /dice/rolls` and `GET /dice/rolls/{id}` (`dice.v1`), temporary host grants and optional multi-GM open hosting (`grants.v1`), private CoC7 scenarios (`coc7.private-scenarios`), `/api/v1/ta` prefixed Triangle Agency routes (`ta.prefixed-routes`; legacy routes deprecated until `2027-06-01`), and per-table Socket.IO push channels (`tables.push-v1`, `coc7.push-v1`).
- **Browser sessions & account profile.** Added optional `keepSignedIn` HttpOnly cookie session restoration (`auth.browser-session-v1`), profile nickname/signature updates via `PATCH /auth/me`, and password changes via `POST /auth/password` (`auth.profile-v1`).
- **Module SDK `0.2.6`.** Added optional `tables.peerHosting` so a module can treat platform GMs and players as peers for table hosting regardless of deployment-wide `OPEN_HOSTING`, and `ModuleDice.actorStats(actorId)` for per-account roll statistics. See [API changelog](../api-changelog.md).

## Web Workspace & Generic Troupe Hub (`dice-chat` `0.4.0`)

- **Neutral module lobby & account experience.** Added the `/workspace` module directory with customizable card artwork, platform dark mode, standalone module shells, persistent browser login recovery, and an account profile/password page while preserving lazy module boundaries (R6).
- **Peer GM/player equality in Generic Troupe.** Platform GMs and regular players are peers in `dice-chat`: every signed-in account can create reusable character sheet templates and launch tables, becoming the table-level GM for tables they create.
- **Overview workbench (`总览工作台`).** New landing view for Generic Troupe showing joined tables, owned sheets (total and with portrait), hosted tables, created templates, personal dice statistics (total rolls, critical successes/failures, last roll time), active quick-resume tables, recent sheets, and recent templates.
- **Owned sheets bookshelf (`已持有角色卡`).** New sidebar tab presenting all character sheets owned across Generic Troupe tables on a bookshelf—using each sheet's portrait as its cover (or a deterministic default cover when none is set), titled with its table name, with read-only sheet inspection and direct table navigation.
- **Custom sheet builder & Dice! commands.** Pixel-art WYSIWYG 2D template builder with framed/frameless styles, a strict limit of at most **1 portrait widget** per template (enforced in both UI and server validation), version-guarded table template publishing, per-table default die (`1–1000`), and Dice! slash commands (`/r`, `/ra`, `/rh`, `/st`) with atomic `_pendingDice` commits and post-commit system-message recovery. Fixed a stray vertical scrollbar on pixel-theme `.p-tabs`.

## Deployment and validation

- The public API contract is **1.14.0** (minimum client contract **1.0.0**), and the module SDK is **0.2.6**. Upgrading from `v1.0.0-rc.3` requires no manual database migration.
- Use the attached full deployment archive (`triangle-agency-platform-v1.0.0-rc.4.tar.gz`) and its SHA-256 checksum for server upgrades. See [packaged deployment](../packaged-deployment.md).
- Validated with `format:check`, `lint`, `kb:validate`, `test:release`, `build`, `test:web` (28/28), `api:check`, strict response-schema contract tests (`test:contract`, 178/178), and the independent PowerShell client workflow (`verify:independent-client`, 10/10 flows across 74 validated operations).
