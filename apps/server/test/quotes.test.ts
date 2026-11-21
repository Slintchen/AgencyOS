import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";

test("机构箴言：公开 API、完整原文、轮播配置和随机排除上一条", { timeout: 60000 }, async () => {
  const dbName = `triangle_quotes_test_${randomUUID().replaceAll("-", "")}`;
  const { app, db } = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName,
    logger: false,
  });
  try {
    const response = await app.inject({ method: "GET", url: "/api/v1/auth/quotes" });
    assert.equal(response.statusCode, 200, response.body);
    const catalog = response.json().data;
    assert.equal(catalog.items.length, 10);
    assert.equal(new Set(catalog.items.map((q: any) => q.id)).size, 10);
    assert.deepEqual(catalog.rotation, { intervalMs: 8000, transitionMs: 700, effect: "scramble" });
    assert.deepEqual(catalog.items[0], {
      id: "agency-01",
      text: "流程不会犯错，犯错的永远是执行流程的人。",
      author: "艾达·罗森",
    });
    assert.deepEqual(catalog.items[9], {
      id: "agency-10",
      text: "每次准时到场，都可以让世界更稳定一分。",
      author: "CEO Mr.Wang",
    });
    assert.equal(catalog.items[3].author, "全球项目运营中心总监");
    assert.ok(
      catalog.items.every(
        (q: any) => Object.keys(q).sort().join(",") === "author,id,text" && q.text.endsWith("。"),
      ),
    );
    assert.match(response.headers["cache-control"] as string, /public/);
    assert.equal(await db.collection("agencyQuotes").countDocuments(), 10);
    const ids = new Set(catalog.items.map((q: any) => q.id));
    for (const previous of catalog.items) {
      const random = await app.inject({
        method: "GET",
        url: `/api/v1/auth/quotes/random?exclude=${previous.id}`,
      });
      assert.equal(random.statusCode, 200, random.body);
      const next = random.json().data;
      assert.ok(ids.has(next.quote.id));
      assert.notEqual(next.quote.id, previous.id);
      assert.deepEqual(next.rotation, catalog.rotation);
      assert.equal(random.headers["cache-control"], "no-store");
    }
    assert.equal(
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/auth/quotes",
          headers: { authorization: "Bearer expired-session" },
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/auth/quotes/random?exclude=" + "x".repeat(65),
        })
      ).statusCode,
      400,
    );
    assert.equal(
      (await app.inject({ method: "GET", url: "/api/v1/auth/quotes/random?unknown=1" })).statusCode,
      400,
    );
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/quotes",
          payload: { text: "不可从公开接口篡改" },
        })
      ).statusCode,
      404,
    );
  } finally {
    assert.equal(db.databaseName, dbName);
    await db.dropDatabase();
    await app.close();
  }
});
