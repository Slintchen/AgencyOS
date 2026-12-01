# Sample rules module: dice and chat

**English** | [简体中文](README.zh-CN.md)

`index.ts` is a complete AgencyOS rules module with no rules and no pages of its own. Its tables run on the platform's generic table flow, so every client can list them, join, chat and roll there with its generic table pages. It is a starting point for third-party modules and the module the independent client verification installs.

What it shows:

- the manifest: id `dice-chat`, the SDK version it was written against (`sdk`), its route prefix `/dice-chat` (it serves no routes), capability `dice-chat`;
- `tables.generic`: the platform keeps the tables; the module only hooks in. `join` refuses a player when the table is full (`DICE_CHAT_FULL`); the platform writes the join only if the table is still as the hook saw it, so two players joining at once cannot overfill it. `started` and `ended` post system messages with `ctx.chat.system`;
- `dice.freeRolls`: players roll freely (`POST /api/v1/dice/rolls`) at a started table they play at. The platform returns faces and totals and decides nothing; neither does this module;
- `tables.openHosting`: under the deployment's multi-GM mode every signed-in user may start a table;
- `realtime.spectators`: platform GMs who neither host nor play may follow a table's push channel.

## Install it

Set `AGENCY_MODULES` in the server's `.env` and restart:

```
AGENCY_MODULES=./examples/modules/dice-chat/index.ts
DICE_CHAT_SEATS=6
```

Paths are relative to the platform's root folder. `GET /api/v1/modules` then lists `dice-chat` as `running`, or as `refused` with the reason (for example `MODULE_SDK_UNSUPPORTED` when the server's SDK cannot run the version in `sdk`). `DICE_CHAT_SEATS` (default 6) is the module's own setting.

**A module runs inside the server with the platform's own rights.** Nothing sandboxes it: install only modules you trust.

## Write your own

- Import the SDK by its package name, `@agencyos/module-sdk`, and nothing else of the platform. In this repository the name forwards to the server's SDK; it stays the import when the SDK is published as its own package.
- Keep the file runnable by Node.js type stripping (`import type` for types, no enums or other syntax that needs compiling), or ship JavaScript.
- Name capabilities after the module (`{id}` or `{id}.…`) and collections `{id}Something` (`ctx.storage`).
- Your rules decide what a roll means. Make rules checks on the server with the handle `ctx.dice.registerModule()` returns (no adapter for a module on the generic flow); they appear in the table's chat and roll log with the visibility you give them.

The code is under the [MIT License](../../LICENSE), like the other examples.
