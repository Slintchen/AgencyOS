# `@agencyos/module-sdk`

**English** | [简体中文](README.zh-CN.md)

The import entry for AgencyOS server-side rules modules. This workspace package is private and is not published as a standalone npm dependency:

```ts
import { ApiError, defineModule, detectImage } from "@agencyos/module-sdk";
import type { GenericTable, ModuleContext } from "@agencyos/module-sdk";
```

## Full documentation

- **Module SDK Guide**: [English](../../docs/module-sdk.md) · [简体中文](../../docs/module-sdk.zh-CN.md)
- **Client integration**: [English](../../docs/client-development.md) · [简体中文](../../docs/client-development.zh-CN.md) (uses `/api/v1`, not this package)
- **Theme SDK Guide**: [English](../../docs/themes.md) · [简体中文](../../docs/themes.zh-CN.md)
- **Sheet Migration (SDK `0.3.0`)**: [English](../../docs/sheet-migration.md) · [简体中文](../../docs/sheet-migration.zh-CN.md)
- **Sample Module (`dice-chat`)**: [English](../../examples/modules/dice-chat/README.md) · [简体中文](../../examples/modules/dice-chat/README.zh-CN.md)

## How this package resolves

Inside this repository, `packages/module-sdk` forwards directly to the running server's SDK (`apps/server/src/sdk/`):

- **TypeScript types**: resolved from `apps/server/src/sdk/index.ts`.
- **Runtime code**: resolved from the server build (`apps/server/dist/sdk/index.js`), or mapped directly to TypeScript source via `paths` in `apps/server/tsconfig.json` when running under `tsx`.

Every installed module uses the SDK of the server loading it (currently `0.3.17`). Existing `0.3.x` modules need no changes. SDK `0.3.17` adds `tables.features.music` for [table music](../../docs/client-development.md#table-music), off by default. The operator configures the [public library](../../docs/music-library.md#english).

SDK `0.3.16` adds optional [dice bridge hooks](../../docs/module-sdk.md#external-dice-bots) for module-owned chat (`registerChat`) and one-way sheet sync (`registerSheet`).

Since `0.3.15`, server-side rules can use `ctx.tactical?.visibleTokens?.(tableId, req.user.id)` to check [which card pawns the authenticated viewer can see](../../docs/tactical-map.md#sdk-board).

The [Studio adapter](../../docs/module-sdk.md#studio-adapter) and `initial` at launch date from `0.3.9`. Since `0.3.10`, [read the pinned chapter during active play](../../docs/module-sdk.md#studio-current) with `ctx.studio.current(req.user, tableId)`. The host-only result includes private references, not a write grant. SDK `0.3.11` adds optional [`withMapSwitch(change, commit)`](../../docs/module-sdk.md#studio-map-switch) for chapter maps. SDK `0.3.12` adds [declarative Studio rules](../../docs/module-sdk.md#studio-rules) and private chapter notes. SDK `0.3.13` adds optional [read-only access to completed map steps](../../docs/module-sdk.md#studio-executions).

## License

The forwarding files in this folder (`index.js`, `index.d.ts`, `package.json`) are under the [MIT License](LICENSE). The server SDK implementation they forward to (`apps/server/src/sdk/`) remains part of the AgencyOS server under [AGPL-3.0-or-later](../../LICENSE).
