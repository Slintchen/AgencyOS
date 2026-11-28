import { bundledModules } from "./modules.js";
import type { AnyModule } from "./sdk/index.js";

// Capabilities of the platform itself; each module adds its own from its manifest.
const platformCapabilities = [
  "public-client-parity",
  "offline.snapshot-v1",
  "notifications.feed-v1",
  "dice.v1",
  "grants.v1",
];

/** `GET /protocol` for a server running `modules`. */
export const protocolFor = (modules: readonly AnyModule[]) => ({
  apiVersion: "v1",
  contractVersion: "1.7.0",
  minimumClientContract: "1.0.0",
  capabilities: [...platformCapabilities, ...modules.flatMap((m) => m.capabilities)],
  socketIo: { path: "/socket.io", protocolVersion: 5, engineIoVersion: 4 },
  deprecationPolicy: "docs/api-compatibility.md",
});

export const protocolInfo = protocolFor(bundledModules);
