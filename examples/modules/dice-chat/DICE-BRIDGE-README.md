# External dice bots

**English** | [简体中文](DICE-BRIDGE-README.zh-CN.md)

When creating a Generic Troupe table, choose the built-in roller, a personal bot or a platform bot. In CoC7, the Keeper can bind, switch or disconnect a bot at the table. Choose **standalone Dice!** for a new bot or **OneBot v11** to connect an existing bot that acts as a forward WebSocket client. Both modes use the same platform API. The connector runs on the bot owner's machine and polls the platform via HTTPS. Replace the example URL with your site.

### Using your sheet with standalone Dice! (contract 1.58.0)

**Choose a bot operator you trust.** They may retain commands, direct bot messages and check values. Automatic sync excludes notes, secrets, private fields and player-to-player whispers. OneBot v11 does not auto-sync.

- At an active table, only your own seated character is eligible. CoC7 sends the approved investigator’s checkable attributes, current HP, MP, SAN, luck and skills. Generic Troupe sends public numbers, dots and current resource values from your saved sheet. Names must be 1–24 Han characters or English letters, excluding `.st` subcommands such as `clear` and `show`. Values must be integers from 0 to 999999999.
- Try `.ra 侦察` or `.ra 侦查`. Before your first command, Dice! receives all eligible fields; later commands send only platform changes. A manual `.st 侦查60` changes Dice! alone and survives unrelated value edits. Switching cards or changing the set of eligible field names isolates the virtual user; rebinding triggers a full sync.
- Open **本桌骰娘** and select **重新同步我的卡** to overwrite matching bot values before your next command. Only fields currently on your platform sheet are sent. This does not clear other bot entries or write back to the platform.

### Channels and direct messages (contract 1.26.0)

- CoC7 bot commands are limited to 2,000 UTF-16 code units, excluding the direct-message prefix. Ordinary chat still allows 6,000.
- Table, scene and faction channels have separate virtual groups. Use `/r d6` for the selected bot, or `/builtin r d6` for the built-in roller. Hidden-roll commands and notes appear in the selected channel; private results go only to the initiating user. Group replies retain the original channel and its audience even if the sender moves. A host cannot see another user's direct bot messages.
- Only commands whose first character is ASCII `/`, `.` or `\` are recognized. `.ra 50 代码不出bug` keeps the whole note. An embedded command such as `I try .ra 50`, leading whitespace and full-width punctuation do not trigger a roll. Use `/bot .r d6` to speak privately to the bot; player-to-player whispers are never forwarded.
- `POST /tables/{id}/messages` accepts at most one of `scene`, `faction` and `botPrivate:true`. Generic Troupe supports `builtin:true` on `/command`. Check `tables.dice-bridge-channels-v1`. Poll with `X-Dice-Bridge-Channels: 1`. Old connectors receive `409 DICE_BRIDGE_UPGRADE` for scoped or direct messages. Upgrade the connector and native host together. Previous virtual IDs are not migrated automatically.
- `virtualGroup` combines a five-digit virtual table number and a four-digit suffix: `0000` for the table, random `0001`–`9999` for scenes and factions. `virtualUser` is a 16-digit decimal string starting with zero, shared across channels for the same player and card but distinct across tables. Assignments persist in the database. Numeric OneBot and native IDs omit leading zeros. Direct messages carry `direct:true` and `virtualGroup:null` (native runtime: `direct:true`, `gid:"0"`).

## Connect an existing bot

Download `dice-bridge-connector.mjs` from My Bots in the module hall or System Settings → Platform Bots. Put it in a new directory and run these commands there with Node.js 22 or later.

```powershell
npm install --no-save ws@8.21.3
node dice-bridge-connector.mjs init-onebot https://play.example.com "My bot"
node dice-bridge-connector.mjs connector-config.json
```

1. Add `ws://127.0.0.1:3211/` as a forward WebSocket connection in the bot. Set its Access Token to `onebot.accessToken` in `connector-config.json`. The local endpoint also accepts separate `/api` and `/event` connections, one client per role.
2. Import only `connection.json` in My Bots or, for a global bot, in System Settings → Platform Bots. Keep `connector-config.json` on the bot device. A platform GM may publish a global bot. The host selects the bot for the table.
3. Test `/r d6` and `/rh d100`. The connector translates the leading slash into a dot. Virtual groups and user IDs are scoped to a table. Existing QQ records do not sync, and nothing is broadcast to real QQ groups.

The [OneBot v11 forward WebSocket](https://github.com/botuniverse/onebot-11/blob/master/communication/ws.md) text subset includes group message events, `get_login_info`, `get_status`, `get_version_info`, `send_msg`, `send_group_msg`, `send_private_msg` and `echo`. Replies are limited to the current virtual group or author. Requests are serialized. `onebot.replyWindowMs` defaults to 1,800 ms and accepts 100–30,000 ms. Unsolicited messages outside the window are rejected. Once delivery starts, interrupted commands are not replayed automatically. Incomplete replies may be lost.

## Build a standalone bot on Windows x64 or Linux x64

Install Node.js 22 or later. Obtain the [Dice! v2.6.5 core](https://github.com/Dice-Developer-Team/Dice/releases/tag/v2.6.5) separately for your platform.

- **Windows x64**: install the Visual Studio x64 C++ tools and download the Dice! source (`Dice/json.hpp`) plus `w4123.Dice.windows.amd64.dll`. From the repository root:

```powershell
./examples/modules/dice-chat/runtime/build.ps1 -DiceSource .runtime/dice-source -OutputDirectory .runtime/dice-standalone
```

- **Linux x64**: install `g++` and `nlohmann-json3-dev` (or pass `--dice-source` pointing to a directory containing `Dice/json.hpp`), and download `w4123.Dice.linux.amd64.dll`. From the repository root:

```sh
./examples/modules/dice-chat/runtime/build.sh --output .runtime/dice-standalone
```

Copy `w4123.Dice.windows.amd64.dll` (beside `dice-host.exe`) or `w4123.Dice.linux.amd64.dll` (beside `dice-host`) into the output directory. On Linux, the host converts between UTF-8 and Dice!'s internal GB18030 encoding via `iconv`. From that directory run the setup once, then start the runtime and connector in separate terminals (or as systemd services on Linux).

```sh
node runtime/setup.mjs https://play.example.com "Standalone Dice!"
node runtime/server.mjs runtime-config.json
node dice-bridge-connector.mjs connector-config.json
```

Import `connection.json` in My Bots or Platform Bots. Hosts can select a bot at the table. Update absolute paths if you move the runtime. Keep `.send` enabled for the startup check and queue markers. Leave Dice! 2.6.5's default `.st` acknowledgement intact: the connector verifies the number of saved attributes before rolling. The core, compiled host and distribution ZIP are excluded from source control.

**Upgrading a standalone installation:** stop the connector, then the runtime. Back up the runtime directory, including its configuration, data and request journals. Rebuild the host separately and update it, `runtime/server.mjs` and the connector together. In `Dice1/conf/console.yaml` under `dataRoot`, change the old default `master: 1` to `master: 2`. Do not rename `Dice1` or rerun setup. The bot keeps ID 1 and the local host uses ID 2 to save and check the queue without triggering Dice!'s self-echo protection. Both IDs are reserved. Existing configuration is not overwritten. Start the runtime first, then the connector after the startup check passes. OneBot needs no such migration.

## Permissions and recovery

- Each account can register up to five active personal bots and may select them only on tables it hosts. Revocation frees a slot. Global publication requires a platform GM. Table viewers can read the selection. Only hosts can change it.
- Old history is excluded. The connector receives eligible commands, direct bot messages and any sync batches at bound tables. It can reply only to its own active requests. A private reply whose reader has left is discarded. Switching bots, ending a table or losing hosting rights invalidates old requests. A revoked connector stops.
- Stop with Ctrl+C. Use the same configuration and data directory to resume. Keep connection packages, configuration, `.state.json` and the `agencyos-requests` journal private. Local records may include private roll results. A missing job releases its slot without repeating the roll. Transient I/O errors return HTTP 503. An interrupted execution with no saved result requires operator review before the table is rebound.

## Public API and module integration

Check `tables.dice-bridge-v1`, `tables.dice-bridge-sheets-v1` and the module capability (`dice-chat.dice-bridge-v1` or `coc7.dice-bridge-v1`) in `GET /api/v1/protocol`. Since SDK `0.3.4`, platform chat modules can declare `<module-id>.dice-bridge-v1`. When `await ctx.diceBridge?.active(tableId)` is true, submit commands as channel messages and skip the module's own parser. SDK `0.3.16` adds [custom chat and sheet adapters](../../../docs/module-sdk.md#external-dice-bots).

New capability `tables.dice-bot-setup-v1`. Generic modules with chat and `<module-id>.dice-bridge-v1` accept an optional `diceBotId` in `POST /tables` for a personal or global bot. Omit it for built-in rolls. `PATCH /dice-bridge/bots/{botId}` takes `{name,description}`. Owners manage personal connections and platform GMs manage global ones. Existing table binding routes remain available.

Routes are relative to `/api/v1/dice-bridge`. Use the signed-in account except for the last two rows. Those use the connector's `X-Dice-Bridge-Token` header and each permits 180 requests per minute per address, subject to platform limits.

| Operation | Endpoint | Behavior |
| --- | --- | --- |
| Download | `GET /connector` | JavaScript connector |
| List or import | `GET /bots`, `POST /bots` | `package` from `connection.json`, `scope` of `personal` or `global` |
| Edit | `PATCH /bots/{botId}` | Name (1–80) and description (0–200) without changing credentials or scope |
| Revoke | `DELETE /bots/{botId}` | Personal bot owner or, for global bots, platform GM |
| Selection | `GET /tables/{tableId}/bot`, `PUT /tables/{tableId}/bot` | Submit `botId`, or `null` to disable |
| My sync status | `GET /tables/{tableId}/sheet` | `data.state` and `data.count`, never field values |
| Refresh my sheet | `POST /tables/{tableId}/sheet` | `{}` → `{"data":{"pending":true}}`, or `409 DICE_BRIDGE_SHEET_UNAVAILABLE` if unavailable |
| Poll | `GET /bridges/{bridgeId}/inbox` | One eligible command or direct bot message or `null` |
| Reply | `POST /bridges/{bridgeId}/result` | `requestId` and `outputs`, replay identical results only. Drop a single `409 DICE_BRIDGE_STALE` reply. On older servers confirm authorization via inbox before dropping a stale `403` or `404` |

Standalone connectors add `X-Dice-Bridge-Sheets: 1` to inbox polls. If sync is required and the header is missing, upgrade the connector (`409 DICE_BRIDGE_UPGRADE`). Run `inbox.message.sheetCommands?: string[]` as ordered `.st` batches before the original command. Keep batch replies out of chat. Include `result.sheetOk: boolean` only when batches are supplied, and always in that case. On success run the command; on sync failure skip it and return `sheetOk: false` with `outputs: []`. The platform notifies the sender privately and retries sync before their next command.

## Runtime protocol and checks

A custom local runtime can implement HTTP Digest `POST /api/commander`. It receives `mode: "agencyos"`, a stable UUID `requestId`, and `message` containing decimal string IDs `uid` and `gid`, `nick` and `fromMsg`. Return `protocol: "agencyos.dice/v1"`, `code: 0`, the same `requestId`, and an `outputs` array of `{visibility: "private" | "table", text: string}`. At most 32 messages of 2,000 UTF-16 code units each are accepted. Return an empty array when silent. Persist results by request ID to avoid duplicate rolls. `code: -1` signals a terminal execution error.

Run `npm exec --workspace @triangle/server -- tsx --test test/dice-chat-bridge.test.ts` from the repository root. Set `DICE_RUNTIME_CONFIG` to the absolute path of a running test runtime's configuration to include the real Dice! integration case.
