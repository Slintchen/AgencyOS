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

Choose any fields. `material` selects the card's frame, panel and controls (`ceramic` for chamfered panels, `enamel` for a square color grid, `paper` for weathered parchment or `pixel` for the troupe table style). The cover becomes a full-card texture, the icon sits beside the heading, and the accent colors the primary button. Use public HTTPS images or static images under `/module-cards/` on the Web host. In this repository, put static images in `apps/web/public/module-cards/`. The Web lobby owns the text and controls. A missing or invalid declaration or an image that cannot load falls back to the default card.

从 SDK `0.2.5` 起，可在模块清单里声明 `card`，可选 `material`（`ceramic` 斜切拼板、`enamel` 直角色块、`paper` 旧羊皮纸、`pixel` 通用团桌卡风格），也可配满幅背景 `coverUrl`、标题图标 `iconUrl` 和主按钮强调色 `accent`（`#RRGGBB`）。图片可用公开 HTTPS 链接，也可发布到 Web 端的 `/module-cards/` 静态目录。本仓库的对应目录为 `apps/web/public/module-cards/`。大厅统一显示文字和操作。未声明、声明无效或图片加载失败时使用默认卡面。

The forwarding files are under the [MIT License](LICENSE). What they forward to, the server's SDK
folder, is still part of the server and under its licence until phase 5 publishes it separately.
