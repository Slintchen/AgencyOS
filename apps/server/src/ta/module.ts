// The Triangle Agency (《三角机构》) rules module as the platform sees it. Its code is loaded
// only when the module starts.
import { defineModule, isPlatformGm } from "../sdk/index.js";
import type { registerTriangle } from "./api.js";
import type { ArchiveData } from "./archives.js";
import { offlineTaCard } from "./offline.js";

declare module "../sdk/index.js" {
  interface ModuleOptions {
    /** Triangle Agency's archive records. Tests supply fixtures; defaults to the bundled archive. */
    archiveData?: ArchiveData;
    /** Explicit compatibility mode for deployments with public HQ enrollment. */
    taOpenHeadquarters?: boolean;
  }
}

export type Triangle = Awaited<ReturnType<typeof registerTriangle>>;

export const triangleModule = defineModule<Triangle>({
  id: "ta",
  name: "三角机构",
  version: "1.8.0",
  sdk: "0.3.1",
  card: { material: "enamel", iconUrl: "/module-cards/ta/qa.svg", accent: "#C8102E" },
  routePrefixes: ["/ta"],
  readyHeader: "X-Agency-TA-Ready",
  // `ta.prefixed-routes`: every route below is served under /api/v1/ta (contract 1.8.0).
  capabilities: [
    "triangle-agency",
    "triangle.socketio-v4",
    "ta.prefixed-routes",
    "ta.branches-v1",
    "ta.company-comms-v1",
  ],
  // By default only GMs and grant holders start missions. A per-module override takes precedence.
  tables: {
    openHosting: false,
    features: { chat: false, rulebooks: false, board: true, autoCombat: false },
  },
  // The rules have no free rolls; every roll is a rules check the module makes.
  dice: { freeRolls: false },
  // Pick a company before opening its site and workbench.
  client: { web: "/ta/branches" },
  legacy: {
    // Deployed before the `{id}Name` rule; renaming them would need a migration of that data.
    // `images` is the GridFS bucket of portraits and room images.
    // Before the `/{id}` rule TA served its routes without a prefix. Those paths stay, deprecated,
    // until the sunset announced in docs/api-changelog.md (at least 180 days, as the policy asks).
    routes: {
      prefixes: [
        "/catalog",
        "/dashboard",
        "/archives",
        "/documents",
        "/characters",
        "/gm/characters",
        "/missions",
        "/rooms",
        "/media",
      ],
      deprecated: "2026-11-29",
      sunset: "2027-06-01",
    },
    collections: [
      "characters",
      "missions",
      "rooms",
      "messages",
      "media",
      "auditLogs",
      "ruleDocuments",
      "images.files",
      "images.chunks",
    ],
  },
  contract: async () => ({
    requestSchemas: {
      ...(await import("./request-schemas.js")).triangleRequestSchemas,
      ...(await import("./branches.js")).branchRequests,
    },
  }),
  async register(ctx) {
    const { registerTriangle } = await import("./api.js");
    // Everything TA keeps is in its own (legacy) collections, through `ctx.storage`.
    return registerTriangle(ctx);
  },
  async offline(ta, user) {
    await ta.requireHeadquarters(user);
    const cards = (await ta.characterQueries.offlineCards(user)).map(offlineTaCard);
    return [
      { path: "/catalog", value: ta.catalog },
      {
        path: isPlatformGm(user) ? "/gm/characters" : "/characters/me",
        value: isPlatformGm(user) ? cards : (cards[0] ?? null),
      },
      { path: "/missions", value: await ta.missionQueries.offlineBriefs(user) },
    ];
  },
  // Mission rooms. Joining any module's table by its id comes with per-table push.
  realtime: { roomAccess: (ta, roomId, user) => ta.roomAccess(roomId, user) },
  // Private headquarters keeps the pre-upgrade staff. New accounts join by invitation.
  async signedIn(ta, user) {
    if (ta.openHQ && user.role === "player") await ta.ensureCard(user);
  },
});
