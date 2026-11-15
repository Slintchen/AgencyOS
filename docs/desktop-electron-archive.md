# AgencyOS desktop client

**English** | [简体中文](desktop.zh-CN.md)

The first official-project client uses Electron + React + TypeScript. It bundles the same UI assets as Web and connects to the public API. It is a connected client, not a bundled server or offline campaign database.

## Run and package

From the repository root, install Node.js 22+ dependencies with `npm ci`. If your npm configuration disables dependency scripts, run `node node_modules/electron/install.js` to install the pinned official runtime. Then:

```powershell
npm run desktop
npm run desktop:package
```

Windows x64 output: `apps/desktop/dist/AgencyOS-win32-x64/AgencyOS.exe`. The directory is portable and must be distributed as a whole, including licenses. The first build is unsigned; code signing and an automatic update service are not implemented. macOS/Linux packaging has not been validated in this release.

The login page selects Triangle Agency or CoC7 and player or GM/Keeper identity. It uses the same account and `/auth/login`; selecting GM does not grant a role. The native shell provides a settings window, a configurable HTTPS server (HTTP only on loopback), a local background image up to 12 MB, opacity and blur. UI structure is fixed. Preferences and a copied image are stored in Electron's per-user application data directory. Passwords are not stored; sessions remain scoped to the window. Changing servers clears the session and reloads the local app.

Default server: `https://trpg.farstar.live`. For local testing, start the existing server and choose `http://127.0.0.1:3001`. A compatible server must allow the `agency://app` browser origin; this is merely CORS permission, not authentication or a new business channel. New servers advertise capabilities through `/api/v1/protocol`.

## Boundaries

`apps/desktop/main.mjs` owns windows, local files and the constrained IPC bridge. The renderer is sandboxed with Node integration disabled and context isolation enabled. It loads packaged files through `agency://app`, not arbitrary remote JavaScript. Background images are selected through a native dialog, checked by signature, copied into app data and served through one fixed URL. Users cannot supply HTML, JavaScript or layout CSS.

Renderer business requests use the shared API layer in `apps/web/src/api.ts`; TA sockets use that server's public `/socket.io`. NPCs, music accounts, chat, dice, character changes and exports retain server authorization. Native IPC has no business methods or database credentials. External HTTP(S) links open in the system browser; renderer navigation, new privileged windows and permission requests are blocked.

See [the public compatibility policy](api-compatibility.md), [third-party tutorial](client-development.md) and [independent PowerShell client](../examples/powershell/README.md). New business features must work through these interfaces before being exposed in the desktop UI.
