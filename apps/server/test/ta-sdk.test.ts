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
  assert.ok([...legacy.values()].every((owner) => owner === "ta"));
  const ta = moduleStorage(db, "ta", legacy);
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
    assert.throws(() => moduleStorage(db, module, legacy).collection(name), /cannot use/, name);
  assert.throws(() => moduleStorage(db, "coc7", legacy).bucket("images"), /cannot use the bucket/);
  assert.throws(() => moduleStorage(db, "ta", new Map()).collection("missions"), /cannot use/);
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
  assert.deepEqual([...named].sort(), [...taCollections].sort());
  assert.deepEqual([...(triangleModule.legacy?.collections ?? [])].sort(), [...named].sort());
  assert.equal(triangleModule.sdk, sdkVersion);
});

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
  const { app, db } = await buildApp({ mongoUri, dbName, logger: false });
  t.after(async () => {
    try {
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const flow = await missionFlow(app, db, "");
  assert.equal(flow.health.headers["x-agency-ta-ready"], "true");
  assert.deepEqual([...taken].sort(), [...allowed].sort());
  assert.deepEqual([...asked].sort(), [...taCollections].sort());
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
  };
}
