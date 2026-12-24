import assert from "node:assert/strict";
import test from "node:test";
import { createTable, joinTable, prepareTableCreation } from "../src/platform/api";
import {
  joinCandidates,
  multiclassSeats,
  seatLabel,
  supportsMulticlass,
  tableRuleSets,
  tableSeats,
} from "../src/platform/rule-sets";
import { npcSeatCandidates } from "../src/platform/sheets/helpers";
import type { Sheet, SheetKind, SheetTemplate } from "../src/platform/types";

const kind = (
  id: string,
  seat: SheetKind["seat"],
  ruleSet?: string,
  hostSeat = false,
): SheetKind => ({
  id,
  seat,
  ruleSet,
  hostSeat,
  label: { zh: id },
  hint: null,
  limit: 10,
  groups: [],
  actions: [],
});
const template: SheetTemplate = {
  format: 1,
  language: "zh",
  kinds: [
    kind("heroA", "required", "2024", true),
    kind("npcB", "none", "2014", true),
    kind("heroB", "required", "2014", true),
    kind("notes", "none"),
  ],
};
const table = { module: "example", title: "营地" };
const sheet = (id: string, kind: string): Sheet => ({
  id,
  module: table.module,
  name: id,
  kind,
  owner: { id: "me", displayName: "我" },
  version: 1,
  createdAt: "",
  updatedAt: "",
  access: { owner: true, host: false, secrets: false },
  values: { ruleSet: "2014" },
  editable: [],
  tables: [],
});

test("开桌仅提供玩家卡种声明的版本；入座按本人卡种而非卡面文本，错版、NPC 专属和快照都不能选", () => {
  assert.deepEqual(tableRuleSets(template), ["2024", "2014"]);
  const seats = tableSeats(template, "2014", true);
  assert.equal(seats.error, "");
  assert.equal(seats.player?.id, "heroB");
  const sheets = [
    sheet("first", "heroA"),
    sheet("npc", "npcB"),
    sheet("classic", "heroB"),
    { ...sheet("other", "heroB"), owner: { id: "other", displayName: "另一位" } },
    { ...sheet("wrong-module", "heroB"), module: "other" },
    { ...sheet("copy", "heroB"), snapshot: { tableId: "t", takenAt: "" } },
  ];
  assert.deepEqual(
    joinCandidates(sheets, table, seats.player!, "me").map((s) => s.id),
    ["classic"],
  );
  const current = tableSeats(template, "2024", true);
  assert.deepEqual(
    joinCandidates(sheets, table, current.player!, "me").map((s) => s.id),
    ["first"],
  );
  assert.deepEqual(joinCandidates(sheets.slice(0, 3), table, seats.player!, "other"), []);
});

test("主持仅可放同版 NPC 或兼任 NPC 的卡种，已在桌上的卡不能重复入座", () => {
  const seats = tableSeats(template, "2014", true);
  const sheets = [sheet("wrong", "heroA"), sheet("npc", "npcB"), sheet("classic", "heroB")];
  const scoped = { ...template, kinds: seats.kinds };
  const occupied = { ...table, npcs: [{ sheetId: "classic", owner: sheets[2].owner }] };
  assert.deepEqual(
    npcSeatCandidates(sheets, scoped, {}).map((s) => s.id),
    ["npc", "classic"],
  );
  assert.deepEqual(
    npcSeatCandidates(sheets, scoped, occupied).map((s) => s.id),
    ["npc"],
  );
  assert.deepEqual(joinCandidates(sheets, occupied, seats.player!, "me"), []);
});

test("不按第一张卡猜测旧桌规则；不支持校验、停用的版本或仅大小写不同均不可入座", () => {
  for (const result of [
    tableSeats(template, undefined, true),
    tableSeats(template, "2014", false),
    tableSeats(template, "unknown", true),
    tableSeats(null, "2024", true),
    tableSeats({ ...template, kinds: [kind("pc", "required", "V2")] }, "v2", true),
  ]) {
    assert.ok(result.error);
    assert.equal(result.player, undefined);
    assert.deepEqual(result.kinds, []);
  }
});

test("无规则声明的旧模块照常可选带卡、放 NPC 或无卡开桌", () => {
  const legacy = {
    ...template,
    kinds: [kind("pc", "optional"), kind("npc", "none", undefined, true)],
  };
  assert.deepEqual(tableRuleSets(legacy), []);
  const seats = tableSeats(legacy, undefined, false);
  assert.equal(seats.error, "");
  assert.equal(seats.player?.seat, "optional");
  assert.deepEqual(seats.kinds, legacy.kinds);
  assert.deepEqual(tableSeats(null, undefined, false), { error: "", kinds: [], player: undefined });
});

test("仅当平台及当前模块声明兼职能力时，才启用开桌选项和兼职字段判定", () => {
  const module = { id: "example", capabilities: ["example.multiclass-v1"] };
  const supported = (name: string) => name === "tables.multiclass-v1";
  assert.equal(supportsMulticlass(module, supported), true);
  assert.equal(
    supportsMulticlass(module, () => false),
    false,
  );
  assert.equal(supportsMulticlass({ ...module, id: "other" }, supported), false);
  assert.equal(supportsMulticlass(undefined, supported), false);
  const ordinary = { ...sheet("普通卡", "heroB"), values: { multiclass: [1] } };
  assert.deepEqual(multiclassSeats([ordinary], {}, false), { candidates: [ordinary], blocked: [] });
  assert.equal(seatLabel(ordinary, false), "普通卡");
});

test("旧桌和未勾选的桌只拦截同版候选中的兼职卡，玩家和 NPC 使用相同规则", () => {
  const dual = { ...sheet("兼职者", "heroB"), values: { multiclass: [{ level: 2 }], level: 5 } };
  const plain = { ...sheet("单职业", "heroB"), values: { multiclass: [] } };
  const legacy = sheet("旧角色", "heroB");
  const npc = { ...dual, id: "npc", kind: "npcB" };
  const sheets = [dual, { ...dual, id: "错版", kind: "heroA" }, plain, legacy, npc];
  const seats = tableSeats(template, "2014", true);
  const playerSheets = joinCandidates(sheets, table, seats.player!, "me");
  const npcSheets = npcSeatCandidates(sheets, { ...template, kinds: seats.kinds }, {});
  for (const policy of [{}, { allowMulticlass: false }]) {
    assert.deepEqual(multiclassSeats(playerSheets, policy, true), {
      candidates: [plain, legacy],
      blocked: [dual],
    });
    assert.deepEqual(multiclassSeats(npcSheets, policy, true), {
      candidates: [plain, legacy],
      blocked: [dual, npc],
    });
  }
  const enabled = { allowMulticlass: true };
  assert.deepEqual(multiclassSeats(playerSheets, enabled, true), {
    candidates: [dual, plain, legacy],
    blocked: [],
  });
  assert.deepEqual(multiclassSeats(npcSheets, enabled, true), {
    candidates: [dual, plain, legacy, npc],
    blocked: [],
  });
  assert.equal(seatLabel(dual, true), "兼职者 · 兼职 · 总等级 5");
  assert.equal(seatLabel(plain, true), "单职业");
});

test("规则版本、兼职和剧本发布号独立传输；换规则会换操作号，重试复用，加入仅发卡号", async (t) => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => null },
  });
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, "sessionStorage", storage);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  const calls: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push([url, init.method, JSON.parse(String(init.body))]);
    return Response.json({ data: { id: "t" } });
  });
  const input = {
    ...table,
    scenarioReleaseId: "18309ac1-7f89-44ef-a382-f913f39e2114",
    ruleSet: "2014",
  };
  const { operation, request } = prepareTableCreation(input, null);
  assert.equal(prepareTableCreation(input, operation).operation.id, operation.id);
  assert.notEqual(
    prepareTableCreation({ ...input, ruleSet: "2024" }, operation).operation.id,
    operation.id,
  );
  const off = prepareTableCreation({ ...input, allowMulticlass: false }, null);
  const enabled = { ...input, allowMulticlass: true };
  const on = prepareTableCreation(enabled, off.operation);
  assert.notEqual(on.operation.id, off.operation.id);
  assert.equal(prepareTableCreation(enabled, on.operation).operation.id, on.operation.id);
  await createTable(request);
  await createTable(off.request);
  await createTable(on.request);
  await createTable(table);
  await joinTable("t", { sheetId: "hero" });
  assert.deepEqual(calls, [
    ["/api/v1/tables", "POST", { ...input, operationId: operation.id }],
    ["/api/v1/tables", "POST", { ...input, operationId: off.operation.id, allowMulticlass: false }],
    ["/api/v1/tables", "POST", { ...enabled, operationId: on.operation.id }],
    ["/api/v1/tables", "POST", table],
    ["/api/v1/tables/t/join", "POST", { sheetId: "hero" }],
  ]);
});
