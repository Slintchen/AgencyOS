// The CoC7 (直面深渊) rules module as the platform sees it. Its code is loaded only when the
// module starts.
import { defineModule } from "../sdk/index.js";
import { offlineCocCard } from "./offline.js";
import type { createCoc7Queries } from "./queries.js";

export const coc7Module = defineModule<ReturnType<typeof createCoc7Queries>>({
  id: "coc7",
  name: "直面深渊（CoC7）",
  version: "1.7.0",
  sdk: "0.1.1",
  routePrefixes: ["/coc7"],
  readyHeader: "X-Agency-CoC7-Ready",
  capabilities: [
    "coc7",
    "coc7.custom-dice",
    "coc7.luck",
    "coc7.retract",
    "coc7.combat-v1",
    "coc7.npc-speech",
    "coc7.custom-weapons",
    "coc7.whispers",
    "coc7.music",
    "coc7.xlsx-multi-template",
    "coc7.import-manual-fill",
    "coc7.portrait-v1",
    "coc7.private-scenarios",
  ],
  // Under open hosting every user may start scenarios; each keeps only their own.
  tables: { openHosting: true },
  // Players may make free rolls during an investigation; they go into the scenario's record.
  dice: { freeRolls: true },
  contract: async () => ({
    requestSchemas: (await import("./request-schemas.js")).cocRequestSchemas,
  }),
  async register(ctx) {
    const [{ registerCoc7 }, { createCoc7Queries }] = await Promise.all([
      import("./api.js"),
      import("./queries.js"),
    ]);
    // Everything CoC7 keeps is in its own collections (`ctx.storage`); it never takes `ctx.db`.
    const queries = createCoc7Queries(ctx.storage);
    await registerCoc7(ctx, queries);
    return queries;
  },
  async offline(coc7, user) {
    return [
      { path: "/coc7/catalog", value: coc7.catalog },
      { path: "/coc7/characters", value: (await coc7.cardsForViewer(user)).map(offlineCocCard) },
      { path: "/coc7/scenarios", value: await coc7.offlineBriefs() },
    ];
  },
});
