import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { MongoClient } from "mongodb";
import { buildApp } from "../src/app.js";
import { bundledModules } from "../src/modules.js";
import { legacyCollections, moduleStorage } from "../src/platform/storage.js";
import {
  createModuleRegistry,
  defineModule,
  hashPassword,
  sdkVersion,
  type AnyModule,
  type ModuleContext,
  type ModuleStorage,
} from "../src/sdk/index.js";
import { triangleModule } from "../src/ta/module.js";
import { qualityIds } from "../src/ta/domain.js";

const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const taCollections = [
  "characters",
  "missions",
  "rooms",
  "messages",
  "media",
  "auditLogs",
  "ruleDocuments",
  "images.files",
  "images.chunks",
];

// MongoDB's GridFSBucket keeps its name among its options only.
const bucketName = (bucket: unknown) =>
  (bucket as { s: { options: { bucketName: string } } }).s.options.bucketName;

test("ctx.storage：三角机构保留清单声明的旧集合名，其他模块一律不能用", async (t) => {
  const client = new MongoClient(mongoUri);
  t.after(() => client.close());
  const db = client.db("triangle_ta_storage_" + randomUUID().replaceAll("-", ""));
  const legacy = legacyCollections(bundledModules);
  assert.deepEqual([...legacy.keys()].sort(), [...taCollections].sort());
  assert.ok([...legacy.values()].every((owner) => owner === triangleModule));
  const ta = moduleStorage(db, triangleModule, legacy);
  for (const name of taCollections.filter((n) => !n.includes(".")))
    assert.equal(ta.collection(name).collectionName, name);
  assert.equal(bucketName(ta.bucket("images")), "images");
  // TA may also have new collections under the rule every module follows.
  assert.equal(ta.collection("taNotes").collectionName, "taNotes");
  assert.equal(bucketName(ta.bucket("taImages")), "taImages");
  assert.equal(ta.databaseName, db.databaseName);
  // Never the platform's, and not a bucket's own collections through `collection`.
  for (const name of ["users", "tables", "diceRolls", "images", "taImages.files"])
    assert.throws(() => ta.collection(name), /cannot use the collection/, name);
  // Some legacy names would pass for another module's: they stay TA's, even on a server that
  // does not run TA (the list comes from the bundled modules).
  for (const [module, name] of [
    ["rule", "ruleDocuments"],
    ["audit", "auditLogs"],
    ["coc7", "characters"],
    ["sample", "missions"],
  ])
    assert.throws(
      () => moduleStorage(db, { id: module }, legacy).collection(name),
      /cannot use/,
      name,
    );
  assert.throws(
    () => moduleStorage(db, { id: "coc7" }, legacy).bucket("images"),
    /cannot use the bucket/,
  );
  // The names belong to the bundled manifest itself, not to its id: another manifest called
  // `ta` (a replacement on a server that does not run the bundled one) gets none of them, even
  // a copy of the bundled one.
  for (const other of [{ id: "ta" }, { ...triangleModule }]) {
    const storage = moduleStorage(db, other, legacy);
    assert.throws(() => storage.collection("missions"), /cannot use the collection/);
    assert.throws(() => storage.bucket("images"), /cannot use the bucket/);
    assert.equal(storage.collection("taNotes").collectionName, "taNotes");
  }
  assert.throws(() => moduleStorage(db, triangleModule).collection("missions"), /cannot use/);
  // A legacy declaration may not take a platform name, nor one another module keeps.
  const declaring = (id: string, collections: string[]) =>
    ({ id, legacy: { collections } }) as unknown as AnyModule;
  assert.throws(() => legacyCollections([declaring("ta", ["users"])]), /platform's collection/);
  assert.throws(
    () => legacyCollections([declaring("ta", ["missions"]), declaring("old", ["missions"])]),
    /both declare missions/,
  );
  assert.throws(() => legacyCollections([declaring("ta", ["a.b"])]), /invalid legacy collection/);
});

test("三角机构清单的旧集合名正好是它代码里用到的那些", async () => {
  const folder = fileURLToPath(new URL("../src/ta/", import.meta.url));
  const named = new Set<string>();
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;
    const text = await readFile(join(entry.parentPath, entry.name), "utf8");
    for (const m of text.matchAll(/[.]collection(?:<[^>]*>)?[(]\s*"([A-Za-z0-9_]+)"/g))
      named.add(m[1]);
    for (const m of text.matchAll(/[.]bucket[(]\s*"([A-Za-z0-9_]+)"/g))
      for (const part of ["files", "chunks"]) named.add(`${m[1]}.${part}`);
  }
  assert.ok(named.delete("taBranches"));
  assert.deepEqual([...named].sort(), [...taCollections].sort());
  assert.deepEqual([...(triangleModule.legacy?.collections ?? [])].sort(), [...named].sort());
  assert.doesNotThrow(() => createModuleRegistry([triangleModule], { bundled: [triangleModule] }));
});

test("同 ID 的替代模块拿不到三角机构的旧集合", async (t) => {
  // A server that runs its own module called `ta` instead of the bundled one. It may not
  // declare legacy names (the registry refuses), and storage gives it none of the bundled
  // module's either.
  const tried: Record<string, string> = {};
  const attempt = (name: string, use: () => unknown) => {
    try {
      use();
      tried[name] = "allowed";
    } catch (error) {
      tried[name] = String(error);
    }
  };
  const replacement = defineModule({
    id: "ta",
    name: "替代模块",
    version: "0.1.0",
    sdk: sdkVersion,
    routePrefixes: ["/ta"],
    capabilities: [],
    tables: { openHosting: false },
    dice: { freeRolls: false },
    async register(ctx) {
      for (const name of ["missions", "characters", "auditLogs"])
        attempt(name, () => ctx.storage.collection(name));
      attempt("images", () => ctx.storage.bucket("images"));
      attempt("taCards", () => ctx.storage.collection("taCards"));
      return {};
    },
  });
  const dbName = "triangle_ta_replacement_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({
    mongoUri,
    dbName,
    logger: false,
    taOpenHeadquarters: true,
    modules: [replacement],
  });
  t.after(async () => {
    try {
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  assert.equal((await app.inject({ url: "/api/v1/health" })).headers["x-agency-ta-ready"], "true");
  for (const name of ["missions", "characters", "auditLogs"])
    assert.match(tried[name], /cannot use the collection/, name);
  assert.match(tried.images, /cannot use the bucket/);
  assert.equal(tried.taCards, "allowed");
});

test(
  "启动补卡分批核对：卡主 ID 合计超过一次响应上限时三角机构仍能就绪",
  { timeout: 120000 },
  async (t) => {
    // 90,000 cards whose owner ids add up to more than 16 MB, MongoDB's limit for one response
    // (a single `distinct` over them fails), and 1,001 players, three of whom have no card: the
    // first, one at a batch boundary, and the last.
    const dbName = "triangle_ta_recovery_" + randomUUID().replaceAll("-", "");
    const client = new MongoClient(mongoUri);
    await client.connect();
    const seeded = client.db(dbName);
    t.after(async () => {
      try {
        await seeded.dropDatabase();
      } finally {
        await client.close();
      }
    });
    const pad = "x".repeat(200);
    for (let start = 0; start < 90_000; start += 10_000)
      await seeded.collection("characters").insertMany(
        Array.from({ length: 10_000 }, (_, i) => ({ ownerId: `${pad}${start + i}` })),
        { ordered: false },
      );
    const players = Array.from({ length: 1001 }, (_, i) => ({
      _id: randomUUID(),
      email: `player-${i}@ta-sdk.invalid`,
      displayName: `特工${i}`,
      role: "player",
      passwordHash: "scrypt:00:00",
      createdAt: new Date(),
    }));
    await seeded.collection("users").insertMany(players as any[]);
    const missing = [players[0], players[500], players[1000]].map((p) => p._id);
    await seeded
      .collection("characters")
      .insertMany(players.filter((p) => !missing.includes(p._id)).map((p) => ({ ownerId: p._id })));
    const { app, db } = await buildApp({
      mongoUri,
      dbName,
      logger: false,
      taOpenHeadquarters: true,
    });
    t.after(() => app.close());
    assert.equal(
      (await app.inject({ url: "/api/v1/health" })).headers["x-agency-ta-ready"],
      "true",
    );
    const cards = db.collection("characters");
    assert.equal(await cards.countDocuments({ ownerId: { $in: missing } }), 3);
    assert.equal(await cards.countDocuments(), 90_000 + 1001);
  },
);

/** A player account, its token and id. */
type Session = { token: string; user: { id: string; displayName: string } };

test("三角机构只用清单声明的上下文：集合只经 ctx.storage，完整任务流程可用", async (t) => {
  // TA gets a context that throws for anything outside what it declares (TaContext in
  // ta/api.ts), and its storage records the names asked for. A module reaching past its
  // context fails to start, and its routes answer 503.
  const allowed = new Set([
    "app",
    "storage",
    "options",
    "dice",
    "tables",
    "grants",
    "accounts",
    "realtime",
    "mail",
    "announcements",
  ]);
  const asked = new Set<string>();
  const taken = new Set<string>();
  const register = triangleModule.register;
  triangleModule.register = (ctx: ModuleContext) => {
    const storage: ModuleStorage = {
      collection(name) {
        asked.add(name);
        return ctx.storage.collection(name);
      },
      bucket(name) {
        asked.add(`${name}.files`).add(`${name}.chunks`);
        return ctx.storage.bucket(name);
      },
      get databaseName() {
        return ctx.storage.databaseName;
      },
    };
    const limited = new Proxy(ctx, {
      get(target, property) {
        if (typeof property === "string") taken.add(property);
        if (property === "storage") return storage;
        if (typeof property === "string" && !allowed.has(property))
          throw new Error(`Triangle Agency took ctx.${property}`);
        return Reflect.get(target, property);
      },
    });
    return register.call(triangleModule, limited);
  };
  t.after(() => {
    triangleModule.register = register;
  });
  const dbName = "triangle_ta_sdk_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({ mongoUri, dbName, logger: false, taOpenHeadquarters: true });
  t.after(async () => {
    try {
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const flow = await missionFlow(app, db, "/ta");
  assert.equal(flow.health.headers["x-agency-ta-ready"], "true");
  assert.deepEqual([...taken].sort(), [...allowed].sort());
  assert.deepEqual([...asked].sort(), [...taCollections, "taBranches"].sort());
});

// The deprecation the old paths announce (docs/api-changelog.md, 1.8.0).
const deprecation = "@1795910400"; // 2026-11-29T00:00:00Z
const sunset = "Tue, 01 Jun 2027 00:00:00 GMT";
const successor = (url: string) =>
  `</api/v1/ta${url.slice("/api/v1".length)}>; rel="successor-version"`;

test("旧路径与 /api/v1/ta 新路径行为相同，旧路径带 Deprecation、Sunset 与迁移 Link", async (t) => {
  const dbName = "triangle_ta_paths_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({ mongoUri, dbName, logger: false, taOpenHeadquarters: true });
  t.after(async () => {
    try {
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const flow = await missionFlow(app, db, "/ta");
  const { a, b, gm } = flow.tokens;
  const call = (method: string, url: string, token?: string, payload?: unknown) =>
    app.inject({
      method: method as "GET",
      url,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  // The same request at both paths: the same status and body; the old one is marked.
  const both = async (method: string, path: string, token?: string, payload?: unknown) => {
    const fresh = await call(method, "/api/v1/ta" + path, token, payload);
    const old = await call(method, "/api/v1" + path, token, payload);
    assert.equal(old.statusCode, fresh.statusCode, `${method} ${path}: ${old.body}`);
    for (const header of ["deprecation", "sunset", "link"])
      assert.equal(fresh.headers[header], undefined, `${header} on /ta${path}`);
    assert.equal(old.headers.deprecation, deprecation, path);
    assert.equal(old.headers.sunset, sunset, path);
    assert.equal(old.headers.link, successor("/api/v1" + path), path);
    for (const header of ["content-type", "cache-control", "vary"])
      assert.equal(old.headers[header], fresh.headers[header], `${header} ${path}`);
    return { fresh, old };
  };
  const same = async (path: string, token: string, ignore: string[] = []) => {
    const { fresh, old } = await both("GET", path, token);
    const body = (res: typeof fresh) => {
      const data = res.json().data;
      for (const key of ignore) delete data[key];
      return data;
    };
    assert.deepEqual(body(old), body(fresh), path);
    return body(fresh);
  };
  const mission = flow.mission;
  await same("/catalog", a);
  await same("/characters/me", a);
  await same("/gm/characters", gm);
  await same("/missions", b);
  await same(`/missions/${mission}`, gm);
  await same(`/missions/${mission}/reports`, gm);
  await same(`/rooms/${mission}`, a);
  await same(`/rooms/${mission}/messages`, b);
  await same("/dashboard", gm, ["generatedAt"]);
  await same("/documents", a);
  await same("/archives?limit=5", a);
  const exported = await both("GET", `/rooms/${mission}/export?format=json`, gm);
  assert.deepEqual(exported.old.json(), exported.fresh.json());
  // Failures answer alike: not found, forbidden, invalid input, and no sign-in (401 comes
  // before the route runs, and still carries the deprecation).
  const missing = await both("GET", `/missions/${randomUUID()}`, a);
  assert.equal(missing.old.json().error.code, "MISSION_NOT_FOUND");
  assert.equal((await both("GET", "/gm/characters", a)).old.statusCode, 403);
  assert.equal((await both("POST", "/missions", gm, { code: "" })).old.statusCode, 400);
  assert.equal((await both("GET", "/missions")).old.statusCode, 401);
  // Writes through the old path land where the new path reads them, and the other way round.
  const card = (await call("GET", "/api/v1/ta/characters/me", b)).json().data;
  const patched = await call("PATCH", "/api/v1/characters/me", b, {
    version: card.version,
    notes: "经旧路径写入",
  });
  assert.equal(patched.statusCode, 200, patched.body);
  assert.equal(patched.headers.deprecation, deprecation);
  const reread = (await call("GET", "/api/v1/ta/characters/me", b)).json().data;
  assert.equal(reread.notes, "经旧路径写入");
  const created = await call("POST", "/api/v1/missions", gm, {
    code: "SDK-OLD",
    name: "旧路径发布的任务",
    type: "cleanup",
    scheduledAt: new Date().toISOString(),
    summary: "旧路径",
    capacity: 1,
  });
  assert.equal(created.statusCode, 201, created.body);
  assert.equal(created.headers.link, successor("/api/v1/missions"));
  const id = created.json().data.id;
  assert.equal((await call("POST", `/api/v1/ta/missions/${id}/join`, a)).statusCode, 200);
  assert.deepEqual((await call("GET", `/api/v1/missions/${id}`, a)).json().data.participantIds, [
    flow.users.a,
  ]);
  // The query string is kept in the Link, and the old media path keeps its old URLs.
  const query = await call("GET", "/api/v1/archives?q=%E4%BB%BB%E5%8A%A1&limit=1", a);
  assert.equal(query.headers.link, successor("/api/v1/archives?q=%E4%BB%BB%E5%8A%A1&limit=1"));
  const boundary = "ta-sdk-old-media";
  const upload = await app.inject({
    method: "POST",
    url: "/api/v1/media?purpose=portrait",
    headers: {
      authorization: `Bearer ${a}`,
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.png"\r\nContent-Type: image/png\r\n\r\n`,
      ),
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8B8AAAAASUVORK5CYII=",
        "base64",
      ),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  });
  assert.equal(upload.statusCode, 201, upload.body);
  assert.equal(upload.headers.deprecation, deprecation);
  const portrait = upload.json().data;
  assert.equal(portrait.url, `/api/v1/media/${portrait.id}`);
  assert.equal((await both("GET", `/media/${portrait.id}`, a)).old.statusCode, 200);
  // Every operation the contract keeps at an old path is served there and at its new path.
  const contract = (await call("GET", "/api/v1/openapi.json")).json();
  const oldOperations: string[] = [];
  for (const [path, operations] of Object.entries(contract.paths) as [string, any][])
    for (const [method, op] of Object.entries(operations) as [string, any][]) {
      if (!op.deprecated) continue;
      for (const served of [path, "/ta" + path]) {
        const url = "/api/v1" + served.replace(/[{]([^}]+)[}]/g, ":$1");
        assert.ok(app.hasRoute({ method: method.toUpperCase() as "GET", url }), `${method} ${url}`);
      }
      oldOperations.push(`${method} ${path}`);
      assert.equal(op["x-successor"], "/ta" + path);
      assert.equal(op["x-sunset"], "2027-06-01");
      assert.ok(contract.paths["/ta" + path]?.[method], `/ta${path}`);
    }
  assert.equal(oldOperations.length, 40);
  const protocol = (await call("GET", "/api/v1/protocol")).json().data;
  assert.equal(protocol.contractVersion, "1.59.0");
  assert.ok(protocol.capabilities.includes("ta.prefixed-routes"));
});

test("跨源页面能读到旧路径的 Deprecation、Sunset 与 Link", async (t) => {
  const origin = "https://agency.example";
  const dbName = "triangle_ta_cors_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({
    mongoUri,
    dbName,
    logger: false,
    taOpenHeadquarters: true,
    webOrigin: origin,
  });
  t.after(async () => {
    try {
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const registered = await app.inject({
    method: "POST",
    url: "/api/v1/auth/register",
    payload: { email: "cors@ta-sdk.invalid", displayName: "跨源", password: "ta-sdk-password" },
  });
  const token = registered.json().data.token;
  const exposed = (res: { headers: Record<string, unknown> }) =>
    String(res.headers["access-control-expose-headers"] ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean)
      .sort();
  // A success, a 404 from the route and a 401 before it: the browser may read all three.
  for (const [url, auth, status] of [
    ["/api/v1/missions", true, 200],
    [`/api/v1/missions/${randomUUID()}`, true, 404],
    ["/api/v1/missions", false, 401],
  ] as const) {
    const res = await app.inject({
      url,
      headers: { origin, ...(auth ? { authorization: `Bearer ${token}` } : {}) },
    });
    assert.equal(res.statusCode, status, url);
    assert.equal(res.headers["access-control-allow-origin"], origin, url);
    // The CORS list is global, but only channel responses carry the scope itself.
    assert.deepEqual(exposed(res), ["Deprecation", "Link", "Sunset", "X-Channel-Scope"], url);
    assert.equal(res.headers["x-channel-scope"], undefined, url);
    assert.equal(res.headers.deprecation, deprecation, url);
    assert.equal(res.headers.sunset, sunset, url);
    assert.equal(res.headers.link, successor(url), url);
  }
  // An origin that is not allowed is still told nothing.
  const other = await app.inject({
    url: "/api/v1/missions",
    headers: { origin: "https://elsewhere.example", authorization: `Bearer ${token}` },
  });
  assert.equal(other.headers["access-control-allow-origin"], undefined);
});

test("旧路径与新路径都等三角机构就绪，并计入同一个限流桶", async (t) => {
  const dbName = "triangle_ta_gate_" + randomUUID().replaceAll("-", "");
  const register = triangleModule.register;
  let fail = false;
  triangleModule.register = async (ctx: ModuleContext) => {
    if (fail) throw new Error("TA does not start in this test");
    return register.call(triangleModule, ctx);
  };
  t.after(() => {
    triangleModule.register = register;
  });
  const signUp = async (app: Awaited<ReturnType<typeof buildApp>>["app"]) =>
    (
      await app.inject({
        method: "POST",
        url: "/api/v1/auth/register",
        payload: { email: "gate@ta-sdk.invalid", displayName: "限流", password: "ta-sdk-password" },
      })
    ).json().data.token as string;
  // TA running: signed-in requests to both paths count in one TA bucket, apart from CoC7's
  // and the platform's. (The catalog is public, and public requests count per address.)
  {
    const { app } = await buildApp({ mongoUri, dbName, logger: false, taOpenHeadquarters: true });
    try {
      const token = await signUp(app);
      const remaining = async (url: string) => {
        const res = await app.inject({ url, headers: { authorization: `Bearer ${token}` } });
        assert.equal(res.statusCode, 200, `${url}: ${res.body}`);
        return Number(res.headers["x-ratelimit-remaining"]);
      };
      const first = await remaining("/api/v1/ta/characters/me");
      assert.equal(await remaining("/api/v1/characters/me"), first - 1);
      assert.equal(await remaining("/api/v1/missions"), first - 2);
      assert.equal(await remaining("/api/v1/ta/missions"), first - 3);
      assert.equal(await remaining("/api/v1/coc7/characters"), first);
      assert.equal(await remaining("/api/v1/auth/me"), first);
    } finally {
      await app.close();
    }
  }
  // TA failing to start: both paths answer 503 naming it; the old one still says it moved.
  fail = true;
  const { app, db } = await buildApp({ mongoUri, dbName, logger: false, taOpenHeadquarters: true });
  t.after(async () => {
    try {
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { email: "gate@ta-sdk.invalid", password: "ta-sdk-password" },
  });
  const token = login.json().data.token;
  for (const url of ["/api/v1/ta/missions", "/api/v1/missions", "/api/v1/media/" + randomUUID()]) {
    const res = await app.inject({ url, headers: { authorization: `Bearer ${token}` } });
    assert.equal(res.statusCode, 503, url);
    assert.match(res.json().error.message, /三角机构暂不可用/);
    assert.equal(res.headers.deprecation, url.startsWith("/api/v1/ta/") ? undefined : deprecation);
  }
  const coc7 = await app.inject({
    url: "/api/v1/coc7/catalog",
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(coc7.statusCode, 200);
});

test("别名只给契约列为弃用的旧路径；模块不能自己注册旧路径", async (t) => {
  const register = triangleModule.register;
  let extra: (ctx: ModuleContext) => void = () => {};
  triangleModule.register = async (ctx: ModuleContext) => {
    const ta = await register.call(triangleModule, ctx);
    extra(ctx);
    return ta;
  };
  t.after(() => {
    triangleModule.register = register;
  });
  const start = async () => {
    const dbName = "triangle_ta_alias_" + randomUUID().replaceAll("-", "");
    const built = await buildApp({ mongoUri, dbName, logger: false, taOpenHeadquarters: true });
    t.after(async () => {
      try {
        await built.db.dropDatabase();
      } finally {
        await built.app.close();
      }
    });
    return built.app;
  };
  // A route under /ta whose old path the contract does not keep gets no alias.
  extra = (ctx) => ctx.app.get("/api/v1/ta/missions/:id/probe", async () => ({ data: true }));
  let app = await start();
  assert.ok(app.hasRoute({ method: "GET", url: "/api/v1/ta/missions/:id/probe" }));
  assert.ok(!app.hasRoute({ method: "GET", url: "/api/v1/missions/:id/probe" }));
  // A module may not serve an old path itself: TA would not start.
  extra = (ctx) => ctx.app.get("/api/v1/missions/:id/probe", async () => ({ data: true }));
  app = await start();
  const health = await app.inject({ url: "/api/v1/health" });
  assert.equal(health.headers["x-agency-ta-ready"], "false");
});

test("清单的旧路径声明：弃用期不少于 180 天，日期须有效，旧前缀也不许别的模块占用", () => {
  const routes = triangleModule.legacy!.routes!;
  const withRoutes = (change: Partial<typeof routes>): AnyModule => ({
    ...triangleModule,
    legacy: { ...triangleModule.legacy, routes: { ...routes, ...change } },
  });
  const registry = (modules: AnyModule[]) => createModuleRegistry(modules, { bundled: modules });
  assert.equal(registry([triangleModule]).oldRoute("/api/v1/missions/:id")?.module.id, "ta");
  assert.equal(registry([triangleModule]).oldRoute("/api/v1/ta/missions/:id"), undefined);
  assert.equal(registry([triangleModule]).forRoute("/api/v1/missions/:id")?.id, "ta");
  assert.throws(() => registry([withRoutes({ sunset: "2027-05-27" })]), /179 days/);
  assert.doesNotThrow(() => registry([withRoutes({ sunset: "2027-05-28" })]));
  assert.throws(() => registry([withRoutes({ sunset: "2027-02-30" })]), /Invalid day/);
  assert.throws(() => registry([withRoutes({ prefixes: [] })]), /no old route prefix/);
  assert.throws(() => registry([withRoutes({ prefixes: ["/ta/missions"] })]), /overlaps ta/);
  assert.throws(() => registry([withRoutes({ prefixes: ["/dice"] })]), /overlaps \/dice/);
});

/**
 * One mission from start to settlement, through `base` + each TA path under /api/v1: two
 * agents, cards, recruiting, the room (text, an image, a roll and a QA change to it, the chaos
 * pool, history, export), reports, review and settlement, then the dashboard, documents,
 * archives, card list and offline snapshot. Returns what later checks compare.
 */
async function missionFlow(
  app: Awaited<ReturnType<typeof buildApp>>["app"],
  db: Awaited<ReturnType<typeof buildApp>>["db"],
  base: string,
) {
  const request = (method: string, url: string, token?: string, payload?: unknown) =>
    app.inject({
      method: method as "GET",
      url: url.startsWith("/api/") ? url : "/api/v1" + base + url,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const data = (res: Awaited<ReturnType<typeof request>>, status = 200) => {
    assert.equal(res.statusCode, status, res.body);
    return res.json().data;
  };
  const password = "ta-sdk-test-password";
  const signUp = async (email: string, name: string): Promise<Session> =>
    data(
      await request("POST", "/api/v1/auth/register", undefined, {
        email,
        displayName: name,
        password,
      }),
      201,
    );
  const a = await signUp("agent-a@ta-sdk.invalid", "特工甲");
  const b = await signUp("agent-b@ta-sdk.invalid", "特工乙");
  await db.collection("users").insertOne({
    _id: randomUUID() as any,
    email: "gm@ta-sdk.invalid",
    displayName: "总经理",
    role: "gm",
    passwordHash: await hashPassword(password),
    createdAt: new Date(),
  });
  const gm: Session = data(
    await request("POST", "/api/v1/auth/login", undefined, {
      email: "gm@ta-sdk.invalid",
      password,
      role: "gm",
    }),
  );
  const catalog = data(await request("GET", "/catalog"));
  assert.equal(catalog.anomalies.length, 9);
  const qualities = Object.fromEntries(
    qualityIds.map((id) => {
      const value = ["empathy", "presence", "attentiveness"].includes(id) ? 3 : 0;
      return [id, { current: value, max: value }];
    }),
  );
  for (const agent of [a, b]) {
    const card = data(await request("GET", "/characters/me", agent.token));
    data(
      await request("PATCH", "/characters/me", agent.token, {
        version: card.version,
        anomaly: "whisper",
        reality: "caretaker",
        competency: "pr",
        qualities,
      }),
    );
  }
  const mission = data(
    await request("POST", "/missions", gm.token, {
      code: "SDK-001",
      name: "迁移验收任务",
      type: "retrieval",
      scheduledAt: new Date().toISOString(),
      summary: "三角机构走模块 SDK 后的完整任务流程",
      capacity: 2,
      gmNotes: "总经理备注",
    }),
    201,
  );
  assert.equal(data(await request("GET", `/missions/${mission.id}`, a.token)).gmNotes, undefined);
  for (const agent of [a, b])
    data(await request("POST", `/missions/${mission.id}/join`, agent.token));
  data(await request("POST", `/missions/${mission.id}/start`, gm.token));
  const room = `/rooms/${mission.id}`;
  assert.equal(data(await request("GET", room, a.token)).qaRemaining.empathy, 3);
  data(await request("POST", `${room}/messages`, a.token, { kind: "text", text: "收到。" }), 201);
  const boundary = "ta-sdk-boundary";
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8B8AAAAASUVORK5CYII=",
    "base64",
  );
  const image = data(
    await app.inject({
      method: "POST",
      url: `/api/v1${base}/media?purpose=chat&roomId=${mission.id}`,
      headers: {
        authorization: `Bearer ${a.token}`,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.png"\r\nContent-Type: image/png\r\n\r\n`,
        ),
        png,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    }),
    201,
  );
  assert.equal(image.url, `/api/v1${base}/media/${image.id}`);
  const fetched = await request("GET", `/media/${image.id}`, b.token);
  assert.equal(fetched.statusCode, 200);
  assert.deepEqual(fetched.rawPayload, png);
  data(
    await request("POST", `${room}/messages`, a.token, {
      kind: "image",
      mediaId: image.id,
      text: "现场照片",
    }),
    201,
  );
  const roll = data(
    await request("POST", `${room}/rolls`, a.token, {
      purpose: "ask_the_agency",
      quality: "empathy",
      label: "请求机构协助",
    }),
    201,
  );
  assert.equal(roll.roll.dice.length, 6);
  const dieIndex = roll.roll.dice.findIndex((face: number) => face !== 3);
  if (dieIndex >= 0) {
    const adjusted = data(
      await request("POST", `${room}/rolls/${roll.id}/adjust`, a.token, { dieIndex }),
    );
    assert.equal(adjusted.roll.adjustedDice[dieIndex], 3);
    assert.equal(data(await request("GET", room, a.token)).qaRemaining.empathy, 2);
  }
  data(await request("PATCH", `${room}/chaos`, gm.token, { value: 7, reason: "现场扰动" }));
  const history = data(await request("GET", `${room}/messages`, b.token)).items;
  assert.ok(history.some((m: { kind: string }) => m.kind === "roll"));
  assert.ok(history.some((m: { kind: string }) => m.kind === "image"));
  const exported = await request("GET", `${room}/export?format=json`, gm.token);
  assert.equal(exported.statusCode, 200);
  assert.equal(exported.json().messages.length, history.length);
  data(await request("POST", `/missions/${mission.id}/complete`, gm.token));
  for (const agent of [a, b])
    data(
      await request("PUT", `/missions/${mission.id}/reports/me`, agent.token, {
        outcome: "captured",
        alias: "迁移异常",
        behavior: "记录行为",
        focus: "焦点",
        domain: "域界",
        reportedChaos: 7,
        looseEnds: 0,
        objectives: [],
        narrative: "任务记录",
      }),
    );
  for (const agent of [a, b])
    data(
      await request("PATCH", `/missions/${mission.id}/reports/${agent.user.id}/review`, gm.token, {
        status: "approved",
      }),
    );
  const settled = data(
    await request("POST", `/missions/${mission.id}/finalize`, gm.token, {
      outcome: "captured",
      reportQuality: "complete",
      finalGrade: "A",
      additionalAwards: [],
    }),
  );
  assert.equal(settled.status, "completed");
  const card = data(await request("GET", "/characters/me", a.token));
  assert.equal(card.commendations, 6);
  const dashboard = data(await request("GET", "/dashboard", gm.token));
  assert.equal(dashboard.stats.employeeCount, 2);
  assert.ok(data(await request("GET", "/documents", a.token)).unlockedCodes.includes("A1"));
  assert.ok(Array.isArray(data(await request("GET", "/archives", a.token)).items));
  assert.equal(data(await request("GET", "/gm/characters", gm.token)).length, 2);
  const snapshot = data(await request("GET", "/api/v1/offline/snapshot?module=ta", a.token));
  assert.deepEqual(
    snapshot.resources.map((r: { path: string }) => r.path),
    ["/catalog", "/characters/me", "/missions"],
  );
  return {
    mission: mission.id as string,
    health: await request("GET", "/api/v1/health"),
    request,
    tokens: { a: a.token, b: b.token, gm: gm.token },
    users: { a: a.user.id, b: b.user.id },
  };
}
