import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { buildApp } from "../src/app.js";
import { bundledModules } from "../src/modules.js";
import { buildContract, openapi } from "../src/openapi.js";
import { protocolInfo } from "../src/protocol.js";
import {
  arr,
  createModuleRegistry,
  defineModule,
  obj,
  ref,
  str,
  uuid,
  type AnyModule,
} from "../src/sdk/index.js";

const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";

// A module that exists only in this test: a manifest and three routes, nothing in the platform
// core. Its tables are in memory. `failAfterFirstRoute` makes it stop half way through starting.
const tableSchema = z.object({ title: z.string().trim().min(1).max(40) }).strict();
function sampleModule(options: { failAfterFirstRoute?: boolean } = {}) {
  return defineModule({
    id: "sample",
    name: "样例模块",
    version: "0.1.0",
    sdk: "0.1.0",
    routePrefixes: ["/sample"],
    capabilities: ["sample.v1"],
    tables: { openHosting: true },
    dice: { freeRolls: true },
    contract: async () => ({
      requestSchemas: { "POST /sample/tables": tableSchema },
      routes: [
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
          path: "/sample/broken",
          method: "get",
          summary: "Sample: answers outside its own contract",
          response: arr(ref("SampleTable")),
        },
      ],
      schemas: {
        SampleTable: obj({ id: uuid, title: str, playerIds: arr(uuid) }, [
          "id",
          "title",
          "playerIds",
        ]),
      },
    }),
    async register(ctx) {
      const tables = new Map<string, { id: string; title: string; playerIds: string[] }>();
      ctx.app.get("/api/v1/sample/tables/:id", async (req) => {
        const table = tables.get((req.params as { id: string }).id);
        if (!table) throw Object.assign(new Error("No such table"), { statusCode: 404 });
        return { data: table };
      });
      if (options.failAfterFirstRoute) throw new Error("Fixture: sample module stops");
      ctx.app.post("/api/v1/sample/tables", async (req, reply) => {
        const body = tableSchema.parse(req.body);
        const table = { id: randomUUID(), title: body.title, playerIds: [req.user.id] };
        tables.set(table.id, table);
        return reply.code(201).send({ data: table });
      });
      ctx.app.get("/api/v1/sample/broken", async () => ({ data: { id: 42 } }));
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
        transferHost: async () => "missing",
      });
      ctx.dice.registerModule({
        async table(id, user) {
          const table = tables.get(id);
          if (!table) return null;
          return { member: table.playerIds.includes(user.id), host: false, active: true };
        },
      });
      return { tables };
    },
  });
}

async function start(modules: readonly AnyModule[], extra: { openHosting?: boolean } = {}) {
  const ctx = await buildApp({
    mongoUri,
    dbName: "triangle_modules_" + randomUUID().replaceAll("-", ""),
    logger: false,
    modules,
    ...extra,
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

test("模块注册表拒绝冲突或不兼容的清单", () => {
  const sample = sampleModule();
  assert.deepEqual(
    createModuleRegistry([...bundledModules, sample]).modules.map((m) => m.id),
    ["ta", "coc7", "sample"],
  );
  const refused: [Partial<AnyModule>, RegExp][] = [
    [{ id: "coc7" }, /registered twice/],
    [{ id: "Sample" }, /Invalid module id/],
    [{ routePrefixes: ["/auth/sample"] }, /overlaps \/auth/],
    [{ routePrefixes: ["/coc7/sample"] }, /overlaps coc7/],
    [{ routePrefixes: ["/missions"] }, /overlaps ta/],
    [{ routePrefixes: [] }, /no route prefix/],
    [{ publicRoutes: ["/api/v1/catalog"] }, /outside its prefixes/],
    [{ capabilities: ["dice.v1", "coc7"] }, /Capability coc7 is declared twice/],
    [{ sdk: "1.0.0" }, /needs SDK 1\.0\.0/],
    [{ sdk: "0.2.0" }, /needs SDK 0\.2\.0/],
  ];
  for (const [change, error] of refused)
    assert.throws(() => createModuleRegistry([...bundledModules, { ...sample, ...change }]), error);
});

test("样例模块的契约只靠清单生成，不改动已发布的部分", async () => {
  const contract = await buildContract([...bundledModules, sampleModule()]);
  // Everything published stays exactly as it is.
  for (const [path, operations] of Object.entries(openapi.paths))
    assert.deepEqual(contract.paths[path], operations, path);
  for (const [name, schema] of Object.entries(openapi.components.schemas))
    assert.deepEqual(contract.components.schemas[name], schema, name);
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
  assert.deepEqual(contract.paths["/sample/tables/{id}"].get.parameters[0].name, "id");
  assert.ok(contract.components.schemas.SampleTable);
  // The snapshot route only lists modules that offer one.
  assert.deepEqual(contract.paths["/offline/snapshot"].get.parameters[0].schema.enum, [
    "ta",
    "coc7",
  ]);

  const broken = async (change: (m: AnyModule) => AnyModule, error: RegExp) => {
    const base = sampleModule();
    await assert.rejects(buildContract([...bundledModules, change(base)]), error);
  };
  const withRoutes = (m: AnyModule, routes: unknown[]) => ({
    ...m,
    contract: async () => ({ routes: routes as never }),
  });
  await broken(
    (m) => withRoutes(m, [{ path: "/coc7/sample", method: "get", summary: "x", response: str }]),
    /outside its route prefixes/,
  );
  await broken(
    (m) => withRoutes(m, [{ path: "/sample/none", method: "get", summary: "x" }]),
    /Missing response contract GET \/sample\/none/,
  );
  await broken(
    (m) => ({ ...m, contract: async () => ({ schemas: { Mission: str } }) }),
    /redeclares the response schema Mission/,
  );
  await broken(
    (m) => ({
      ...m,
      contract: async () => ({ requestSchemas: { "POST /auth/login": z.object({}) } }),
    }),
    /Request schema declared twice: POST \/auth\/login/,
  );
});

test("样例模块挂上后受登录、就绪头、契约检查、限流分桶与平台掷骰约束", async (t) => {
  const validating = process.env.AGENCY_VALIDATE_CONTRACT;
  process.env.AGENCY_VALIDATE_CONTRACT = "1";
  const app = await start([...bundledModules, sampleModule()], { openHosting: true }).finally(
    () => {
      if (validating === undefined) delete process.env.AGENCY_VALIDATE_CONTRACT;
      else process.env.AGENCY_VALIDATE_CONTRACT = validating;
    },
  );
  t.after(() => app.close());
  const health = await app.request("GET", "/health");
  assert.equal(health.headers["x-agency-sample-ready"], "true");
  assert.equal(health.headers["x-agency-ta-ready"], "true");
  assert.equal(health.headers["x-agency-coc7-ready"], "true");
  const protocol = (await app.request("GET", "/protocol")).json().data;
  assert.deepEqual(protocol.capabilities, [...protocolInfo.capabilities, "sample.v1"]);
  const served = (await app.request("GET", "/openapi.json")).json();
  assert.ok(served.paths["/sample/tables"].post);

  const { token, user } = await app.register("sampler");
  assert.equal((await app.request("POST", "/sample/tables", undefined, {})).statusCode, 401);
  assert.equal(
    (await app.request("POST", "/sample/tables", token, { title: "" })).json().error.code,
    "VALIDATION_ERROR",
  );
  const created = await app.request("POST", "/sample/tables", token, { title: "样例桌" });
  assert.equal(created.statusCode, 201, created.body);
  const table = created.json().data;
  assert.deepEqual(table.playerIds, [user.id]);
  // The contract check validates the module's answers like any other route's.
  const broken = await app.request("GET", "/sample/broken", token);
  assert.equal(broken.statusCode, 500, broken.body);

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

test("样例模块启动失败时只有它返回 503，平台和其他模块照常服务", async (t) => {
  const app = await start([...bundledModules, sampleModule({ failAfterFirstRoute: true })]);
  t.after(() => app.close());
  const health = await app.request("GET", "/health");
  assert.equal(health.headers["x-agency-sample-ready"], "false");
  assert.equal(health.headers["x-agency-coc7-ready"], "true");
  const { token } = await app.register("waiting");
  for (const [method, path] of [
    ["GET", "/sample/tables/" + randomUUID()], // attached before the failure
    ["POST", "/sample/tables"], // never attached: answered from the contract
  ]) {
    const res = await app.request(
      method,
      path,
      token,
      method === "POST" ? { title: "x" } : undefined,
    );
    assert.equal(res.statusCode, 503, res.body);
    assert.equal(res.json().error.code, "INTERNAL_ERROR");
    assert.match(res.json().error.message, /样例模块暂不可用/);
    assert.equal(res.headers["cache-control"], "private, no-store");
  }
  assert.equal((await app.request("GET", "/sample/tables/" + randomUUID())).statusCode, 401);
  assert.equal((await app.request("GET", "/catalog")).statusCode, 200);
  assert.equal((await app.request("GET", "/coc7/catalog", token)).statusCode, 200);
  assert.equal(
    (await app.request("GET", "/offline/snapshot?module=sample", token)).json().error.code,
    "VALIDATION_ERROR",
  );
  assert.deepEqual((await app.request("GET", "/auth/me", token)).json().data.canLaunch, []);
});
