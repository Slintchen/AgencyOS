import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { MongoClient } from "mongodb";
import { buildApp } from "../src/app.js";
import { coc7Module } from "../src/coc7/module.js";
import { statKeys } from "../src/coc7/rules.js";
import { packageModule } from "../src/platform/module-packages.js";
import { moduleStorage, ownsCollection, platformCollections } from "../src/platform/storage.js";
import {
  createModuleRegistry,
  hashPassword,
  sdkVersion,
  type AnyModule,
  type ModuleContext,
} from "../src/sdk/index.js";

const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const coc7Collections = [
  "coc7Characters",
  "coc7Scenarios",
  "coc7ScenarioLaunches",
  "coc7Messages",
  "coc7Whispers",
  "coc7WhisperReads",
  "coc7Combats",
  "coc7Npcs",
  "coc7Music",
  "coc7MusicAccounts",
  "coc7GenerationBatches",
  "coc7ImportPreviews",
  "coc7Portraits",
  "coc7OpposedChecks",
  "coc7PushOperations",
  "coc7Intermissions",
  "coc7SanityOperations",
  "coc7MythosOperations",
];

test("ctx.storage：模块只能用自己 id 加大写名字的集合", async (t) => {
  const client = new MongoClient(mongoUri);
  t.after(() => client.close());
  const db = client.db("triangle_storage_" + randomUUID().replaceAll("-", ""));
  const coc7 = moduleStorage(db, { id: "coc7" });
  for (const name of coc7Collections) assert.equal(coc7.collection(name).collectionName, name);
  for (const name of [
    "users",
    "tables",
    "diceRolls",
    "characters",
    "coc7",
    "coc7characters",
    "coc7-xCards",
    "coc7xCards",
    "coc7Cards.files",
    "Coc7Characters",
  ])
    assert.throws(() => coc7.collection(name), /cannot use the collection/, name);
  // Another module's names are never coc7's, nor coc7's another's.
  assert.equal(
    moduleStorage(db, { id: "coc7x" }).collection("coc7xCards").collectionName,
    "coc7xCards",
  );
  assert.throws(() => moduleStorage(db, { id: "coc7x" }).collection("coc7Characters"));
  assert.throws(() => moduleStorage(db, { id: "ta" }).collection("coc7Characters"));
  // Platform names that would pass for a module's are refused by name.
  assert.throws(() => moduleStorage(db, { id: "dice" }).collection("diceRolls"));
  assert.throws(() => moduleStorage(db, { id: "host" }).collection("hostGrants"));
  for (const name of ["tableMusicStates", "tableMusicEpochs"])
    assert.throws(() => moduleStorage(db, { id: "table" }).collection(name));
  assert.equal(
    moduleStorage(db, { id: "dice" }).collection("diceTables").collectionName,
    "diceTables",
  );
});

test("ctx.storage：平台用到的每个集合都在平台名单里", async () => {
  // Every collection the platform (src/platform/ and the files directly in src/) names. A module
  // lives in its own folder and is not scanned: its collections are its own, and listing them
  // would lock it out. Triangle Agency's legacy names are its manifest's (ta-sdk.test.ts).
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  const named = new Set<string>();
  for (const [folder, recursive] of [
    [src, false],
    [join(src, "platform"), true],
  ] as const)
    for (const entry of await readdir(folder, { recursive, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;
      for (const m of (await readFile(join(entry.parentPath, entry.name), "utf8")).matchAll(
        /[.]collection(?:<[^>]*>)?[(]\s*"([A-Za-z0-9_]+)"/g,
      ))
        named.add(m[1]);
    }
  assert.ok(named.has("users") && named.has("diceRolls") && named.has("agencyQuotes"));
  assert.ok(!named.has("coc7Characters") && !named.has("missions"));
  for (const name of named) assert.ok(platformCollections.has(name), name);
  for (const name of coc7Collections) assert.ok(ownsCollection("coc7", name), name);
});

test("SDK 版本：同一 minor 内向下兼容，模块需要的补丁版本更新时拒绝", () => {
  const [major, minor, patch] = sdkVersion.split(".").map(Number);
  const manifest = (sdk: string): AnyModule => ({
    id: "sample",
    name: "样例模块",
    version: "0.1.0",
    sdk,
    routePrefixes: ["/sample"],
    capabilities: [],
    tables: { openHosting: false },
    dice: { freeRolls: false },
    register: async () => ({}),
  });
  const accepts = (sdk: string) => {
    try {
      createModuleRegistry([manifest(sdk)]);
      return true;
    } catch (error) {
      assert.match(String(error), /needs SDK/);
      return false;
    }
  };
  assert.equal(accepts(sdkVersion), true);
  assert.equal(accepts(`${major}.${minor}.0`), true);
  assert.equal(accepts(`${major}.${minor}.${patch + 1}`), false);
  assert.equal(accepts(`${major}.${minor + 1}.0`), false);
  assert.equal(accepts(`${major + 1}.0.0`), false);
  if (major === 0 && minor > 0) assert.equal(accepts(`0.${minor - 1}.0`), false);
  // CoC7's declared minimum SDK is accepted by this server (higher versions remain rejected above).
  assert.equal(accepts(coc7Module.sdk), true);
  const music = (sdk: string, enabled: boolean) => ({
    ...manifest(sdk),
    tables: { openHosting: false, features: { music: enabled } },
  });
  for (const sdk of ["0.3.13", "0.3.14", "0.3.15", "0.3.16"]) {
    assert.doesNotThrow(() => createModuleRegistry([music(sdk, false)]));
    assert.throws(() => createModuleRegistry([music(sdk, true)]), /SDK 0\.3\.17/);
  }
  assert.doesNotThrow(() => createModuleRegistry([music("0.3.17", true)]));
  const packaged = (sdk: string, music: unknown) =>
    packageModule(
      JSON.stringify({
        format: 1,
        id: "example",
        name: "Example",
        version: "1.0.0",
        sdk,
        tables: { generic: {}, features: { music } },
        dice: { freeRolls: false },
      }),
    );
  assert.throws(() => packaged(sdkVersion, "true"), { code: "PACKAGE_MANIFEST" });
  assert.throws(() => createModuleRegistry([packaged("0.3.16", true)]), /SDK 0\.3\.17/);
  assert.doesNotThrow(() => createModuleRegistry([packaged(sdkVersion, true)]));
  for (const capability of [
    "tables.music-v1",
    "tables.music-library-v1",
    "tables.music-netease-v1",
  ])
    assert.throws(
      () => createModuleRegistry([{ ...manifest(sdkVersion), capabilities: [capability] }]),
      /declared twice/,
    );
  assert.throws(
    () => createModuleRegistry([{ ...manifest(sdkVersion), routePrefixes: ["/me/music"] }]),
    /overlaps/,
  );
});

test("CoC7 只用清单声明的上下文：不碰 ctx.db，全部集合都经 ctx.storage", async (t) => {
  // CoC7 gets a context that throws for anything but what it declares it takes (Coc7Context),
  // and its storage records the names asked for. If CoC7 reached for ctx.db, it would fail to
  // start and its routes would answer 503.
  const allowed = new Set([
    "app",
    "storage",
    "dice",
    "diceBridge",
    "tables",
    "studio",
    "legacyMusic",
    "grants",
    "realtime",
    "autoCombat",
    "tactical",
  ]);
  const asked = new Set<string>();
  const taken = new Set<string>();
  const register = coc7Module.register;
  coc7Module.register = (ctx: ModuleContext) => {
    const storage = {
      collection(name: string) {
        asked.add(name);
        return ctx.storage.collection(name);
      },
    };
    const limited = new Proxy(ctx, {
      get(target, property) {
        if (typeof property === "string") taken.add(property);
        if (property === "storage") return storage;
        if (typeof property === "string" && !allowed.has(property))
          throw new Error(`CoC7 took ctx.${property}`);
        return Reflect.get(target, property);
      },
    });
    return register.call(coc7Module, limited);
  };
  t.after(() => {
    coc7Module.register = register;
  });
  const dbName = "triangle_coc7_sdk_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({ mongoUri, dbName, logger: false });
  t.after(async () => {
    try {
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const req = (method: string, path: string, token?: string, payload?: unknown) =>
    app.inject({
      method: method as "GET",
      url: "/api/v1" + path,
      headers: token ? { authorization: "Bearer " + token } : {},
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const data = (r: Awaited<ReturnType<typeof req>>, status = 200) => {
    assert.equal(r.statusCode, status, r.body);
    return r.json().data;
  };
  assert.equal((await req("GET", "/health")).headers["x-agency-coc7-ready"], "true");
  assert.deepEqual([...taken].sort(), [...allowed].sort());
  assert.deepEqual([...asked].sort(), [...coc7Collections].sort());

  const password = "Coc7-sdk-password!";
  await db.collection("users").insertOne({
    _id: randomUUID() as any,
    email: "keeper@coc-sdk.test",
    displayName: "守密人",
    role: "gm",
    passwordHash: await hashPassword(password),
    createdAt: new Date(),
  });
  const keeper = data(
    await req("POST", "/auth/login", undefined, { email: "keeper@coc-sdk.test", password }),
  );
  const player = data(
    await req("POST", "/auth/register", undefined, {
      email: "player@coc-sdk.test",
      displayName: "调查员",
      password,
    }),
    201,
  );
  assert.ok(data(await req("GET", "/coc7/catalog", player.token)).statNames);
  const batch = data(await req("POST", "/coc7/generation-batches", player.token), 201);
  const card = data(
    await req("POST", "/coc7/characters", player.token, {
      batchId: batch.id,
      choice: 0,
      method: "random",
      profile: { name: "远行者", age: 27, occupationId: "occ-2" },
    }),
    201,
  );
  assert.deepEqual(Object.keys(card.stats).sort(), [...statKeys].sort());
  const scenario = data(
    await req("POST", "/coc7/scenarios", keeper.token, {
      title: "迷雾小镇",
      summary: "",
      keeperNotes: "真相",
      era: "1920s",
      scheduledAt: "",
      capacity: 2,
      pointBuy: false,
      pointCap: null,
      recommendation: "",
      password: "room-password",
    }),
    201,
  );
  assert.equal(scenario.private, true);
  data(
    await req("POST", `/coc7/scenarios/${scenario.id}/join`, player.token, {
      characterId: card.id,
      password: "room-password",
    }),
  );
  data(
    await req("POST", `/coc7/scenarios/${scenario.id}/reviews/${player.user.id}`, keeper.token, {
      decision: "approved",
      characterId: card.id,
      cardVersion: card.version,
      note: "",
    }),
  );
  assert.equal(
    data(await req("POST", `/coc7/scenarios/${scenario.id}/start`, keeper.token)).status,
    "active",
  );
  data(
    await req("POST", `/coc7/scenarios/${scenario.id}/messages`, player.token, { content: "出发" }),
    201,
  );
  const free = data(
    await req("POST", "/dice/rolls", player.token, {
      tableId: scenario.id,
      expression: "1d100",
      purpose: "侦查",
      visibility: "table",
    }),
    201,
  );
  const messages = data(await req("GET", `/coc7/scenarios/${scenario.id}/messages`, keeper.token));
  assert.deepEqual(
    messages.items.map((m: { kind: string }) => m.kind),
    ["system", "text", "roll"],
  );
  assert.equal(data(await req("GET", "/dice/rolls/" + free.id, keeper.token)).module, "coc7");
  assert.equal(
    data(await req("POST", `/coc7/scenarios/${scenario.id}/end`, keeper.token)).status,
    "completed",
  );
  // What CoC7 stored is in its own collections, and its scenario is a platform table.
  assert.equal(await db.collection("coc7Characters").countDocuments(), 1);
  assert.equal(await db.collection("coc7Messages").countDocuments({ scenarioId: scenario.id }), 4);
  assert.equal(
    (await db.collection("tables").findOne({ _id: scenario.id as any }))?.status,
    "ended",
  );
});
