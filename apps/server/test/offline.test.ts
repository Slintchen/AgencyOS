import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/domain.js";
test("公开离线快照：按账号和规则隔离，剔除秘密内容，并受会话期限约束", async () => {
  const ctx = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName: "triangle_offline_" + randomUUID().replaceAll("-", ""),
    logger: false,
  });
  try {
    const password = "offline-test-password-4179";
    const request = async (token: string, path: string, method = "GET", payload?: unknown) =>
      ctx.app.inject({
        method: method as any,
        url: "/api/v1" + path,
        headers: token ? { authorization: "Bearer " + token } : {},
        ...(payload ? { payload: payload as any } : {}),
      });
    const p = (
      await request("", "/auth/register", "POST", {
        email: "offline@tests.invalid",
        displayName: "快照员工",
        password,
      })
    ).json().data;
    const other = (
      await request("", "/auth/register", "POST", {
        email: "other@tests.invalid",
        displayName: "其他员工",
        password,
      })
    ).json().data;
    const keeperId = randomUUID();
    await ctx.db.collection("users").insertOne({
      _id: keeperId,
      email: "kp@tests.invalid",
      displayName: "KP",
      role: "gm",
      passwordHash: await hashPassword(password),
      createdAt: new Date(),
    });
    const gm = (
      await request("", "/auth/login", "POST", { email: "kp@tests.invalid", password })
    ).json().data;
    const catalog = (await request(p.token, "/coc7/catalog")).json().data;
    for (const user of [p, other]) {
      const batch = (await request(user.token, "/coc7/generation-batches", "POST", {})).json().data;
      await request(user.token, "/coc7/characters", "POST", {
        batchId: batch.id,
        method: "random",
        profile: { name: user.user.displayName, age: 25, occupationId: catalog.occupations[0].id },
      });
    }
    await request(gm.token, "/coc7/scenarios", "POST", {
      title: "快照剧本",
      summary: "公开简介",
      keeperNotes: "SECRET_KEEPER_NOTES",
      capacity: 4,
      startMode: "when_full",
    });
    const unauth = await request("", "/offline/snapshot?module=coc7");
    assert.equal(unauth.statusCode, 401);
    assert.equal((await request(p.token, "/offline/snapshot?module=unknown")).statusCode, 400);
    const reply = await request(p.token, "/offline/snapshot?module=coc7");
    assert.equal(reply.statusCode, 200);
    assert.match(String(reply.headers["cache-control"]), /private/);
    assert.doesNotMatch(String(reply.headers["cache-control"]), /no-store/);
    const s = reply.json().data;
    assert.equal(s.account.id, p.user.id);
    assert.equal(s.schemaVersion, 1);
    assert.ok(new Date(s.expiresAt).getTime() <= Date.now() + 86400000);
    assert.equal(s.resources.find((r: any) => r.path === "/coc7/characters").value.length, 1);
    assert.ok(!reply.body.includes("SECRET_KEEPER_NOTES"));
    for (const r of s.resources)
      assert.ok(!/whispers|npcs|music|archives|documents|media/.test(r.path));
    const gmSnapshot = (await request(gm.token, "/offline/snapshot?module=coc7")).json().data;
    assert.equal(
      gmSnapshot.resources.find((r: any) => r.path === "/coc7/characters").value.length,
      2,
    );
    assert.ok(!JSON.stringify(gmSnapshot).includes("SECRET_KEEPER_NOTES"));
    const ta = (await request(p.token, "/offline/snapshot?module=ta")).json().data;
    assert.ok(!JSON.stringify(ta.resources.map((r: any) => r.path)).includes("coc7"));
    await request(p.token, "/auth/logout", "POST", {});
    assert.equal((await request(p.token, "/offline/snapshot?module=coc7")).statusCode, 401);
  } finally {
    await ctx.db.dropDatabase();
    await ctx.app.close();
  }
});
