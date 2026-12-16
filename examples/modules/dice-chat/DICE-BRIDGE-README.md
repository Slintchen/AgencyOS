# External dice bots

**English** | [简体中文](DICE-BRIDGE-README.zh-CN.md)

Each table can use one external bot or switch back to the platform dice roller. Choose **standalone Dice!** for a new bot or **OneBot v11** to connect an existing bot that acts as a forward WebSocket client. Both modes use the same platform API. The connector runs on the bot owner's machine and polls the platform via HTTPS. Replace the example URL with your site.

Only public posts starting with `/`, `／` or `.` are delivered to the bot. Ordinary roleplay messages stay at the table. Hidden roll commands, including notes, are public. Private replies are delivered only to the initiating player. Group replies are public. Check how your bot classifies replies before play. The bot cannot read or edit platform character sheets. Commands such as `/st` use its own data.

## Connect an existing bot

Download `dice-bridge-connector.mjs` from the table's external bot panel. Put it in a new directory and run these commands there with Node.js 22 or later.

```powershell
npm install --no-save ws@8.21.3
node dice-bridge-connector.mjs init-onebot https://play.example.com "My bot"
node dice-bridge-connector.mjs connector-config.json
```

1. Add `ws://127.0.0.1:3211/` as a forward WebSocket connection in the bot. Set its Access Token to `onebot.accessToken` in `connector-config.json`. The local endpoint also accepts separate `/api` and `/event` connections, one client per role.
2. Import only `connection.json` in the table panel. Keep `connector-config.json` on the bot device. A platform GM may publish a global bot. The host selects the bot for the table.
3. Test `/r d6` and `/rh d100`. The connector translates the leading slash into a dot. Virtual groups and user IDs are scoped to a table. Existing QQ records do not sync, and nothing is broadcast to real QQ groups.

The [OneBot v11 forward WebSocket](https://github.com/botuniverse/onebot-11/blob/master/communication/ws.md) text subset includes group message events, `get_login_info`, `get_status`, `get_version_info`, `send_msg`, `send_group_msg`, `send_private_msg` and `echo`. Replies are limited to the current virtual group or author. Requests are serialized. `onebot.replyWindowMs` defaults to 1,800 ms and accepts 100–30,000 ms. Unsolicited messages outside the window are rejected. Once delivery starts, interrupted commands are not replayed automatically. Incomplete replies may be lost.

## Build a standalone bot on Windows x64

Install Node.js 22 or later and the Visual Studio x64 C++ tools. Obtain the [Dice! v2.6.5 source and Windows x64 core](https://github.com/Dice-Developer-Team/Dice/releases/tag/v2.6.5) separately. The source directory passed as `DiceSource` must contain `Dice/json.hpp`. From the repository root, prepare a clean local kit.

```powershell
./examples/modules/dice-chat/runtime/build.ps1 -DiceSource .runtime/dice-source -OutputDirectory .runtime/dice-standalone
```

Copy `w4123.Dice.windows.amd64.dll` to the output directory alongside `dice-host.exe`. From that directory run the setup once. Start the runtime and connector in separate terminals.

```powershell
node runtime/setup.mjs https://play.example.com "Standalone Dice!"
node runtime/server.mjs runtime-config.json
node dice-bridge-connector.mjs connector-config.json
```

Import `connection.json` and select the bot. The runtime uses absolute paths. Update them if you move it. Keep the runtime's local master, self echo and `.send` available. Startup checks the queue before accepting commands. A failed check stops startup with a diagnostic. The host uses `.send me` for delivery markers, independent of the roll template. The core, compiled host and distribution ZIP are excluded from source control.

## Permissions and recovery

- Each account can register up to five active personal bots and may select them only on tables it hosts. Revocation frees a slot. Global publication requires a platform GM. Table viewers can read the selection. Only hosts can change it.
- Old history is excluded. The connector can read only eligible public commands at bound tables and submit replies for its own active requests. A private reply whose reader has left is discarded. Switching bots, ending a table or losing hosting rights invalidates old requests. A revoked connector stops.
- Stop with Ctrl+C. Use the same configuration and data directory to resume. Keep connection packages, configuration, `.state.json` and the `agencyos-requests` journal private. Local records may include private roll results. A missing job releases its slot without repeating the roll. Transient I/O errors return HTTP 503. An interrupted execution with no saved result requires operator review before the table is rebound.

## Public API and module integration

Check `tables.dice-bridge-v1` in `GET /api/v1/protocol`. A module targeting SDK `0.3.3` opts into platform chat and declares `<module-id>.dice-bridge-v1` in its capabilities. When `await ctx.diceBridge?.active(tableId)` is true, submit public commands as table messages and skip the module's own parser. This also works without Generic Troupe installed.

Routes are relative to `/api/v1/dice-bridge`. Use the signed-in account for the first four rows. The last two use the connector's `X-Dice-Bridge-Token` header and each permits 180 requests per minute per address, subject to platform limits.

| Operation | Endpoint | Behavior |
| --- | --- | --- |
| Download | `GET /connector` | JavaScript connector |
| List or import | `GET /bots`, `POST /bots` | `package` from `connection.json`, `scope` of `personal` or `global` |
| Revoke | `DELETE /bots/{botId}` | Owner or platform GM |
| Selection | `GET /tables/{tableId}/bot`, `PUT /tables/{tableId}/bot` | Submit `botId`, or `null` to disable |
| Poll | `GET /bridges/{bridgeId}/inbox` | One eligible public command or `null` |
| Reply | `POST /bridges/{bridgeId}/result` | `requestId` and `outputs`, replay identical results only. Drop a single `409 DICE_BRIDGE_STALE` reply. On older servers confirm authorization via inbox before dropping a stale `403` or `404` |

## Runtime protocol and checks

A custom local runtime can implement HTTP Digest `POST /api/commander`. It receives `mode: "agencyos"`, a stable UUID `requestId`, and `message` containing decimal string IDs `uid` and `gid`, `nick` and `fromMsg`. Return `protocol: "agencyos.dice/v1"`, `code: 0`, the same `requestId`, and an `outputs` array of `{visibility: "private" | "table", text: string}`. At most 32 messages of 2,000 UTF-16 code units each are accepted. Return an empty array when silent. Persist results by request ID to avoid duplicate rolls. `code: -1` signals a terminal execution error.

Run `npm exec --workspace @triangle/server -- tsx --test test/dice-chat-bridge.test.ts` from the repository root. Set `DICE_RUNTIME_CONFIG` to the absolute path of a running test runtime's configuration to include the real Dice! integration case.
