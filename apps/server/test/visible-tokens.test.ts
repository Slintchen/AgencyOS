import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { buildApp } from "../src/app.js";
import { moduleVisibleTokens, tacticalMaps } from "../src/platform/table-tactical.js";
import { blankGame, type Token } from "../src/platform/tactical-model.js";
import { defineModule, sdkVersion, type ModuleContext } from "../src/sdk/index.js";

const mongoUri = process.env.TEST_MONGODB_URI;

function fixture() {
  const game = blankGame({});
  game.scenes = ["hall", "cellar"].map((id) => ({
    id,
    name: id,
    width: 8,
    height: 1,
    ground: Array(8).fill(1),
    rugs: Array(8).fill(0),
    objects: Array(8).fill(0),
    props: Array(8).fill(0),
    blocked: Array(8).fill(0),
  }));
  game.tokens = ["hero", "near", "manual", "secret", "far", "other", "withdrawn"].map(
    (id, x): Token => ({
      id,
      name: id,
      x,
      y: 0,
      scene: id === "other" ? "cellar" : "hall",
      facing: 2,
      remaining: 3,
      faction: "party",
      portrait: 0,
      locked: false,
      hidden: id === "secret",
      manual: id === "manual",
    }),
  );
  return game;
}

test("手动棋子提供视野但不能作为卡片目标；移交主持、退桌及跨模块均重验席位", async () => {
  const game = fixture();
  game.version = 7;
  Object.assign(game.settings, { enabled: true, fog: true, share: "individual", vision: 2 });
  const manual = game.tokens.find((t) => t.manual)!;
  manual.controller = "player";
  const table = {
    id: "table",
    module: "sight",
    status: "active",
    hostIds: ["gm"],
    participantIds: ["player"],
    playedIds: ["player"],
  };
  type Args = Parameters<typeof moduleVisibleTokens>;
  const db = {
    collection: () => ({
      findOne: async () => ({ version: game.version, data: gzipSync(JSON.stringify(game)) }),
    }),
  } as unknown as Args[0];
  const deps = {
    tables: { seats: async () => ({ module: "sight", table }) },
    instance: () => undefined,
  } as unknown as Args[1];
  const rules = defineModule({
    id: "sight",
    name: "视野",
    version: "1.0.0",
    sdk: sdkVersion,
    routePrefixes: ["/sight"],
    capabilities: [],
    tables: {
      openHosting: false,
      features: { tacticalMap: true },
      tacticalCards: async () =>
        ["hero", "near", "far", "secret", "other"].map((id) => ({ id, name: id })),
    },
    dice: { freeRolls: false },
    realtime: { spectators: false },
    async register() {},
  });
  const visible = (user: string) => moduleVisibleTokens(db, deps, rules, "table", user);
  assert.deepEqual(await visible("gm"), {
    version: 7,
    ids: ["hero", "near", "secret", "far", "other"],
  });
  assert.deepEqual(await visible("player"), { version: 7, ids: ["hero", "near", "far"] });
  game.scenes[0].opaque = [0, 0, 0, 1, 0, 0, 0, 0];
  assert.deepEqual(await visible("player"), { version: 7, ids: ["hero", "near"] });
  manual.hidden = true;
  assert.deepEqual(await visible("player"), { version: 7, ids: [] });
  table.hostIds = ["new-host"];
  table.participantIds = [];
  assert.equal(await visible("gm"), null);
  assert.equal(await visible("player"), null);
  assert.equal(await visible(""), null);
  table.module = "foreign";
  assert.equal(await visible("new-host"), null);
});

test(
  "SDK 可见卡与当前用户沙盘投影一致，不跨桌、不泄露被遮挡或已撤下的卡",
  { skip: !mongoUri },
  async (t) => {
    const contexts = new Map<string, ModuleContext>();
    const hero = { id: "hero", name: "勇者", owner: "", vision: 2, equipment: ["火把"] };
    const rules = (id: string) =>
      defineModule({
        id,
        name: id,
        version: "1.0.0",
        sdk: sdkVersion,
        routePrefixes: [`/${id}`],
        capabilities: [],
        tables: {
          openHosting: false,
          peerHosting: true,
          generic: {},
          features: { tacticalMap: true },
          tacticalCards: async () => [
            hero,
            ...["near", "far", "secret", "other"].map((id) => ({ id, name: id })),
          ],
        },
        dice: { freeRolls: false },
        realtime: { spectators: false },
        async register(ctx) {
          contexts.set(id, ctx);
        },
      });
    const dbName = "triangle_visibility_" + randomUUID().replaceAll("-", "");
    const { app, db } = await buildApp({
      mongoUri,
      dbName,
      logger: false,
      installed: [rules("sight"), rules("foreign")],
    });
    t.after(async () => {
      try {
        assert.equal(db.databaseName, dbName);
        await db.dropDatabase();
      } finally {
        await app.close();
      }
    });
    const request = async <T>(path: string, token?: string, body?: object): Promise<T> => {
      const response = await app.inject({
        method: body ? "POST" : "GET",
        url: "/api/v1" + path,
        headers: token ? { authorization: `Bearer ${token}` } : {},
        payload: body,
      });
      assert.ok([200, 201].includes(response.statusCode), response.body);
      return response.json().data;
    };
    const account = async (displayName: string) => {
      const auth = { email: randomUUID() + "@sight.test", password: "visibility-test" };
      await request("/auth/register", undefined, { ...auth, displayName });
      return request<{ token: string; user: { id: string } }>("/auth/login", undefined, auth);
    };
    const host = await account("主持");
    const player = await account("玩家");
    hero.owner = player.user.id;
    const { id } = await request<{ id: string }>("/tables", host.token, {
      module: "sight",
      title: "测试视野",
    });
    const path = `/tables/${id}`;
    await request(path + "/join", player.token, {});
    const sdk = contexts.get("sight")?.tactical;
    assert.ok(sdk?.visibleTokens);
    const visible = sdk.visibleTokens;
    assert.equal(await visible(id, hero.owner), null);
    const game = fixture();
    const save = async () => {
      game.version++;
      await tacticalMaps(db).updateOne(
        { _id: id },
        {
          $set: { module: "sight", version: game.version, data: gzipSync(JSON.stringify(game)) },
        },
        { upsert: true },
      );
    };
    await save();
    assert.equal(await visible(id, hero.owner), null);
    Object.assign(game.settings, { enabled: true, fog: true, share: "individual" });
    await save();
    const check = async (viewer: typeof host, expected: string[]) => {
      const view = await request<{ version: number; scenes: { pawns: { id: string }[] }[] }>(
        path + "/tactical",
        viewer.token,
      );
      const projected = view.scenes
        .flatMap((s) => s.pawns.map((p) => p.id))
        .filter((v) => v !== "manual");
      assert.deepEqual(projected, expected);
      assert.deepEqual(await visible(id, viewer.user.id), { version: view.version, ids: expected });
    };
    await check(player, []);
    await request(path + "/start", host.token, {});
    assert.equal(await visible(id, "outsider"), null);
    assert.equal(await visible("unknown", hero.owner), null);
    const foreign = contexts.get("foreign")?.tactical?.visibleTokens;
    assert.ok(foreign);
    assert.equal(await foreign(id, hero.owner), null);
    const board = await sdk.board(id);
    assert.equal(board?.version, game.version);
    assert.deepEqual(
      board?.tokens.map((token) => token.id),
      ["hero", "near", "secret", "far", "other"],
    );
    assert.equal(board?.tokens.find((token) => token.id === "secret")?.hidden, true);
    await check(host, ["hero", "near", "secret", "far", "other"]);
    await check(player, ["hero", "near"]);
    game.designs.push({
      id: hero.id,
      fromInventory: true,
      approved: true,
      on: true,
      lamp: { name: "火把", angle: 360, range: 6 },
    });
    await save();
    await check(player, ["hero", "near", "far"]);
    game.scenes[0].opaque = [0, 0, 1, 0, 0, 0, 0, 0];
    await save();
    await check(player, ["hero", "near"]);
    delete game.scenes[0].opaque;
    await save();
    hero.equipment.length = 0;
    await check(player, ["hero", "near"]);
    game.settings.fog = false;
    await save();
    await check(player, ["hero", "near", "far"]);
    hero.owner = "";
    await check(player, []);
  },
);
