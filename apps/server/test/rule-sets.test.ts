import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { defineModule, sdkVersion, type GenericTable } from "../src/sdk/index.js";
import { sheetTemplateOf, type SheetKind } from "../src/sdk/sheets.js";

const hero: SheetKind = {
  id: "hero",
  label: "英雄",
  seat: "required",
  hostSeat: true,
  ruleSet: "2024",
  groups: [{ id: "bio", label: "简介", fields: [{ id: "ruleSet", label: "备注", type: "text" }] }],
};
const classic = { ...hero, id: "classic", ruleSet: "2014" };
const npc = { ...classic, id: "guide", seat: "none" as const };
const journal: SheetKind = { id: "journal", label: "日志", groups: hero.groups, seat: "none" };

test("rule sets: one required player kind per edition, with matching host-only kinds", () => {
  const template = (...kinds: unknown[]) => sheetTemplateOf({ format: 1, kinds }, true).kinds;
  const kinds = template(npc, hero, classic, journal);
  assert.deepEqual(
    kinds.map((k) => k.ruleSet),
    ["2014", "2024", "2014", undefined],
  );
  assert.ok(!Object.hasOwn(kinds[3], "ruleSet"));
  assert.equal(template({ ...hero, ruleSet: "X_7-beta" })[0].ruleSet, "X_7-beta");
  for (const ruleSet of [null, 2024, "", "-bad", "a/b", "x".repeat(33), "版", " 2014"]) {
    assert.throws(() => template({ ...hero, ruleSet }), /ruleSet/);
  }
  for (const invalid of [
    { ...classic, ruleSet: "2024" },
    { ...classic, ruleSet: undefined },
    { ...classic, seat: "optional" },
    { ...journal, ruleSet: "2014" },
    { ...npc, ruleSet: undefined },
    npc,
  ])
    assert.throws(() => template(hero, invalid), /ruleSet/);
  const plain = { ...journal, seat: "optional" };
  assert.ok(!Object.hasOwn(template(plain)[0], "ruleSet"));
  assert.throws(() => template(plain, { ...plain, id: "second" }), /seats more than one kind/);
});

const moduleId = "editions";
async function setup(t: test.TestContext) {
  const joins: GenericTable[] = [];
  const rules = (id: string, kinds: SheetKind[]) =>
    defineModule({
      id,
      name: id,
      sdk: sdkVersion,
      version: "1.0.0",
      routePrefixes: ["/" + id],
      capabilities: [],
      tables: {
        openHosting: false,
        peerHosting: true,
        generic: {
          async join(_instance, table) {
            joins.push(table);
          },
        },
      },
      dice: { freeRolls: false },
      sheets: { format: 1, kinds },
      async register() {
        return {};
      },
    });
  const dbName = "triangle_rules_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({
    dbName,
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    modules: [],
    installed: [
      rules(moduleId, [hero, classic, npc, journal]),
      rules("plain", [{ ...journal, seat: "optional" }]),
    ],
    logger: false,
  });
  t.after(async () => {
    try {
      assert.equal(db.databaseName, dbName);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const client =
    (token?: string) =>
    async (path: string, body?: object, status = 200, code?: string) => {
      const r = await app.inject({
        url: "/api/v1" + path,
        headers: token ? { authorization: `Bearer ${token}` } : {},
        ...(body ? { method: "POST" as const, payload: body } : { method: "GET" as const }),
      });
      assert.equal(r.statusCode, status, r.body.slice(0, 300));
      if (code) assert.equal(r.json().error.code, code, r.body);
      return r.json().data ?? r.json().error;
    };
  const account = async (displayName: string) => {
    const credentials = {
      displayName,
      email: randomUUID() + "@rules.test",
      password: "rules-test-password",
    };
    const { token } = await client()("/auth/register", credentials, 201);
    return client(token);
  };
  return { host: await account("主持人"), account, joins, db };
}

test("table creation requires a declared edition and includes it in operation replay", async (t) => {
  const { host } = await setup(t);
  const request = { module: moduleId, title: "旅程", operationId: randomUUID() };
  const list = await host("/modules");
  const module = list.modules.find((m: { id: string }) => m.id === moduleId);
  assert.deepEqual(
    module.sheets.kinds.map((k: SheetKind) => k.ruleSet),
    ["2024", "2014", "2014", undefined],
  );
  for (const ruleSet of [undefined, "1999", " 2014", 2014, null, ""]) {
    await host("/tables", { ...request, ruleSet }, 400, "TABLE_RULE_SET");
  }
  const body = { ...request, ruleSet: "2014" };
  const table = await host("/tables", body, 201);
  assert.equal(table.ruleSet, "2014");
  assert.equal((await host("/tables", body)).id, table.id);
  await host("/tables", { ...body, ruleSet: "2024" }, 409, "TABLE_OPERATION_CONFLICT");
  assert.equal((await host("/tables/" + table.id)).ruleSet, "2014");
  assert.deepEqual(
    (await host("/tables")).map((t: GenericTable) => t.ruleSet),
    ["2014"],
  );
  const plain = { module: "plain", title: "旧模块" };
  await host("/tables", { ...plain, ruleSet: "2014" }, 400, "TABLE_RULE_SET");
  assert.ok(!Object.hasOwn(await host("/tables", plain, 201), "ruleSet"));
});

test("player and NPC seats use the owner's actual kind, never the client's edition or sheet values", async (t) => {
  const { host, account, joins } = await setup(t);
  const player = await account("玩家");
  const build = async (who: typeof host, kind: string) => {
    const body = { module: moduleId, kind, name: kind, values: { ruleSet: "2014" } };
    return (await who("/sheets", body, 201)).id;
  };
  const modern = await build(player, "hero");
  const old = await build(player, "classic");
  const guide = await build(host, "guide");
  const heroNpc = await build(host, "hero");
  const table = async (ruleSet: string) =>
    "/tables/" + (await host("/tables", { module: moduleId, title: "旅行", ruleSet }, 201)).id;
  const path = await table("2014");
  const join = path + "/join";
  const seat = path + "/sheets";
  await player(join, {}, 400, "TABLE_SHEET_REQUIRED");
  await player(join, { sheetId: await build(host, "classic") }, 400, "TABLE_SHEET_INVALID");
  await player(join, { sheetId: await build(player, "guide") }, 400, "TABLE_SHEET_INVALID");
  await player(join, { sheetId: modern, ruleSet: "2014" }, 400, "VALIDATION_ERROR");
  const error = await player(join, { sheetId: modern }, 400, "TABLE_RULE_MISMATCH");
  assert.match(error.message, /2014/);
  assert.match(error.message, /2024/);
  await host(seat, { sheetId: old }, 400, "TABLE_NPC_INVALID");
  await host(seat, { sheetId: heroNpc, ruleSet: "2014" }, 400, "VALIDATION_ERROR");
  await host(seat, { sheetId: heroNpc }, 400, "TABLE_RULE_MISMATCH");
  assert.equal((await host(path)).version, 0);
  assert.equal(joins.length, 0);
  assert.equal((await player(join, { sheetId: old })).players[0].sheetId, old);
  assert.equal((await host(seat, { sheetId: guide })).npcs[0].sheetId, guide);
  const next = await table("2024");
  await player(next + "/join", { sheetId: old }, 400, "TABLE_RULE_MISMATCH");
  await host(next + "/sheets", { sheetId: guide }, 400, "TABLE_RULE_MISMATCH");
  await player(next + "/join", { sheetId: modern });
  await host(next + "/sheets", { sheetId: heroNpc });
  assert.deepEqual(
    joins.map((j) => j.ruleSet),
    ["2014", "2024"],
  );
  await host(path + "/end", {});
  assert.deepEqual(
    (await host(seat)).map((s: { id: string }) => s.id),
    [old, guide],
  );
});

test("upgrade: unmarked tables, removed kinds and reassigned kinds never default to an edition", async (t) => {
  const { host, account, db } = await setup(t);
  const player = await account("老玩家");
  const body = { module: moduleId, title: "旧桌", ruleSet: "2024" };
  const table = await host("/tables", body, 201);
  const before = await host("/tables", body, 201);
  const request = { module: moduleId, name: "旧卡", kind: "hero", operationId: randomUUID() };
  const card = await player("/sheets", request, 201);
  assert.equal((await player("/sheets", request)).id, card.id);
  const role = await host("/sheets", request, 201);
  const seated = await host("/tables", body, 201);
  await host(`/tables/${seated.id}/sheets`, { sheetId: role.id });
  const removed = await player("/sheets", { ...request, operationId: randomUUID() }, 201);
  // Construct the pre-upgrade fixtures. All reads and admissions below go through HTTP.
  const sheets = db.collection<{ _id: string; ruleSet?: string; kind: string }>(
    moduleId + "Sheets",
  );
  await sheets.updateOne({ _id: removed.id }, { $set: { kind: "removed" } });
  await db
    .collection<{ _id: string; ruleSet?: string }>("genericTables")
    .updateOne({ _id: before.id }, { $unset: { ruleSet: "" } });
  await player(`/tables/${before.id}/join`, { sheetId: card.id }, 400, "TABLE_RULE_MISMATCH");
  await host(`/tables/${before.id}/sheets`, { sheetId: role.id }, 400, "TABLE_RULE_MISMATCH");
  await sheets.updateOne({ _id: card.id }, { $unset: { ruleSet: "" } });
  await sheets.updateOne({ _id: role.id }, { $set: { ruleSet: "2014" } });
  assert.deepEqual(await host(`/tables/${seated.id}/sheets`), []);
  await host(`/tables/${seated.id}/end`, {});
  assert.deepEqual(await host(`/tables/${seated.id}/sheets`), []);
  await player(`/tables/${table.id}/join`, { sheetId: removed.id }, 400, "TABLE_SHEET_INVALID");
  await player(`/tables/${table.id}/join`, { sheetId: card.id }, 400, "TABLE_SHEET_INVALID");
  await host(`/tables/${table.id}/sheets`, { sheetId: role.id }, 400, "TABLE_NPC_INVALID");
  await player("/sheets/" + card.id, undefined, 404, "SHEET_NOT_FOUND");
  await host("/sheets/" + role.id, undefined, 404, "SHEET_NOT_FOUND");
  await player("/sheets", request, 409, "SHEET_OPERATION_CONFLICT");
});
