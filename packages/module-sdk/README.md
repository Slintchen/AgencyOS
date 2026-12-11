# `@agencyos/module-sdk`

**English** | [简体中文](README.zh-CN.md)

The package name that AgencyOS rules modules import the server SDK by:

```ts
import { ApiError, defineModule, detectImage } from "@agencyos/module-sdk";
import type { GenericTable, ModuleContext } from "@agencyos/module-sdk";
```

## Full documentation

- **Module SDK Guide**: [English](../../docs/module-sdk.md) · [简体中文](../../docs/module-sdk.zh-CN.md)
- **Theme SDK Guide**: [English](../../docs/themes.md) · [简体中文](../../docs/themes.zh-CN.md)
- **Sheet Migration (SDK `0.3.0`)**: [English](../../docs/sheet-migration.md) · [简体中文](../../docs/sheet-migration.zh-CN.md)
- **Sample Module (`dice-chat`)**: [English](../../examples/modules/dice-chat/README.md) · [简体中文](../../examples/modules/dice-chat/README.zh-CN.md)

## How this package resolves

Inside this repository, `packages/module-sdk` forwards directly to the running server's SDK (`apps/server/src/sdk/`):

- **TypeScript types**: resolved from `apps/server/src/sdk/index.ts`.
- **Runtime code**: resolved from the server build (`apps/server/dist/sdk/index.js`), or mapped directly to TypeScript source via `paths` in `apps/server/tsconfig.json` when running under `tsx`.

This ensures every installed module always binds to the exact SDK version of the server loading it (`0.3.0`).

## License

The forwarding files in this folder (`index.js`, `index.d.ts`, `package.json`) are under the [MIT License](LICENSE). The server SDK implementation they forward to (`apps/server/src/sdk/`) remains part of the AgencyOS server under [AGPL-3.0-or-later](../../LICENSE).
