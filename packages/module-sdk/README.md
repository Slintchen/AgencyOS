# `@agencyos/module-sdk`

The name rules modules import the AgencyOS module SDK by:

```ts
import { ApiError, defineModule } from "@agencyos/module-sdk";
import type { GenericTable } from "@agencyos/module-sdk";
```

In this repository the package only forwards to the server's SDK (`apps/server/src/sdk/`): its
types from the source, its code from the server's build (`apps/server/dist/sdk/`). A server run
with `tsx` maps the name to the source instead (`paths` in `apps/server/tsconfig.json`). Either
way a module gets the SDK of the server that loads it. The package is private until the SDK is
published on its own (plan phase 5); modules written against this name keep working then.

## Module directory artwork

With SDK `0.2.5`, add an optional `card` to the manifest returned by `defineModule`:

```ts
card: {
  material: "ceramic",
  coverUrl: "https://example.org/my-module/cover.webp",
  iconUrl: "/module-cards/my-module/icon.png",
  accent: "#237A67",
}
```

Choose any fields. `material` selects the card's frame, panel and controls (`ceramic` for chamfered panels, `enamel` for an agency document, a white sheet in an ink outline with a page edge, `paper` for weathered parchment or `pixel` for the troupe table style). The cover becomes a full-card texture, the icon sits beside the heading, and the accent colors the primary button (with `enamel` also the page edge and the heading). Use public HTTPS images or static images under `/module-cards/` on the Web host. In this repository, put static images in `apps/web/public/module-cards/`. The Web lobby owns the text and controls. A missing or invalid declaration or an image that cannot load falls back to the default card.

从 SDK `0.2.5` 起，可在模块清单里声明 `card`，可选 `material`（`ceramic` 斜切拼板、`enamel` 机构文档（墨线圆角白纸，左侧强调色页边）、`paper` 旧羊皮纸、`pixel` 通用团桌卡风格），也可配满幅背景 `coverUrl`、标题图标 `iconUrl` 和主按钮强调色 `accent`（`#RRGGBB`，`enamel` 的页边和标题也用它）。图片可用公开 HTTPS 链接，也可发布到 Web 端的 `/module-cards/` 静态目录。本仓库的对应目录为 `apps/web/public/module-cards/`。大厅统一显示文字和操作。未声明、声明无效或图片加载失败时使用默认卡面。

## Character sheets (SDK 0.3.0)

From SDK `0.3.0` a module keeps its own character sheets. Declare them with `sheets` in the
manifest as before; the platform still serves them through `/api/v1/sheets` and
`/tables/{id}/sheets`, and hands every request to the module with the reader's relation to the
sheet's tables.

- **Default implementation.** Without anything else the SDK's implementation serves them, stored in
  the module's collection `{id}Sheets` (copies kept at the end of a table in
  `{id}SheetSnapshots`; both names are reserved for it). `ctx.sheets.get` and `ctx.sheets.update`
  read and change them as before. Sheets the platform kept before 0.3.0 are moved into
  `{id}Sheets` when the module starts ([docs/sheet-migration.md](../../docs/sheet-migration.md)).
- **Your own.** In `register`, pass a `SheetProvider` to `ctx.sheets.use`, usually the default with
  some methods replaced: `ctx.sheets.use({ ...ctx.sheets.provider, read })`. It must keep the
  platform's rules (views carry only what the reader may see; a host's change and every action
  run inside `ctx.sheets.platform.withWork`; writes inside work need the work's token). The SDK
  also exports `createSheetStore` for a module that wants a second store of its own.
- **NPC seats.** `hostSeat: true` on a kind lets a host seat their own sheets of that kind at a
  table they host (`POST /tables/{id}/sheets`). An action's `call.seat` says whether the sheet sits
  there as a player's (`player`) or as an NPC (`npc`).
- **SDK 0.2.x modules are refused** (`MODULE_SDK_UNSUPPORTED`): before 1.0 the minor version must
  match. Most need only `sdk: "0.3.0"` in the manifest; a module that reached into the platform's
  `sheets` collection must use `ctx.sheets` instead.

从 SDK `0.3.0` 起，角色卡归规则模块所有。清单里照旧用 `sheets` 声明；平台照旧通过 `/api/v1/sheets` 和 `/tables/{id}/sheets` 提供它们，并把每个请求连同读者与卡所在各桌的关系交给模块。默认由 SDK 的实现保存在模块的集合 `{id}Sheets`（桌结束时留下的副本在 `{id}SheetSnapshots`，两个名字都为它保留），`ctx.sheets.get`／`update` 照旧可用；0.3.0 之前平台保存的卡在模块启动时搬过去（见 [docs/sheet-migration.zh-CN.md](../../docs/sheet-migration.zh-CN.md)）。要换成自己的实现，在 `register` 里把 `SheetProvider` 交给 `ctx.sheets.use`，通常是替换了部分方法的默认实现（`{ ...ctx.sheets.provider, read }`），并遵守平台的规则。种类上的 `hostSeat: true` 允许主持人把自己的这种卡作为 NPC 放到自己主持的桌上，动作的 `call.seat` 说明卡是玩家的（`player`）还是 NPC（`npc`）。为 SDK 0.2.x 写的模块会被拒绝（`MODULE_SDK_UNSUPPORTED`）：1.0 之前次版本号必须一致。多数模块只需把清单改成 `sdk: "0.3.0"`；直接读写平台 `sheets` 集合的模块要改用 `ctx.sheets`。

## Tables, grants and dice stats (SDK 0.3.0)

- The context hands a module no platform collection: `ctx.tables.collection` (the table registry)
  and `ctx.grants.collection` (host grants) are gone, and `ctx.tables` carries only the service's
  methods. Keep your data in `ctx.storage`.
- A module on the generic flow lists a user's tables with `ctx.tables.involving(user, {limit?})`
  and looks tables up with `ctx.tables.find(user, ids)`. Both return `{table, access}` for the
  tables `GET /tables` serves, never a table that is gone.
- `ctx.dice.registerModule().actorStats(actorId)` returns `{totalRolls, lastRollAt}` only. The
  platform does not judge rolls; count successes or criticals from outcomes your module keeps.

SDK `0.3.0` 起上下文不再交出平台集合：去掉了 `ctx.tables.collection`（桌登记表）和 `ctx.grants.collection`（主持授权），`ctx.tables` 只剩服务的方法，模块数据放在 `ctx.storage`。使用通用桌流程的模块用 `ctx.tables.involving(user, {limit?})` 列出某人的桌，用 `ctx.tables.find(user, ids)` 按 id 查桌，两者只返回 `GET /tables` 提供的、仍然存在的桌（`{table, access}`）。`actorStats(actorId)` 只返回 `{totalRolls, lastRollAt}`：平台不判定掷骰，成功与大成功由模块按自己保存的检定结果统计。

The forwarding files are under the [MIT License](LICENSE). What they forward to, the server's SDK
folder, is still part of the server and under its licence until phase 5 publishes it separately.
