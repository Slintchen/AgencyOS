import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { isCurrentSession, sessionGeneration, setToken } from "../src/api";
import type { RulesModule } from "../src/platform/types";
import { monsterCard, monsterKind } from "../src/platform/dungeon/monsters/card";
import { prepareMonster, seatMonster } from "../src/platform/dungeon/monsters/seat";

const dnd = {
  id: "dnd5e",
  state: "running",
  capabilities: ["dnd5e.board-encounter-v1"],
  sheets: {
    kinds: ["2014", "2024"].map((ruleSet) => ({
      id: `adventurer${ruleSet}`,
      ruleSet,
      hostSeat: true,
      groups: [
        {
          fields: [
            { id: "mainWeapon", options: [{ value: "unarmed" }, { value: "shortbow" }] },
            { id: "size", options: [{ value: "medium" }] },
          ],
        },
      ],
    })),
  },
} as RulesModule;

function form(fields: Record<string, string> = {}) {
  const data = new FormData();
  const values = {
    name: " 灰鸮 ",
    cr: "1/2",
    hp: "17",
    ac: "12",
    speed: "0",
    str: "8",
    dex: "13",
    con: "9",
    int: "6",
    wis: "12",
    cha: "7",
    initiativeAdjustment: "-1",
    mainWeapon: "unarmed",
    size: "medium",
    senses: "",
    traits: "",
    actions: "",
    diesAtZero: "on",
    ...fields,
  };
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return data;
}

test("两版使用本桌可入桌卡种，转换固定生命、护甲和步速，不复制原词条或其他字段", () => {
  for (const edition of ["2014", "2024"] as const) {
    const source = edition === "2014" ? "MM" : "XMM";
    const card = monsterCard(
      dnd,
      edition,
      form({ entries: "raw", dead: "on", hpMax: "999", actions: "俯冲" }),
      source,
    );
    assert.equal(card.module, "dnd5e");
    assert.equal(card.kind, `adventurer${edition}`);
    assert.equal(card.name, "灰鸮");
    const v = card.values;
    assert.equal(v.monsterNpc, true);
    assert.equal(v.monsterActions, "俯冲");
    assert.equal(v.monsterSource, source);
    assert.equal(v.monsterCr, "1/2");
    assert.equal(v.hpAdjustment, 8);
    assert.equal(v.armor, "custom");
    assert.equal(v.customAc, 12);
    assert.equal(v.shield, false);
    assert.equal(v.speedOverride, 0);
    assert.equal(v.initiativeAdjustment, -1);
    assert.equal(v.diesAtZero, true);
    assert.equal(v.mainMastered, edition === "2024" ? false : undefined);
    assert.equal(v.skill_perception, "none");
    assert.equal(v.save_str, "none");
    for (const key of ["hp", "hpMax", "ac", "entries", "dead"]) assert.ok(!Object.hasOwn(v, key));
  }
  const custom = form({ hp: "9999", con: "1", cr: "", mainWeapon: "shortbow" });
  custom.delete("diesAtZero");
  const { values } = monsterCard(dnd, "2024", custom, "");
  assert.equal(values.hpAdjustment, 9994);
  assert.equal(values.diesAtZero, false);
  assert.equal(values.mainWeapon, "shortbow");
});

test("本地拒绝无能力、无主持卡种、异常数值、隐藏控制符及非模板选项", () => {
  assert.equal(monsterKind({ ...dnd, capabilities: [] }, "2014"), undefined);
  assert.equal(monsterKind({ ...dnd, state: "failed" }, "2014"), undefined);
  const sheets = dnd.sheets!;
  assert.equal(
    monsterKind(
      {
        ...dnd,
        sheets: { ...sheets, kinds: [sheets.kinds[0], { ...sheets.kinds[1], hostSeat: false }] },
      },
      "2024",
    ),
    undefined,
  );
  for (const [key, value] of [
    ["name", " "],
    ["name", "<b>"],
    ["cr", "\u202e"],
    ["hp", "0"],
    ["hp", "1e2"],
    ["ac", "100"],
    ["speed", ""],
    ["dex", "31"],
    ["wis", "1.5"],
    ["mainWeapon", "unknown"],
    ["initiativeAdjustment", "-101"],
    ["actions", "x".repeat(1201)],
  ]) {
    assert.throws(() => monsterCard(dnd, "2014", form({ [key]: value }), ""));
  }
});

const table = {
  id: "room",
  module: "dnd5e",
  ruleSet: "2024",
  status: "active",
  access: { host: true },
  npcs: [],
};
const sheet = {
  id: "bird",
  name: "灰鸮",
  module: "dnd5e",
  kind: "adventurer2024",
  access: { owner: true },
};
const seated = { ...table, npcs: [{ sheetId: sheet.id }] };
function session(t: TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  setToken("one");
  const gen = sessionGeneration();
  const attempt = prepareMonster(table.id, "2024", monsterCard(dnd, "2024", form(), "XMM"));
  return () => seatMonster(attempt, () => isCurrentSession(gen));
}

test("建卡丢响应时复用原操作；入桌丢响应时查桌确认，不重复创建或入桌", async (t) => {
  const run = session(t);
  const responses = [table, null, table, sheet, null, seated];
  const mock = t.mock.method(globalThis, "fetch", async () => {
    const data = responses.shift();
    if (!data) throw new Error("lost response");
    return Response.json({ data });
  });
  await assert.rejects(run(), { status: 0 });
  await assert.rejects(run(), { status: 0 });
  assert.deepEqual(await run(), { id: sheet.id, name: sheet.name });
  const calls = mock.mock.calls.map((c) => c.arguments);
  assert.deepEqual(
    calls.map(([url]) => url),
    [
      "/api/v1/tables/room",
      "/api/v1/sheets",
      "/api/v1/tables/room",
      "/api/v1/sheets",
      "/api/v1/tables/room/sheets",
      "/api/v1/tables/room",
    ],
  );
  assert.equal(calls[1][1]?.body, calls[3][1]?.body);
  assert.ok(JSON.parse(String(calls[1][1]?.body)).operationId);
  assert.deepEqual(JSON.parse(String(calls[4][1]?.body)), { sheetId: "bird" });
});

test("主持权限、桌状态或版本改变时不建卡；建卡后切换会话不入桌", async (t) => {
  const run = session(t);
  const responses = [
    { ...table, access: { host: false } },
    { ...table, status: "ended" },
    { ...table, ruleSet: "2014" },
    table,
    sheet,
  ];
  const mock = t.mock.method(globalThis, "fetch", async () => {
    const data = responses.shift();
    if (data === sheet) setToken("two");
    return Response.json({ data });
  });
  for (let i = 0; i < 3; i++) await assert.rejects(run(), /主持权限/);
  assert.equal(await run(), undefined);
  assert.equal(await run(), undefined);
  assert.equal(mock.mock.callCount(), 5);
});
