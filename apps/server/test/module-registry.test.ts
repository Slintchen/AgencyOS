import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { MongoClient, type Db } from "mongodb";
import ts from "typescript";
import { z } from "zod";
import { buildApp } from "../src/app.js";
import { coc7Module } from "../src/coc7/module.js";
import { bundledModules } from "../src/modules.js";
import { buildContract, openapi } from "../src/openapi.js";
import { protocolInfo } from "../src/protocol.js";
import {
  arr,
  createModuleRegistry,
  defineModule,
  int,
  obj,
  ref,
  str,
  uuid,
  type AnyModule,
} from "../src/sdk/index.js";

const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";

type Failure =
  | "register"
  | "route"
  | "setter"
  | "server"
  | "loader"
  | "options"
  | "import"
  | "after"
  | "plugin"
  | "onReady"
  | "pluginOnReady";
type SampleOptions = {
  fail?: Failure;
  /** Without an offline snapshot when false. */
  offline?: boolean;
  /** What GET /sample/plugin answers (and declares). */
  pluginAnswer?: "text" | "number";
  /** Called whenever the platform moves a sample table to a new host. */
  onTransfer?: () => void;
};
type SampleTable = { id: string; title: string; playerIds: string[] };

// A module that exists only in this test: a manifest, a few routes (some in a plugin of its
// own), hooks, an offline snapshot, nothing in the platform core. Its tables are in memory.
// `fail` makes it stop in its register, on a route outside its prefixes, on an app-wide setting,
// in Fastify's plugin checks, in a nested plugin, or in an onReady hook.
const tableSchema = z.object({ title: z.string().trim().min(1).max(40) }).strict();
function sampleModule(options: SampleOptions = {}) {
  const offline = options.offline !== false;
  const number = options.pluginAnswer === "number";
  return defineModule<{ tables: Map<string, SampleTable> }>({
    id: "sample",
    name: "样例模块",
    version: "0.1.0",
    sdk: "0.3.0",
    routePrefixes: ["/sample"],
    capabilities: ["sample.v1"],
    tables: { openHosting: true },
    dice: { freeRolls: true },
    contract: async () => ({
      requestSchemas: { "POST /sample/tables": tableSchema },
      routes: [
        {
          path: "/sample/tables",
          method: "get",
          summary: "Sample: list all tables, signed in or not",
          public: true,
          response: arr(ref("SampleTable")),
        },
        {
          path: "/sample/tables",
          method: "post",
          summary: "Sample: start a table hosted and played by the caller",
          response: ref("SampleTable"),
          status: ["201"],
        },
        {
          path: "/sample/tables/{id}",
          method: "get",
          summary: "Sample: read a table",
          response: ref("SampleTable"),
        },
        {
          path: "/sample/plugin",
          method: "get",
          summary: "Sample: served by a nested plugin",
          response: number ? int : str,
        },
        {
          path: "/sample/broken",
          method: "get",
          summary: "Sample: answers outside its own contract",
          response: arr(ref("SampleTable")),
        },
        {
          path: "/sample/imported",
          method: "get",
          summary: "Sample: sees a decorator of a plugin registered as an import() promise",
          response: str,
        },
        {
          path: "/sample/options",
          method: "get",
          summary: "Sample: served by a plugin with function-form options",
          response: str,
        },
      ],
      schemas: {
        SampleTable: obj({ id: uuid, title: str, playerIds: arr(uuid) }, [
          "id",
          "title",
          "playerIds",
        ]),
      },
      ...(offline ? { offline: [{ path: "/sample/tables", value: arr(ref("SampleTable")) }] } : {}),
    }),
    async register(ctx) {
      const tables = new Map<string, SampleTable>();
      // A failing module leaves a broken hook behind; it must reach nothing once it has failed.
      if (options.fail)
        ctx.app.addHook("onSend", async () => {
          throw new Error("Fixture: hook left behind");
        });
      // Its own hooks see only its own requests.
      ctx.app.addHook("onRequest", async (_req, reply) => void reply.header("x-sample", "seen"));
      // Adapters first: a module that fails later must not stay visible through them.
      ctx.tables.registerModule({
        async load(id) {
          const table = tables.get(id);
          if (!table) return null;
          return {
            id,
            module: "sample",
            kind: "table",
            title: table.title,
            status: "active",
            hostIds: [table.playerIds[0]],
            participantIds: table.playerIds,
            createdBy: table.playerIds[0],
            createdAt: new Date(),
          };
        },
        async transferHost() {
          options.onTransfer?.();
          return "missing";
        },
      });
      ctx.dice.registerModule({
        async table(id, user) {
          const table = tables.get(id);
          if (!table) return null;
          return { member: table.playerIds.includes(user.id), host: false, active: true };
        },
      });
      ctx.app.get("/api/v1/sample/tables", async () => ({ data: [...tables.values()] }));
      ctx.app.get("/api/v1/sample/tables/:id", async (req) => {
        const table = tables.get((req.params as { id: string }).id);
        if (!table) throw Object.assign(new Error("No such table"), { statusCode: 404 });
        return { data: table };
      });
      if (options.fail === "register") throw new Error("Fixture: sample register stops");
      if (options.fail === "route") ctx.app.get("/api/v1/health/sample", async () => "taken");
      if (options.fail === "setter") ctx.app.setNotFoundHandler(async () => "everyone's 404");
      if (options.fail === "server") await ctx.app.ready();
      // The forms Fastify accepts besides a plain function, each failing inside the boundary.
      ctx.app.register(
        async (scope, opts: { flag?: string }) =>
          void scope.get("/api/v1/sample/options", async () => ({ data: opts.flag })),
        () => {
          if (options.fail === "options") throw new Error("Fixture: sample options fail");
          return { flag: "from options" };
        },
      );
      ctx.app.after((_err: unknown, done: () => void) => {
        if (options.fail === "after") throw new Error("Fixture: sample after fails");
        ctx.app.decorate("sampleAfter", true);
        done();
      });
      ctx.app.register(
        options.fail === "import"
          ? Promise.reject(new Error("Fixture: sample import fails"))
          : Promise.resolve({
              default: Object.assign(
                async (app: typeof ctx.app) => void app.decorate("sampleImported", "visible"),
                { [Symbol.for("skip-override")]: true },
              ),
            }),
      );
      ctx.app.register({
        default: Object.assign(
          async (app: typeof ctx.app) => void app.decorate("sampleBundled", 1),
          {
            [Symbol.for("skip-override")]: true,
          },
        ),
      });
      // A sibling registered after the import() plugin reads its decorator, as natively.
      ctx.app.register(async (scope) => {
        scope.get("/api/v1/sample/imported", async () => ({
          data: String((scope as unknown as { sampleImported?: string }).sampleImported),
        }));
      });
      // Fails Fastify's own check of the plugin's metadata, before the plugin runs.
      if (options.fail === "loader")
        ctx.app.register(
          Object.assign(async () => {}, {
            [Symbol.for("plugin-meta")]: { name: "sample-legacy", fastify: "1.x" },
          }),
        );
      // A fastify-plugin style plugin: its decorator must reach the app, as without the guard.
      ctx.app.register(
        Object.assign(async (app: typeof ctx.app) => void app.decorate("sampleFlag", true), {
          [Symbol.for("skip-override")]: true,
          [Symbol.for("plugin-meta")]: { name: "sample-flag", fastify: "5.x" },
        }),
      );
      ctx.app.register(async (scope) => {
        scope.post("/api/v1/sample/tables", async (req, reply) => {
          const body = tableSchema.parse(req.body);
          const table = { id: randomUUID(), title: body.title, playerIds: [req.user.id] };
          tables.set(table.id, table);
          return reply.code(201).send({ data: table });
        });
        scope.get("/api/v1/sample/broken", async () => ({ data: { id: 42 } }));
        if (options.fail === "pluginOnReady")
          scope.addHook("onReady", async () => {
            throw new Error("Fixture: sample plugin's onReady stops");
          });
        await scope.register(async (inner) => {
          if (options.fail === "plugin") throw new Error("Fixture: sample plugin stops");
          inner.get("/api/v1/sample/plugin", async () => ({ data: number ? 7 : "from a plugin" }));
        });
      });
      if (options.fail === "onReady")
        ctx.app.addHook("onReady", async () => {
          throw new Error("Fixture: sample onReady stops");
        });
      return { tables };
    },
    ...(offline
      ? {
          async offline(sample: { tables: Map<string, SampleTable> }, user: { id: string }) {
            const mine = [...sample.tables.values()].filter((t) => t.playerIds.includes(user.id));
            return [{ path: "/sample/tables", value: mine }];
          },
        }
      : {}),
  });
}

async function start(
  modules: readonly AnyModule[],
  extra: { openHosting?: boolean; validate?: boolean; seed?: (db: Db) => Promise<void> } = {},
) {
  const dbName = "triangle_modules_" + randomUUID().replaceAll("-", "");
  if (extra.seed) {
    const client = await MongoClient.connect(mongoUri);
    await extra.seed(client.db(dbName)).finally(() => client.close());
  }
  const validating = process.env.AGENCY_VALIDATE_CONTRACT;
  if (extra.validate) process.env.AGENCY_VALIDATE_CONTRACT = "1";
  const ctx = await buildApp({
    mongoUri,
    dbName,
    logger: false,
    taOpenHeadquarters: true,
    modules,
    openHosting: extra.openHosting,
  }).finally(() => {
    if (validating === undefined) delete process.env.AGENCY_VALIDATE_CONTRACT;
    else process.env.AGENCY_VALIDATE_CONTRACT = validating;
  });
  const request = (method: string, path: string, token?: string, payload?: object) =>
    ctx.app.inject({
      method: method as "GET",
      url: "/api/v1" + path,
      headers: token ? { authorization: "Bearer " + token } : {},
      ...(payload ? { payload } : {}),
    });
  const register = async (name: string) => {
    const res = await request("POST", "/auth/register", undefined, {
      email: `${name}@modules.invalid`,
      displayName: name,
      password: "module-registry-test-password",
    });
    assert.equal(res.statusCode, 201, res.body);
    return res.json().data as { token: string; user: { id: string } };
  };
  const close = async () => {
    await ctx.db.dropDatabase();
    await ctx.app.close();
  };
  return { ...ctx, request, register, close };
}

/** Compiles every JSON response schema of a contract, as the contract check does. */
function compileAll(contract: any) {
  const ajv = new (Ajv as any)({ strict: false, allErrors: true });
  (addFormats as any)(ajv);
  for (const [path, operations] of Object.entries(contract.paths) as [string, any][])
    for (const [method, op] of Object.entries(operations) as [string, any][])
      for (const [code, response] of Object.entries(op.responses) as [string, any][]) {
        const schema = response.content?.["application/json"]?.schema;
        if (schema)
          assert.doesNotThrow(
            () => ajv.compile({ ...schema, components: contract.components }),
            `${method} ${path} ${code}`,
          );
      }
  return (schema: unknown) =>
    ajv.compile({ ...(schema as object), components: contract.components });
}

test("模块注册表拒绝冲突或不兼容的清单", () => {
  const sample = sampleModule();
  const registry = (modules: readonly AnyModule[]) =>
    createModuleRegistry(modules, { bundled: bundledModules });
  assert.deepEqual(
    registry([...bundledModules, sample]).modules.map((m) => m.id),
    ["ta", "coc7", "sample"],
  );
  const refused: [Partial<AnyModule>, RegExp][] = [
    [{ id: "coc7" }, /registered twice/],
    [{ id: "Sample" }, /Invalid module id/],
    [{ routePrefixes: ["/auth/sample"] }, /overlaps \/auth/],
    [{ routePrefixes: ["/coc7/sample"] }, /overlaps coc7/],
    [{ routePrefixes: ["/missions"] }, /overlaps ta/],
    [{ routePrefixes: [] }, /no route prefix/],
    [{ capabilities: ["dice.v1", "coc7"] }, /Capability coc7 is declared twice/],
    [{ sdk: "1.0.0" }, /needs SDK 1\.0\.0/],
    [{ sdk: "0.4.0" }, /needs SDK 0\.4\.0/],
    // Before 1.0 the minor must match: a module written for 0.2.x (the platform kept its sheets)
    // is refused by a 0.3.x server.
    [{ sdk: "0.2.6" }, /needs SDK 0\.2\.6/],
    [{ sdk: "0.1.1" }, /needs SDK 0\.1\.1/],
    // Legacy names are for the bundled modules older than the SDK only.
    [{ legacy: { collections: ["sampleCards"] } }, /only a bundled module may/],
  ];
  for (const [change, error] of refused)
    assert.throws(() => registry([...bundledModules, { ...sample, ...change }]), error);
  // Without the bundled list nobody may declare them, Triangle Agency included.
  assert.throws(() => createModuleRegistry(bundledModules), /ta declares legacy names/);
});

test("契约按实际运行的模块生成：样例模块只靠清单加入，缺席的内置模块不再公布", async () => {
  const contract = await buildContract([...bundledModules, sampleModule()]);
  // Everything published stays as it is, except the snapshot lists that name modules.
  for (const [path, operations] of Object.entries(openapi.paths))
    if (path !== "/offline/snapshot") assert.deepEqual(contract.paths[path], operations, path);
  for (const [name, schema] of Object.entries(openapi.components.schemas))
    if (name !== "OfflineSnapshot") assert.deepEqual(contract.components.schemas[name], schema);
  // The module's operations go through the same rules as everyone else's.
  const create = contract.paths["/sample/tables"].post;
  assert.equal(create.operationId, "post_sample_tables");
  assert.deepEqual(
    Object.keys(create.responses).filter((c) => c.startsWith("2")),
    ["201"],
  );
  assert.deepEqual(create.responses["201"].content["application/json"].schema.required, ["data"]);
  for (const code of ["400", "401", "404", "429", "503"]) assert.ok(create.responses[code], code);
  assert.deepEqual(create.requestBody.content["application/json"].schema.required, ["title"]);
  assert.deepEqual(create.security, [{ bearerAuth: [] }]);
  assert.deepEqual(contract.paths["/sample/tables"].get.security, []);
  assert.deepEqual(contract.paths["/sample/tables/{id}"].get.parameters[0].name, "id");
  assert.ok(contract.components.schemas.SampleTable);
  // Its offline snapshot is part of the contract like the bundled ones, bound to its module and
  // each resource path to the value declared for it.
  assert.deepEqual(contract.paths["/offline/snapshot"].get.parameters[0].schema.enum, [
    "ta",
    "coc7",
    "sample",
  ]);
  const check = compileAll(contract)(contract.components.schemas.OfflineSnapshot);
  const envelope = {
    schemaVersion: 1,
    account: { id: randomUUID(), displayName: "x", role: "player", email: "x@modules.invalid" },
    generatedAt: new Date().toISOString(),
    expiresAt: new Date().toISOString(),
    policy: { readOnly: true, clearOnLogout: true, excluded: [] },
  };
  const table = { id: randomUUID(), title: "t", playerIds: [] };
  const snapshot = (module: string, path: string, value: unknown) =>
    check({ ...envelope, module, resources: [{ path, value }] });
  assert.equal(snapshot("sample", "/sample/tables", [table]), true);
  assert.equal(snapshot("sample", "/sample/tables", null), false, "null is not a sample value");
  assert.equal(snapshot("sample", "/sample/tables", [{ id: 42 }]), false);
  assert.equal(snapshot("sample", "/characters/me", null), false, "not a sample resource");
  assert.equal(snapshot("ta", "/sample/tables", [table]), false, "not a TA resource");
  assert.equal(snapshot("ta", "/characters/me", null), true, "the published rule still holds");

  // A server without Triangle Agency publishes none of its operations or snapshot resources.
  const coc7Only = await buildContract([coc7Module]);
  for (const path of ["/catalog", "/missions", "/rooms/{id}", "/media", "/characters/me"])
    assert.equal(coc7Only.paths[path], undefined, path);
  for (const path of ["/coc7/catalog", "/auth/login", "/dice/rolls", "/grants"])
    assert.ok(coc7Only.paths[path], path);
  assert.deepEqual(coc7Only.components.schemas.OfflineSnapshot.properties.module.enum, ["coc7"]);
  assert.deepEqual(
    coc7Only.components.schemas.OfflineSnapshot.properties.resources.items.properties.path.enum,
    ["/coc7/catalog", "/coc7/characters", "/coc7/scenarios"],
  );
  compileAll(coc7Only);
  // With no module offering a snapshot there is no snapshot operation or schema at all.
  const none = await buildContract([sampleModule({ offline: false })]);
  assert.equal(none.paths["/offline/snapshot"], undefined);
  assert.equal(none.components.schemas.OfflineSnapshot, undefined);
  compileAll(none);

  const refused = async (contractOf: () => Promise<object>, error: RegExp, change = {}) =>
    assert.rejects(
      buildContract([...bundledModules, { ...sampleModule(), ...change, contract: contractOf }]),
      error,
    );
  const route = (p: string, extra = {}) => ({ path: p, method: "get", summary: "x", ...extra });
  await refused(async () => ({ routes: [route("/coc7/sample", { response: str })] }), /outside/);
  await refused(async () => ({ routes: [route("/sample/none")] }), /Missing response contract/);
  await refused(async () => ({ schemas: { Mission: str } }), /redeclares the response schema/);
  await refused(
    async () => ({ requestSchemas: { "POST /auth/login": z.object({}) } }),
    /request schema for POST \/auth\/login, which it does not declare/,
  );
  await refused(async () => ({}), /offers an offline snapshot but declares no resources/);
  await refused(
    async () => ({ offline: [{ path: "/catalog", value: str }] }),
    /offline resource \/catalog it cannot serve/,
  );
});

test("样例模块挂上后受登录、就绪头、契约检查、限流分桶、离线快照与平台掷骰约束", async (t) => {
  const app = await start([...bundledModules, sampleModule()], {
    openHosting: true,
    validate: true,
  });
  t.after(() => app.close());
  const health = await app.request("GET", "/health");
  assert.equal(health.headers["x-agency-sample-ready"], "true");
  assert.equal(health.headers["x-agency-ta-ready"], "true");
  assert.equal(health.headers["x-agency-coc7-ready"], "true");
  const protocol = (await app.request("GET", "/protocol")).json().data;
  assert.deepEqual(protocol.capabilities, [...protocolInfo.capabilities, "sample.v1"]);
  const served = (await app.request("GET", "/openapi.json")).json();
  assert.ok(served.paths["/sample/tables"].post);
  // Its plugins ran inside the module's boundary and kept fastify-plugin's encapsulation rule,
  // whether given as a function, an import() promise or a bundled module; its after callback ran.
  for (const decorator of ["sampleFlag", "sampleImported", "sampleBundled", "sampleAfter"])
    assert.equal(app.app.hasDecorator(decorator), true, decorator);
  // Its hooks run for its own requests only.
  assert.equal(health.headers["x-sample"], undefined);
  assert.equal((await app.request("GET", "/catalog")).headers["x-sample"], undefined);
  assert.equal((await app.request("GET", "/sample/tables")).headers["x-sample"], "seen");

  // One path, two rules, both taken from the contract: the list is public, creating is not.
  assert.equal((await app.request("GET", "/sample/tables")).statusCode, 200);
  assert.equal((await app.request("POST", "/sample/tables", undefined, {})).statusCode, 401);
  // A method the path does not serve is simply not found, as on every public path.
  assert.equal((await app.request("DELETE", "/sample/tables")).statusCode, 404);
  assert.equal((await app.request("HEAD", "/sample/tables")).statusCode, 200);
  const { token, user } = await app.register("sampler");
  assert.equal(
    (await app.request("POST", "/sample/tables", token, { title: "" })).json().error.code,
    "VALIDATION_ERROR",
  );
  const created = await app.request("POST", "/sample/tables", token, { title: "样例桌" });
  assert.equal(created.statusCode, 201, created.body);
  const table = created.json().data;
  assert.deepEqual(table.playerIds, [user.id]);
  assert.equal((await app.request("GET", "/sample/plugin", token)).json().data, "from a plugin");
  assert.equal((await app.request("GET", "/sample/imported", token)).json().data, "visible");
  assert.equal((await app.request("GET", "/sample/options", token)).json().data, "from options");
  // The contract check validates the module's answers like any other route's.
  const broken = await app.request("GET", "/sample/broken", token);
  assert.equal(broken.statusCode, 500, broken.body);
  // Its snapshot passes the same check.
  const snapshot = await app.request("GET", "/offline/snapshot?module=sample", token);
  assert.equal(snapshot.statusCode, 200, snapshot.body);
  assert.deepEqual(snapshot.json().data.resources, [{ path: "/sample/tables", value: [table] }]);

  // Its manifest flags reach the platform: open hosting lets a player start a sample table,
  // and free rolls are on, recorded by the platform dice service under the module's id.
  const me = (await app.request("GET", "/auth/me", token)).json().data;
  assert.deepEqual(me.canLaunch, ["coc7", "sample"]);
  const roll = await app.request("POST", "/dice/rolls", token, {
    expression: "2d6",
    tableId: table.id,
    visibility: "table",
  });
  assert.equal(roll.statusCode, 201, roll.body);
  assert.equal(roll.json().data.module, "sample");
  assert.equal(roll.json().data.terms[0].faces.length, 2);

  // It has its own rate-limit bucket: using it up leaves the platform and other modules alone.
  const poller = await app.register("poller");
  for (let i = 0; i < 180; i++) {
    const res = await app.request("GET", "/sample/tables/" + table.id, poller.token);
    assert.equal(res.statusCode, 200, `request ${i + 1}: ${res.body}`);
  }
  const limited = await app.request("GET", "/sample/tables/" + table.id, poller.token);
  assert.equal(limited.statusCode, 429);
  assert.equal((await app.request("GET", "/characters/me", poller.token)).statusCode, 200);
  assert.equal((await app.request("GET", "/coc7/characters", poller.token)).statusCode, 200);
  assert.equal((await app.request("GET", "/auth/me", poller.token)).statusCode, 200);
  assert.equal((await app.request("GET", "/sample/tables/" + table.id, token)).statusCode, 200);
});

for (const fail of [
  "register",
  "route",
  "setter",
  "server",
  "loader",
  "options",
  "import",
  "after",
  "plugin",
  "onReady",
  "pluginOnReady",
] as const)
  test(`样例模块在 ${fail} 失败时只有它返回 503，平台和其他模块照常服务`, async (t) => {
    const app = await start([...bundledModules, sampleModule({ fail })], { openHosting: true });
    t.after(() => app.close());
    await app.app.ready();
    // The broken onSend hook it left behind no longer runs: these would answer 500.
    const health = await app.request("GET", "/health");
    assert.equal(health.statusCode, 200, health.body);
    assert.equal(health.headers["x-agency-sample-ready"], "false");
    assert.equal(health.headers["x-agency-ta-ready"], "true");
    assert.equal(health.headers["x-agency-coc7-ready"], "true");
    const { token } = await app.register("waiting");
    for (const [method, path, signedIn] of [
      ["GET", "/sample/tables", false], // public, attached before any failure point
      ["GET", "/sample/tables/" + randomUUID(), true],
      ["POST", "/sample/tables", true], // attached by its plugin unless it stopped first
      ["GET", "/sample/plugin", true], // attached by the nested plugin unless it failed
    ] as const) {
      const body = method === "POST" ? { title: "x" } : undefined;
      const res = await app.request(method, path, signedIn ? token : undefined, body);
      assert.equal(res.statusCode, 503, `${method} ${path}: ${res.body}`);
      assert.equal(res.json().error.code, "INTERNAL_ERROR");
      assert.match(res.json().error.message, /样例模块暂不可用/);
      assert.equal(res.headers["cache-control"], "private, no-store");
      assert.equal(res.headers["x-sample"], undefined);
    }
    assert.equal((await app.request("GET", "/sample/tables/" + randomUUID())).statusCode, 401);
    assert.equal((await app.request("GET", "/catalog")).statusCode, 200);
    assert.equal((await app.request("GET", "/coc7/catalog", token)).statusCode, 200);
    // It could take no route outside its prefixes and no app-wide setting.
    const outside = await app.request("GET", "/health/sample", token);
    assert.equal(outside.statusCode, 404);
    assert.equal(outside.json().error, "Not Found");
    assert.equal(
      (await app.request("GET", "/offline/snapshot?module=sample", token)).statusCode,
      503,
    );
    // Its table adapter was registered before it failed; the platform no longer offers it.
    assert.deepEqual((await app.request("GET", "/auth/me", token)).json().data.canLaunch, ["coc7"]);
  });

test("主持授权的恢复只交给通过 onReady 的模块", async () => {
  // A "host this table" grant on a sample table whose move was interrupted.
  const userId = randomUUID();
  const seed = async (db: Db) => {
    await db.collection("users").insertOne({
      _id: userId as never,
      email: "grantee@modules.invalid",
      displayName: "grantee",
      role: "player",
      passwordHash: "-",
      createdAt: new Date(),
    });
    const tableId = randomUUID();
    await db.collection("hostGrants").insertOne({
      _id: randomUUID() as never,
      userId,
      module: "sample",
      tableId,
      grantedBy: randomUUID(),
      createdAt: new Date(),
      usedTableId: tableId,
      usedAt: new Date(),
      requestHash: "-",
    });
  };
  for (const [fail, expected] of [
    ["onReady", 0],
    ["pluginOnReady", 0],
    [undefined, 1],
  ] as const) {
    let moves = 0;
    const module = sampleModule({ fail, onTransfer: () => moves++ });
    const app = await start([...bundledModules, module], { seed });
    await app.app.ready();
    await app.close();
    assert.equal(moves, expected, `fail: ${fail}`);
  }
});

test("同一进程里配置不同模块的实例各按自己的契约校验", async (t) => {
  const text = await start([...bundledModules, sampleModule()], { validate: true });
  t.after(() => text.close());
  const number = await start([...bundledModules, sampleModule({ pluginAnswer: "number" })], {
    validate: true,
  });
  t.after(() => number.close());
  const a = await text.register("text");
  const b = await number.register("number");
  const first = await text.request("GET", "/sample/plugin", a.token);
  assert.equal(first.statusCode, 200, first.body);
  const second = await number.request("GET", "/sample/plugin", b.token);
  assert.equal(second.statusCode, 200, second.body);
  assert.equal(second.json().data, 7);
});

test("没有模块提供离线快照的实例不提供快照接口", async (t) => {
  const app = await start([sampleModule({ offline: false })], { validate: true });
  t.after(() => app.close());
  const served = (await app.request("GET", "/openapi.json")).json();
  assert.equal(served.paths["/offline/snapshot"], undefined);
  compileAll(served);
  const protocol = (await app.request("GET", "/protocol")).json().data;
  assert.ok(!protocol.capabilities.includes("offline.snapshot-v1"));
  const { token } = await app.register("offline");
  assert.equal(
    (await app.request("GET", "/offline/snapshot?module=sample", token)).statusCode,
    404,
  );
  assert.equal((await app.request("GET", "/sample/plugin", token)).statusCode, 200);
});

test("只运行 CoC7 的实例不公布也不服务三角机构的接口", async (t) => {
  const app = await start([coc7Module], { validate: true });
  t.after(() => app.close());
  const served = (await app.request("GET", "/openapi.json")).json();
  assert.equal(served.paths["/catalog"], undefined);
  assert.equal(served.paths["/missions"], undefined);
  assert.ok(served.paths["/coc7/catalog"]);
  const health = await app.request("GET", "/health");
  assert.equal(health.headers["x-agency-ta-ready"], undefined);
  assert.equal(health.headers["x-agency-coc7-ready"], "true");
  const protocol = (await app.request("GET", "/protocol")).json().data;
  assert.ok(!protocol.capabilities.includes("triangle-agency"));
  assert.ok(protocol.capabilities.includes("coc7"));
  // The catalog is no longer a public operation here, so it needs sign-in, then is not found.
  assert.equal((await app.request("GET", "/catalog")).statusCode, 401);
  const { token } = await app.register("investigator");
  assert.equal((await app.request("GET", "/catalog", token)).statusCode, 404);
  assert.equal((await app.request("GET", "/coc7/catalog", token)).statusCode, 200);
  assert.equal(
    (await app.request("GET", "/offline/snapshot?module=ta", token)).json().error.code,
    "VALIDATION_ERROR",
  );
  const snapshot = await app.request("GET", "/offline/snapshot?module=coc7", token);
  assert.equal(snapshot.statusCode, 200, snapshot.body);
});

test("服务端启动时不加载契约生成器、响应结构或任何规则模块的代码与资料", () => {
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  const loaded = new Set<string>();
  const queue = [path.join(src, "app.ts")];
  while (queue.length) {
    const file = queue.pop()!;
    if (loaded.has(file)) continue;
    loaded.add(file);
    const sf = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
    for (const statement of sf.statements) {
      let specifier: ts.Expression | undefined;
      if (ts.isImportDeclaration(statement)) {
        const clause = statement.importClause;
        const typeOnly =
          clause?.isTypeOnly ||
          (clause &&
            !clause.name &&
            clause.namedBindings &&
            ts.isNamedImports(clause.namedBindings) &&
            clause.namedBindings.elements.every((e) => e.isTypeOnly));
        if (!typeOnly) specifier = statement.moduleSpecifier;
      } else if (ts.isExportDeclaration(statement) && !statement.isTypeOnly)
        specifier = statement.moduleSpecifier;
      if (specifier && ts.isStringLiteral(specifier) && specifier.text.startsWith(".")) {
        const imported = path.resolve(path.dirname(file), specifier.text);
        const tsFile = imported.replace(/\.js$/, ".ts");
        queue.push(fs.existsSync(tsFile) ? tsFile : imported);
      }
    }
  }
  const names = [...loaded].map((f) => path.relative(src, f).replaceAll("\\", "/"));
  for (const file of [
    "openapi.ts",
    "response-schemas.ts",
    "ta/initial-abilities.ts",
    "ta/api.ts",
    "coc7/api.ts",
    "coc7/rules.ts",
  ])
    assert.ok(!names.includes(file), `app.ts loads ${file} at startup`);
  assert.ok(names.includes("contract.ts") && names.includes("modules.ts"));
});
