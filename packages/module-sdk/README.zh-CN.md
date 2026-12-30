# `@agencyos/module-sdk`

[English](README.md) | **简体中文**

AgencyOS 服务端规则模块统一通过该包名导入 SDK。这是私有工作区包，尚未发布为独立 npm 依赖：

```ts
import { ApiError, defineModule, detectImage } from "@agencyos/module-sdk";
import type { GenericTable, ModuleContext } from "@agencyos/module-sdk";
```

## 完整文档

- **模块 SDK 完整指南**：[简体中文](../../docs/module-sdk.zh-CN.md) · [English](../../docs/module-sdk.md)
- **客户端接入**：[简体中文](../../docs/client-development.zh-CN.md) · [English](../../docs/client-development.md)（使用 `/api/v1`，不用导入此包）
- **平台主题 SDK 指南**：[简体中文](../../docs/themes.zh-CN.md) · [English](../../docs/themes.md)
- **角色卡迁移说明（SDK `0.3.0`）**：[简体中文](../../docs/sheet-migration.zh-CN.md) · [English](../../docs/sheet-migration.md)
- **示例模块（通用团 `dice-chat`）**：[简体中文](../../examples/modules/dice-chat/README.zh-CN.md) · [English](../../examples/modules/dice-chat/README.md)

## 解析方式

在本仓库中，`packages/module-sdk` 将导入转发到当前运行服务端的 SDK（`apps/server/src/sdk/`）：

- **类型定义**：指向 `apps/server/src/sdk/index.ts`。
- **运行时代码**：指向服务端构建产物 `apps/server/dist/sdk/index.js`；使用 `tsx` 运行时通过 `apps/server/tsconfig.json` 的 `paths` 直接映射到源码。

模块使用加载它的服务端所提供的 SDK（当前为 `0.3.17`）。原有 `0.3.x` 模块无需改动。SDK `0.3.17` 新增默认关闭的[桌内配乐](../../docs/client-development.zh-CN.md#table-music)开关 `tables.features.music`。[公开曲库](../../docs/music-library.md)由管理员配置。

SDK `0.3.16` 新增两个可选的[骰娘桥接接口](../../docs/module-sdk.zh-CN.md#外部骰娘)：自管聊天 `registerChat` 和角色卡单向同步 `registerSheet`。

自 `0.3.15` 起，服务端规则可用 `ctx.tactical?.visibleTokens?.(tableId, req.user.id)` 查询[当前登录用户在沙盘上可见的卡片棋子](../../docs/tactical-map.zh-CN.md#sdk-board)。

[工作室适配器](../../docs/module-sdk.zh-CN.md#studio-adapter)和开桌时的 `initial` 自 `0.3.9` 起提供。自 `0.3.10` 起可用 `ctx.studio.current(req.user, tableId)` [在调查进行中读取固定版本的当前章](../../docs/module-sdk.zh-CN.md#studio-current)。结果仅供主持使用，含私密引用，不授予写权限。SDK `0.3.11` 为章节换图新增可选的 [`withMapSwitch(change, commit)`](../../docs/module-sdk.zh-CN.md#studio-map-switch)。SDK `0.3.12` 新增[声明式规则字段](../../docs/module-sdk.zh-CN.md#studio-rules)和当前章私有适配。SDK `0.3.13` 新增可选的[地图实演步骤只读接口](../../docs/module-sdk.zh-CN.md#studio-executions)。

## 许可

本目录下的转发文件（`index.js`、`index.d.ts`、`package.json`）采用 [MIT 许可证](LICENSE)。所转发的服务端 SDK 实现（`apps/server/src/sdk/`）仍属于 AgencyOS 服务端组成部分，采用 [AGPL-3.0-or-later](../../LICENSE)。
