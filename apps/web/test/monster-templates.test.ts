import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { RulesModule, Sheet } from "../src/platform/types";
import { monsterInstanceCard, monsterTemplates } from "../src/platform/dungeon/monsters/card";
import {
  monsterConfiguration,
  monsterFeatures,
} from "../src/platform/dungeon/monsters/configuration";
import { prepareMonster, seatMonster } from "../src/platform/dungeon/monsters/seat";

const capabilities = [
  "board-encounter",
  "monster-templates",
  "monster-actions",
  "monster-defenses",
  "legendary",
].map((name) => `dnd5e.${name}-v1`);
const actions = ["monsterMultiattack", "monsterFlame", "monsterLegendary", "monsterLair"];
const choices = (id: string, values: string[]) => ({
  id,
  type: "choice",
  options: values.map((value) => ({ value })),
});
const fields = [
  { id: "monsterTemplateId", type: "text", edit: "owner" },
  ...["monsterNpc", "monsterFlameReady", ...actions].map((id) => ({
    id,
    type: "boolean",
    edit: "both",
  })),
  {
    id: "monsterDefenses",
    type: "list",
    maxItems: 2,
    edit: "both",
    item: [
      choices("damageType", ["fire", "acid"]),
      choices("effect", ["resist", "immune", "vulnerable"]),
    ],
  },
  {
    id: "monsterRecharge",
    type: "list",
    maxItems: 1,
    edit: "both",
    item: [
      { id: "name", type: "text", maxLength: 8 },
      { id: "ready", type: "boolean" },
    ],
  },
];
const editions = ["2014", "2024"] as const;
const rules = {
  id: "dnd5e",
  state: "running",
  capabilities,
  sheets: {
    kinds: editions.map((ruleSet) => ({
      id: `adventurer${ruleSet}`,
      ruleSet,
      hostSeat: true,
      groups: [{ fields }],
    })),
  },
} as RulesModule;
const old = { ...rules, capabilities: [capabilities[0]] };
const source = {
  id: "original",
  name: "守卫",
  module: "dnd5e",
  kind: "adventurer2024",
  owner: { id: "dm" },
  access: { owner: true },
  version: 3,
  tables: [{ id: "table", seat: "npc" }],
  values: { monsterNpc: true, damage: 7, monsterFlameReady: false, monsterTraits: "秘密" },
} as Sheet;
const table = {
  id: "table",
  module: "dnd5e",
  ruleSet: "2024",
  status: "active",
  access: { host: true },
  allowMulticlass: false,
  npcs: [],
};
const instance = {
  ...source,
  id: "new",
  name: "守卫乙",
  values: { monsterNpc: true, monsterTemplateId: source.id },
};
function form() {
  const data = new FormData();
  data.set("name", " 守卫乙 ");
  data.set("monsterTemplateId", source.id);
  for (const key of [...actions, "monsterFlameReady", "damage", "monsterTraits"])
    data.set(key, "on");
  data.set("damageType", "fire");
  data.set("effect", "resist");
  data.set("rechargeName", " 踏浪 ");
  return data;
}

test("双版模板：只列自己的同版快速 NPC，允许已入桌来源，不保留私稿和战斗状态", () => {
  for (const edition of editions) {
    const own = { ...source, kind: `adventurer${edition}` };
    const sheets = [
      own,
      { ...own, kind: edition === "2014" ? "adventurer2024" : "adventurer2014" },
      { ...own, module: "other" },
      { ...own, access: { ...own.access, owner: false } },
      { ...own, owner: { ...own.owner, id: "other" } },
      { ...own, values: { monsterNpc: "true" } },
      { ...own, snapshot: { tableId: "table", takenAt: "then" } },
    ];
    const options = monsterTemplates(rules, edition, "dm", sheets);
    assert.deepEqual(options, [{ id: source.id, name: source.name, version: source.version }]);
    assert.deepEqual(monsterTemplates(old, edition, "dm", sheets), []);
    assert.throws(() => monsterInstanceCard(old, edition, form(), options[0], "dm"));
    const forged = form();
    forged.set("monsterTemplateId", "other");
    assert.throws(() => monsterInstanceCard(rules, edition, forged, options[0], "dm"));
    const { request } = prepareMonster(
      table.id,
      edition,
      monsterInstanceCard(rules, edition, form(), options[0], "dm"),
    );
    assert.deepEqual(request, {
      module: "dnd5e",
      kind: own.kind,
      name: instance.name,
      values: { monsterTemplateId: source.id },
      operationId: request.operationId,
    });
  }
});

test("动作、防御和手动充能须有对应能力及可写声明，不采纳消耗、来源或原文", () => {
  for (const kind of rules.sheets!.kinds) {
    const data = form();
    data.append("damageType", "fire");
    data.append("effect", "vulnerable");
    assert.deepEqual(monsterConfiguration(rules, kind, data), {
      monsterMultiattack: true,
      monsterFlame: true,
      monsterLegendary: true,
      monsterLair: true,
      monsterDefenses: [
        { damageType: "fire", effect: "resist" },
        { damageType: "fire", effect: "vulnerable" },
      ],
      monsterRecharge: [{ name: "踏浪", ready: true }],
    });
    assert.deepEqual(monsterConfiguration(old, kind, data), {});
    assert.deepEqual(monsterConfiguration(rules, { ...kind, groups: [] }, data), {});
    assert.deepEqual(monsterConfiguration(rules, kind, new FormData()), {});
    assert.deepEqual(
      monsterFeatures({ ...rules, capabilities: capabilities.slice(0, -1) }, kind).actions.map(
        (a) => a.id,
      ),
      actions.slice(0, 2),
    );
    for (const [key, value] of [
      ["damageType", "script"],
      ["effect", "unknown"],
      ["rechargeName", " "],
      ["rechargeName", "x".repeat(9)],
    ]) {
      const invalid = form();
      invalid.set(key, value);
      assert.throws(() => monsterConfiguration(rules, kind, invalid));
    }
    data.set("effect", "resist");
    assert.throws(() => monsterConfiguration(rules, kind, data), /条数/);
    data.append("effect", "resist");
    assert.throws(() => monsterConfiguration(rules, kind, data), /重复/);
    data.append("damageType", "acid");
    data.append("effect", "immune");
    assert.throws(() => monsterConfiguration(rules, kind, data), /条数/);
  }
});

function simulate(t: TestContext, replies: unknown[]) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => null },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  return t.mock.method(globalThis, "fetch", async () => {
    const data = replies.shift();
    if (!data) throw new Error("lost response");
    return Response.json({ data });
  });
}
const create = () =>
  prepareMonster(table.id, "2024", monsterInstanceCard(rules, "2024", form(), source, "dm"));

test("陈旧来源、跨账号、错版、非快速、兼职与失效会话在写入前拦截", async (t) => {
  const invalid = [
    { ...source, version: 4 },
    { ...source, owner: { id: "other" } },
    { ...source, kind: "adventurer2014" },
    { ...source, values: {} },
    { ...source, values: { monsterNpc: true, multiclass: [{}] } },
  ];
  const mock = simulate(t, [...invalid.flatMap((s) => [table, s]), table, source]);
  for (const _ of invalid)
    await assert.rejects(
      seatMonster(create(), () => true),
      /模板|兼职/,
    );
  let checks = 0;
  assert.equal(await seatMonster(create(), () => ++checks < 3), undefined);
  assert.equal(mock.mock.callCount(), (invalid.length + 1) * 2);
  for (const c of mock.mock.calls) assert.equal(c.arguments[1]?.body, undefined);
});

test("模板建卡和入桌丢响应分别重放、重读，永不把模板本身入桌", async (t) => {
  const mock = simulate(t, [
    table,
    source,
    null,
    table,
    instance,
    null,
    { ...table, npcs: [{ sheetId: instance.id }] },
    table,
    source,
    source,
  ]);
  const attempt = create();
  const run = () => seatMonster(attempt, () => true);
  await assert.rejects(run(), { status: 0 });
  await assert.rejects(run(), { status: 0 });
  assert.deepEqual(await run(), { id: instance.id, name: instance.name });
  await assert.rejects(
    seatMonster(create(), () => true),
    /未确认/,
  );
  const writes = mock.mock.calls.flatMap((c) =>
    c.arguments[1]?.body ? [JSON.parse(String(c.arguments[1].body))] : [],
  );
  assert.deepEqual(writes.slice(0, 3), [
    attempt.request,
    attempt.request,
    { sheetId: instance.id },
  ]);
  assert.notEqual(writes[3].operationId, attempt.request.operationId);
  assert.equal(writes.length, 4);
});
