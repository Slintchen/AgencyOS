// The CoC7 (直面深渊) rules module as the platform sees it. Its code is loaded only when the
// module starts.
import { defineModule, type RuleDeclaration } from "../sdk/index.js";
import { offlineCocCard } from "./offline.js";
import type { createCoc7Queries } from "./queries.js";

// Authoring hints, not dice instructions. An unlabelled edition is a separate choice.
const rules: RuleDeclaration = {
  version: 1,
  blocks: [
    { key: "skill", label: "检定项目", type: "text", maxLength: 80 },
    { key: "grade", label: "成功等级", type: "enum", options: ["常规", "困难", "极难"] },
    { key: "allowPush", label: "可尝试孤注一掷", type: "boolean" },
  ],
  people: [
    { key: "str", label: "力量", type: "number", min: 0, max: 999 },
    { key: "dex", label: "敏捷", type: "number", min: 0, max: 999 },
    { key: "hp", label: "生命值", type: "number", min: 0, max: 999 },
  ],
};

export const coc7Module = defineModule<ReturnType<typeof createCoc7Queries>>({
  id: "coc7",
  name: "直面深渊（CoC7）",
  version: "1.25.0",
  sdk: "0.3.17",
  studioRules: [rules, { ...rules, edition: "7e" }],
  card: { material: "paper", coverUrl: "/module-cards/coc7/parchment.webp", accent: "#6B492D" },
  routePrefixes: ["/coc7"],
  readyHeader: "X-Agency-CoC7-Ready",
  capabilities: [
    "coc7",
    "coc7.dice-bridge-v1",
    "coc7.custom-dice",
    "coc7.luck",
    "coc7.retract",
    "coc7.combat-v1",
    "coc7.advanced-combat-v1",
    "coc7.mythos-v1",
    "coc7.chase-v1",
    "coc7.combat-treatment-v1",
    "coc7.combat-console-v1",
    "coc7.roll-replay-v1",
    "coc7.opposed-links-v1",
    "coc7.opposed-rolls-v1",
    "coc7.push-roll-v1",
    "coc7.sanity-v1",
    "coc7.experience-v1",
    "coc7.recovery-v1",
    "coc7.cover-confirm-v1",
    "coc7.npc-speech",
    "coc7.npc-combat-lines-v1",
    "coc7.custom-weapons",
    "coc7.whispers",
    "coc7.music",
    "coc7.xlsx-multi-template",
    "coc7.import-manual-fill",
    "coc7.portrait-v1",
    "coc7.private-scenarios",
    "coc7.scenario-studio-v1",
    "coc7.scenario-rules-v1",
    "coc7.studio-handbook-v1",
    "coc7.studio-suggestions-v1",
    "coc7.studio-recap-v1",
    "coc7.chapter-maps-v1",
    "coc7.enrollment-v1",
    "coc7.copy-enrollment-v1",
    "coc7.snapshots-v1",
    "coc7.archive-v1",
    "coc7.history-v1",
    "coc7.statistics-v1",
    "coc7.push-v1",
  ],
  // Under open hosting every user may start scenarios; each keeps only their own.
  tables: {
    openHosting: true,
    features: {
      chat: false,
      rulebooks: false,
      board: true,
      music: true,
      autoCombat: true,
      tacticalMap: true,
      sceneChat: true,
    },
    tactical: {
      turns: ["shared", "ordered"],
      downVision: "none",
      downMove: "deny",
      annotations: 3,
      volume: 0.3,
    },
    tacticalCards: (instance, table) => instance.tacticalCards(table),
  },
  // Players may make free rolls during an investigation; they go into the scenario's record.
  dice: { freeRolls: true },
  client: { web: "/coc" },
  // Platform GMs observing a scenario read its records (REST), so they may join its channel too.
  realtime: { spectators: true },
  contract: async () => ({
    requestSchemas: (await import("./request-schemas.js")).cocRequestSchemas,
    events: (await import("./push.js")).coc7Events,
  }),
  async register(ctx) {
    const [{ registerCoc7 }, { createCoc7Queries }] = await Promise.all([
      import("./api.js"),
      import("./queries.js"),
    ]);
    // Everything CoC7 keeps is in its own collections (`ctx.storage`).
    const queries = createCoc7Queries(ctx.storage);
    await registerCoc7(ctx, queries);
    return queries;
  },
  async offline(coc7, user) {
    return [
      { path: "/coc7/catalog", value: coc7.catalog },
      { path: "/coc7/characters", value: (await coc7.cardsForViewer(user)).map(offlineCocCard) },
      { path: "/coc7/scenarios", value: await coc7.offlineBriefs(user) },
    ];
  },
});
