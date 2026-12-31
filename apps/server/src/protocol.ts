import { bundledModules } from "./modules.js";
import { offlineModules } from "./offline.js";
import type { AnyModule } from "./sdk/index.js";

// Capabilities of the platform itself; each module adds its own from its manifest. Offline
// snapshots are offered only while a module provides one.
const platformCapabilities = (modules: readonly AnyModule[], musicCandidate: boolean) => [
  "public-client-parity",
  "auth.browser-session-v1",
  "auth.profile-v1",
  "auth.registration-email-v1",
  "admin.settings-v1",
  "storage.scenario-shelf-v1",
  "storage.scenario-repository-v1",
  "admin.sdk-packages-v1",
  "admin.sdk-web-v1",
  "admin.sdk-upgrade-v1",
  "auth.temporary-password-v1",
  ...(offlineModules(modules).length ? ["offline.snapshot-v1"] : []),
  "notifications.feed-v1",
  "social.invitations-v1",
  "dice.v1",
  "grants.v1",
  "tables.push-v1",
  "modules.v1",
  "modules.card-v1",
  "tables.generic-v1",
  "tables.scenario-studio-v1",
  "tables.scenario-resources-v1",
  "tables.scenario-releases-v1",
  "tables.scenario-adapters-v1",
  "tables.scenario-rules-v1",
  "tables.rule-sets-v1",
  "tables.multiclass-v1",
  "tables.features-v1",
  "tables.auto-combat-v1",
  "tables.chat-v1",
  "tables.dice-bridge-v1",
  "tables.dice-bot-setup-v1",
  "tables.dice-bridge-channels-v1",
  "tables.dice-bridge-sheets-v1",
  "tables.rulebooks-v1",
  "tables.board-v1",
  ...(musicCandidate ? ["tables.music-v1"] : []),
  "tables.board-put-once-v1",
  "tables.tactical-v1",
  "tables.tactical-events-v1",
  "tables.tactical-setup-v1",
  "tables.chapter-maps-v1",
  "tables.scene-chat-v1",
  "tables.pack-pawns-v1",
  "tokens.library-v1",
  "tokens.character-packs-v1",
  "sheets.v1",
  "sheets.creation-v1",
  "sheets.npc-seats-v1",
  "sheets.snapshots-v1",
  "themes.v1",
];

/** `GET /protocol` for a server running `modules`. */
export const protocolFor = (modules: readonly AnyModule[], musicCandidate = false) => ({
  apiVersion: "v1",
  contractVersion: "1.62.0",
  minimumClientContract: "1.0.0",
  capabilities: [
    ...platformCapabilities(modules, musicCandidate),
    ...modules.flatMap((m) => m.capabilities),
  ],
  socketIo: { path: "/socket.io", protocolVersion: 5, engineIoVersion: 4 },
  deprecationPolicy: "docs/api-compatibility.md",
});

export const protocolInfo = protocolFor(bundledModules);
