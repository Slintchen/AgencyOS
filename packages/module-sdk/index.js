// The module SDK as a rules module imports it: `import { defineModule } from "@agencyos/module-sdk"`.
// Until the SDK is published as its own package (phase 5), this forwards to the server's built
// SDK, so a module loaded by a server running from apps/server/dist shares that server's SDK.
// Servers run with tsx (development, tests) map the name to the TypeScript source instead
// (apps/server/tsconfig.json `paths`), again the copy that server runs.
export * from "../../apps/server/dist/sdk/index.js";
