# Public offline snapshots

**English** | [简体中文](offline-snapshots.zh-CN.md)

Contract **1.1.0**, optional capability **`offline.snapshot-v1`**, added without raising `minimumClientContract` (1.0.0). All clients may call authenticated `GET /api/v1/offline/snapshot?module=ta|coc7`. No installer, official-client token or privileged channel is required. An older v1 server can return 404; disable persisted CoC offline reading in that case.

The ordinary `{data}` envelope contains `schemaVersion:1`, `module`, `account` (the server-validated public user), `generatedAt`, `expiresAt`, `resources:[{path,value}]`, and `policy:{readOnly:true,clearOnLogout:true,excluded:[...]}`. Exact field models and errors are in [OpenAPI](../contracts/openapi-v1.json). Query `module` is required; invalid input is 400, invalid/expired session is 401. Responses use `Cache-Control: private, max-age=0, must-revalidate` and `Vary: Authorization`.

| Module | Snapshot v1 resource keys (`resources[].path`) | Permissions / projection |
| --- | --- | --- |
| TA | `/catalog`, `/characters/me` for players or `/gm/characters` for GMs, `/missions` | Same character-read role boundary as live `/ta/...` endpoints; mission briefs only, published or enrolled missions for players. Snapshot `schemaVersion: 1` retains these unprefixed resource keys for compatibility even though live TA HTTP routes moved to `/ta/...`. |
| CoC7 | `/coc7/catalog`, `/coc7/characters`, `/coc7/scenarios` | Player's own cards or all cards for an authenticated GM; public scenario briefs with no participant review data and `canStart:false` |

Never persist messages/private threads, GM/Keeper mission notes, NPCs, restricted documents/archives, media, music cookies or sound sources using this export. The snapshot's task/scenario entries are intentionally brief projections, not full live resource replacements. Offline use is **read-only**; do not queue dice, invent server results or use stale permissions to submit writes.

Expiry is the earlier of **24 hours** or the authenticating session's expiry. Cache keys include server, account, module and resource. Store expiry alongside each entry, reject expired entries and delete all account rows and cached offline identity on logout/401. In-flight writers must be revoked on logout so a late reply cannot resurrect private data. Revalidate `/auth/me` on reconnect before enabling writes. Offline restart in the native client requires opting into remembered login and a still-valid encrypted token plus an unexpired server-issued snapshot; no token is stored in SQLite.

Ordinary CoC endpoints retain `private, no-store`; this explicit endpoint is the permission to store the limited export. It does not authorize persisting any other response. Third-party clients should implement the same restrictions. Local storage is under the device user's control; server logout cannot remotely erase copies made by a noncompliant external client.

The platform validates snapshots with `npm run test:contract`. Set `AGENCY_WINUI_ROOT` as described in the [native client guide](desktop.md), then run `npm run verify:csharp-client` to call both modules' snapshot endpoints from the standalone WinUI checkout and check the actual responses against the public schema.
