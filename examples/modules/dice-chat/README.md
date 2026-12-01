# Sample rules module: dice and chat

**English** | [简体中文](README.zh-CN.md)

`index.ts` is a complete AgencyOS rules module with no rules and no pages of its own. Its tables run on the platform's generic table flow, so every client can list them, join, chat and roll there with its generic table pages, and draw its character sheet with its generic sheet renderer. It is a starting point for third-party modules and the module the independent client verification installs.

What it shows:

- the manifest: id `dice-chat`, the SDK version it was written against (`sdk`), its route prefix `/dice-chat` (it serves no routes), capability `dice-chat`;
- `tables.generic`: the platform keeps the tables; the module only hooks in. `join` refuses a player when the table is full (`DICE_CHAT_FULL`); the platform writes the join only if the table is still as the hook saw it, so two players joining at once cannot overfill it. `started` and `ended` post system messages with `ctx.chat.system`;
- `dice.freeRolls`: players roll freely (`POST /api/v1/dice/rolls`) at a started table they play at. The platform returns faces and totals and decides nothing; neither does this module;
- `tables.openHosting`: under the deployment's multi-GM mode every signed-in user may start a table;
- `realtime.spectators`: platform GMs who neither host nor play may follow a table's push channel;
- `sheets` (SDK 0.2.3): one kind of sheet, `character`, which players may bring to a table (`seat: "optional"`). Its fields show each type and access rule: a one-line `concept`; `notes` only the owner and hosts read; `hostNote` only hosts read and write; two whole numbers with bounds; `total`, which the module's `compute` hook works out from them; a `luck` pool both the owner and a host may change; a list of `items`. The platform stores the sheet, checks every value by its type and shows each reader only what they may see; the module never handles a request itself;
- sheet actions: `roll` asks which number to add and rolls `1d20` plus it with `call.roll`, then says the result with `call.say`; `use` runs on one row of `items` and takes one away through `ctx.sheets.update`, refusing with its own `DICE_CHAT_NONE_LEFT` when none is left. The table's end waits for an action that has started.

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
- Declare a sheet rather than writing pages: every client draws it. Put every value your rules derive in a `computed` field and compute it in `compute` from the stored values; put rules checks in actions, which roll through `call.roll` (the platform records them at the table) and explain the result with `call.say`. Build the dice expression in the module from the sheet's values; the platform only reads `XdN`, `khK`/`klK` and constants.

The code is under the [MIT License](../../LICENSE), like the other examples.
