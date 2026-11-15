# API change log

**English** | [简体中文](api-changelog.zh-CN.md)

## 1.2.0 — 2026-11-16 — CoC7 play and combat (additive)

Added public/private custom dice, Luck, recall/mutation lookup, character/NPC speech and a separate combat state machine with ammunition and damage. See [operations and boundaries](coc7-play.md). Minimum contract remains 1.0.0; clients should tolerate new roll.kind values/optional fields and discover capabilities before exposing controls.

## 2026-11-16 — CoC7 image response hotfix (compatible)

- Fix authenticated room-image downloads returning HTTP 200 with an empty body: explicitly extract bytes from MongoDB BSON `Binary` before sending them. Existing uploaded images require no migration or re-upload.
- Image responses now use `Cache-Control: private, no-store`, `Vary: Authorization` and `nosniff`; room membership checks and URLs are unchanged. Refresh pages holding old broken image blobs; this does not require a client contract upgrade.
- Regression checks compare downloaded PNG bytes with the upload for both its sender and the Keeper, and retain non-member rejection checks. All 50 server tests and the server build pass.
- Verified the existing Edge investigation page after reload/history loading: both original images decoded successfully (328×200 and 1280×1280).

## 1.1.0 — 2026-11-15

- Add optional `offline.snapshot-v1` and `GET /offline/snapshot?module=ta|coc7`. Explicit resource whitelist, role filtering, no private streams or GM notes, and a maximum 24-hour/session-bound lifetime.
- Existing CoC `no-store` responses remain unchanged. Clients clear snapshots and cached identity on logout and reject expired exports.
- Native WinUI replaces the Electron prototype. Independent C# verifies both complete workflows, real Socket.IO and both snapshot exports. Minimum client contract remains 1.0.0; existing clients need no upgrade for ordinary v1 operations.

## 1.0.0 — 2026-11-15

- Establish the first reviewed `/api/v1` contract baseline. Existing business paths, authentication and persisted user data remain compatible.
- Add public `/protocol` discovery and explicit support for the packaged desktop origin `agency://app` with the same bearer authorization as all clients.
- Publish complete request/response models, binary responses and Socket.IO recovery rules. Share request validation definitions with handlers.
- Validate both complete workflows with an independent PowerShell 7 client and actual-response schema checks.
- Require public interface parity for Web, Electron and third-party clients. No routes are deprecated; no migration is required for existing clients.
