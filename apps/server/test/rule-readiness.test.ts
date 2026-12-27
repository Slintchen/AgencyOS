import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test, { type TestContext } from "node:test";
import { MongoClient } from "mongodb";
import { buildApp, type AppOptions } from "../src/app.js";
import { omitMusicCandidate } from "../src/platform/music/http.js";

const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const contract = JSON.parse(
  await readFile(new URL("../../../contracts/openapi-v1.json", import.meta.url), "utf8"),
);
// The static snapshot also describes the opt-in test candidate. These are default instances.
omitMusicCandidate(contract);
const registerBody = {
  displayName: "模块启动测试",
  email: "readiness@example.test",
  password: "readiness-test-password",
};

test("单个规则模块启动失败时，平台和另一套规则继续服务", async (t) => {
  const client = new MongoClient(mongoUri);
  t.after(() => client.close());

  function fixture(subtest: TestContext) {
    const dbName = "triangle_readiness_" + randomUUID().replaceAll("-", "");
    const db = client.db(dbName);
    let context: Awaited<ReturnType<typeof buildApp>> | undefined;
    subtest.after(async () => {
      try {
        await context?.app.close();
      } finally {
        await db.dropDatabase();
      }
    });
    const request = (method: "GET" | "POST", path: string, token?: string, payload?: object) =>
      context!.app.inject({
        method,
        url: "/api/v1" + path,
        headers: token ? { authorization: "Bearer " + token } : {},
        payload,
      });
    function data(response: Awaited<ReturnType<typeof request>>, status = 200) {
      assert.equal(response.statusCode, status, response.body);
      return response.json().data;
    }
    return {
      db,
      request,
      data,
      async start(archiveData?: AppOptions["archiveData"]) {
        await context?.app.close();
        context = await buildApp({
          mongoUri,
          dbName,
          logger: false,
          taOpenHeadquarters: true,
          archiveData,
        });
      },
      async checkHealth(ta: boolean, coc7: boolean) {
        const response = await request("GET", "/health");
        assert.deepEqual(data(response), { status: "ok", database: "mongodb", apiVersion: "v1" });
        assert.equal(response.headers["cache-control"], "no-store");
        assert.equal(response.headers["x-agency-ta-ready"], String(ta));
        assert.equal(response.headers["x-agency-coc7-ready"], String(coc7));
        assert.deepEqual((await request("GET", "/openapi.json")).json(), contract);
      },
      async registerAndLogin() {
        const registered = data(
          await request("POST", "/auth/register", undefined, registerBody),
          201,
        );
        const session = data(
          await request("POST", "/auth/login", undefined, {
            email: registerBody.email,
            password: registerBody.password,
          }),
        );
        assert.deepEqual(data(await request("GET", "/auth/me", session.token)), {
          ...registered.user,
          signature: "",
          grants: [],
          canLaunch: [],
        });
        return session;
      },
      async checkUnavailable(
        path: string,
        token: string | undefined,
        label: RegExp,
        method: "GET" | "POST" = "GET",
      ) {
        const response = await request(method, path, token);
        assert.equal(response.statusCode, 503, response.body);
        assert.equal(response.headers["cache-control"], "private, no-store");
        assert.equal(response.json().error.code, "INTERNAL_ERROR");
        assert.match(response.json().error.message, label);
      },
    };
  }

  await t.test("三角机构资料失败后 CoC7 仍可建卡，修复重启补建三角机构卡", async (subtest) => {
    const fx = fixture(subtest);
    await fx.start({
      get records() {
        throw new Error("Fixture: TA archive could not load");
      },
    });
    await fx.checkHealth(false, true);
    const { token, user } = await fx.registerAndLogin();
    assert.equal(await fx.db.collection("characters").countDocuments(), 0);
    // Catalog was attached before the failure. Characters was only attached as a fallback.
    await fx.checkUnavailable("/catalog", undefined, /三角机构/);
    await fx.checkUnavailable("/characters/me", token, /三角机构/);
    await fx.checkUnavailable("/offline/snapshot?module=ta", token, /三角机构/);
    assert.equal((await fx.request("GET", "/characters/me")).statusCode, 401);
    const catalog = fx.data(await fx.request("GET", "/coc7/catalog", token));
    const batch = fx.data(await fx.request("POST", "/coc7/generation-batches", token, {}), 201);
    const card = fx.data(
      await fx.request("POST", "/coc7/characters", token, {
        batchId: batch.id,
        method: "random",
        profile: { name: "独立调查员", age: 25, occupationId: catalog.occupations[0].id },
      }),
      201,
    );
    const snapshot = fx.data(await fx.request("GET", "/offline/snapshot?module=coc7", token));
    assert.equal(
      snapshot.resources.find((r: { path: string }) => r.path === "/coc7/characters").value[0].id,
      card.id,
    );

    await fx.start();
    await fx.checkHealth(true, true);
    assert.equal(await fx.db.collection("characters").countDocuments({ ownerId: user.id }), 1);
    assert.equal(fx.data(await fx.request("GET", "/characters/me", token)).ownerId, user.id);
  });

  await t.test("CoC7 战斗索引失败后，旧处理器和未装载处理器均返回 503", async (subtest) => {
    const fx = fixture(subtest);
    const scenarioId = randomUUID();
    const battles = fx.db.collection("coc7Combats");
    await battles.insertMany(
      [0, 1].map((index) => ({
        scenarioId,
        status: "active",
        activeActorKeys: ["npc:" + index],
      })),
    );
    await fx.start();
    await fx.checkHealth(true, false);
    const { token, user } = await fx.registerAndLogin();
    await fx.checkUnavailable("/coc7/catalog", token, /CoC7/);
    await fx.checkUnavailable(
      "/coc7/scenarios/" + scenarioId + "/combat/start",
      token,
      /CoC7/,
      "POST",
    );
    await fx.checkUnavailable("/offline/snapshot?module=coc7", token, /CoC7/);
    assert.equal((await fx.request("GET", "/coc7/catalog")).statusCode, 401);
    assert.equal(
      (await fx.request("GET", "/offline/snapshot?module=unknown", token)).statusCode,
      400,
    );
    assert.equal(await battles.countDocuments({ scenarioId }), 2);
    fx.data(await fx.request("GET", "/catalog"));
    const ta = fx.data(await fx.request("GET", "/offline/snapshot?module=ta", token));
    assert.equal(ta.account.id, user.id);
    assert.equal(fx.data(await fx.request("GET", "/dashboard", token)).character.needsSetup, true);

    await battles.deleteMany({ scenarioId });
    await fx.start();
    await fx.checkHealth(true, true);
    fx.data(await fx.request("GET", "/coc7/catalog", token));
  });
});
