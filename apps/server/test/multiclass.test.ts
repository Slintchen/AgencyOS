import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildApp } from "../src/app.js";
import {
  defineModule,
  sdkVersion,
  type ModuleSheets,
  type GenericTable,
} from "../src/sdk/index.js";

const moduleId = "classes";
const extra = { multiclass: [{ classId: "mage", level: 1 }] };
const mismatch = "TABLE_RULE_MISMATCH";
async function setup(t: test.TestContext) {
  let sheets: ModuleSheets;
  const hooks = { beforeJoin: async (_table: GenericTable) => {} };
  const rules = (id: string) =>
    defineModule({
      id,
      name: id,
      version: "1.0.0",
      sdk: sdkVersion,
      routePrefixes: ["/" + id],
      capabilities: id === moduleId ? [`${id}.multiclass-v1`] : [],
      tables: {
        openHosting: false,
        peerHosting: true,
        generic: {
          async join(_instance, table) {
            await hooks.beforeJoin(table);
          },
        },
      },
      dice: { freeRolls: false },
      sheets: {
        format: 1,
        kinds: [
          {
            id: "hero",
            label: "英雄",
            seat: "required",
            hostSeat: true,
            groups: [
              {
                id: "career",
                label: "职业",
                fields: [
                  { id: "classId", type: "text", label: "主职", default: "guard" },
                  { id: "level", type: "integer", label: "总等级", default: 3, min: 1, max: 20 },
                  {
                    id: "multiclass",
                    type: "list",
                    label: "兼职",
                    edit: "both",
                    item: [
                      { id: "classId", type: "text", label: "副职" },
                      {
                        id: "level",
                        type: "integer",
                        label: "副职等级",
                        min: 1,
                        max: 19,
                        default: 1,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      async register(ctx) {
        if (id === moduleId) sheets = ctx.sheets;
        return {};
      },
    });
  const dbName = "triangle_multiclass_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({
    dbName,
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    modules: [],
    installed: [rules(moduleId), rules("plain")],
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
        ...(body
          ? {
              method: path.startsWith("/sheets/") ? ("PATCH" as const) : ("POST" as const),
              payload: body,
            }
          : { method: "GET" as const }),
      });
      assert.equal(r.statusCode, status, r.body.slice(0, 300));
      if (code) assert.equal(r.json().error.code, code, r.body);
      return r.json().data;
    };
  const account = async (displayName: string) =>
    client(
      (
        await client()(
          "/auth/register",
          {
            displayName,
            email: randomUUID() + "@classes.test",
            password: "classes-test-password",
          },
          201,
        )
      ).token,
    );
  const host = await account("主持人");
  const player = await account("玩家");
  const table = async (allowMulticlass?: boolean) =>
    "/tables/" +
    (await host("/tables", { module: moduleId, title: "旅途", allowMulticlass }, 201)).id;
  const card = async (who: typeof host, values = {}, module = moduleId) =>
    (await who("/sheets", { module, kind: "hero", name: "英雄", values }, 201)).id as string;
  return { host, player, card, table, db, hooks, update: (id: string) => sheets.update(id, extra) };
}

test("multiclass: only opt-in modules can set it; off replays old requests, on conflicts", async (t) => {
  const { host, player, card, db } = await setup(t);
  const plain = { module: "plain", title: "非兼职模块" };
  for (const allowMulticlass of [true, false])
    await host("/tables", { ...plain, allowMulticlass }, 400, "TABLE_RULE_SET");
  const ordinary = await host("/tables", plain, 201);
  assert.ok(!Object.hasOwn(ordinary, "allowMulticlass"));
  const sameName = await card(player, extra, "plain");
  await player(`/tables/${ordinary.id}/join`, { sheetId: sameName });
  await player(`/sheets/${sameName}`, { values: extra });
  const body = { module: moduleId, title: "旅途", operationId: randomUUID() };
  for (const allowMulticlass of [null, "true", 1])
    await host("/tables", { ...body, allowMulticlass }, 400, "TABLE_RULE_SET");
  const off = await host("/tables", body, 201);
  assert.equal(off.allowMulticlass, false);
  await db
    .collection<{ _id: string; allowMulticlass?: boolean }>("genericTables")
    .updateOne({ _id: off.id }, { $unset: { allowMulticlass: "" } });
  assert.equal((await host("/tables", { ...body, allowMulticlass: false })).id, off.id);
  await host("/tables", { ...body, allowMulticlass: true }, 409, "TABLE_OPERATION_CONFLICT");
  assert.equal((await host(`/tables/${off.id}`)).allowMulticlass, false);
  assert.equal((await host("/tables?module=" + moduleId))[0].allowMulticlass, false);
  await player(`/tables/${off.id}/join`, { sheetId: await card(player, extra) }, 400, mismatch);
  const sheetId = await card(player);
  await player(`/tables/${off.id}/join`, { sheetId });
  await player(`/sheets/${sheetId}`, { values: extra }, 400, mismatch);
});

test("multiclass: player and NPC admissions use stored values; one closed policy blocks all edit paths until end", async (t) => {
  const { host, player, card, table, hooks, update } = await setup(t);
  const off = await table(false);
  const on = await table(true);
  const hero = await card(player, extra);
  const npc = await card(host, extra);
  const seen: boolean[] = [];
  hooks.beforeJoin = async (table) => {
    seen.push(table.allowMulticlass === true);
  };
  await player(off + "/join", { sheetId: hero }, 400, mismatch);
  await host(off + "/sheets", { sheetId: npc }, 400, mismatch);
  assert.equal((await host(off)).version, 0);
  assert.equal((await player(on + "/join", { sheetId: hero })).allowMulticlass, true);
  await host(on + "/sheets", { sheetId: npc });
  for (const [who, id] of [
    [player, hero],
    [host, npc],
  ] as const)
    await who("/sheets/" + id, { values: { multiclass: [] } });
  await player(off + "/join", { sheetId: hero });
  await host(off + "/sheets", { sheetId: npc });
  assert.deepEqual(seen, [true, false]);
  await player("/sheets/" + hero, { values: extra }, 400, mismatch);
  await host(off + "/start", {});
  await host("/sheets/" + hero, { values: extra }, 400, mismatch);
  await host("/sheets/" + npc, { values: extra }, 400, mismatch);
  await assert.rejects(update(hero), { code: mismatch });
  assert.deepEqual((await player("/sheets/" + hero)).values.multiclass, []);
  await host(off + "/end", {});
  await player("/sheets/" + hero, { values: extra });
  await update(npc);
});

test("multiclass: validate complete class and level combinations on creation and partial edits", async (t) => {
  const { host, card } = await setup(t);
  for (const values of [
    { ...extra, classId: "mage" },
    { multiclass: [...extra.multiclass, ...extra.multiclass] },
    { ...extra, level: 1 },
  ])
    await host(
      "/sheets",
      { module: moduleId, kind: "hero", name: "新角色", values },
      400,
      mismatch,
    );
  const id = await card(host, extra);
  await host("/sheets/" + id, { values: { classId: "mage" } }, 400, mismatch);
  await host("/sheets/" + id, { values: { level: 1 } }, 400, mismatch);
  await host("/sheets/" + id, { values: { level: 2 } });
});

test("multiclass: changing the sheet inside the join window forces revalidation", async (t) => {
  const { host, player, card, table, hooks, update } = await setup(t);
  const path = await table();
  const sheetId = await card(player);
  hooks.beforeJoin = async () => {
    await update(sheetId);
  };
  await player(path + "/join", { sheetId }, 400, mismatch);
  assert.deepEqual((await host(path)).players, []);
  await player("/sheets/" + sheetId, { values: extra });
});
