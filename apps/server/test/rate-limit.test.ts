import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";

test("限流按账号和规则模块分别计数，并按网络地址设总上限", async () => {
  const ctx = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName: "triangle_rate_limit_" + randomUUID().replaceAll("-", ""),
    logger: false,
    taOpenHeadquarters: true,
  });
  try {
    const request = (
      path: string,
      token?: string,
      remoteAddress = "127.0.0.1",
      payload?: unknown,
    ) =>
      ctx.app.inject({
        method: payload ? "POST" : "GET",
        url: "/api/v1" + path,
        remoteAddress,
        headers: token ? { authorization: "Bearer " + token } : {},
        ...(payload ? { payload: payload as any } : {}),
      });
    const register = async (email: string) => {
      const res = await request("/auth/register", undefined, "127.0.0.1", {
        email,
        displayName: email.split("@")[0],
        password: "rate-limit-test-password-5521",
      });
      assert.equal(res.statusCode, 201, res.body);
      return res.json().data.token as string;
    };
    const first = await register("first@tests.invalid");
    const second = await register("second@tests.invalid");

    // One account's CoC7 polling uses up only its own CoC7 allowance.
    for (let i = 0; i < 180; i++) {
      const res = await request("/coc7/characters", first);
      assert.equal(res.statusCode, 200, `request ${i + 1}: ${res.body}`);
    }
    const limited = await request("/coc7/characters", first);
    assert.equal(limited.statusCode, 429);
    assert.equal(limited.json().error.code, "REQUEST_ERROR");
    assert.equal((await request("/characters/me", first)).statusCode, 200, "TA stays available");
    assert.equal((await request("/auth/me", first)).statusCode, 200, "platform stays available");
    assert.equal(
      (await request("/coc7/characters", second)).statusCode,
      200,
      "another player at the same address keeps their own allowance",
    );

    // Requests refused at authentication still count towards the address ceiling.
    for (let i = 0; i < 1000; i++) {
      const res = await request("/auth/me", "x".repeat(43), "10.0.0.9");
      assert.equal(res.statusCode, 401, `request ${i + 1}: ${res.body}`);
    }
    const flooded = await request("/auth/me", "x".repeat(43), "10.0.0.9");
    assert.equal(flooded.statusCode, 429);
    assert.equal(flooded.json().error.code, "REQUEST_ERROR");
    assert.ok(Number(flooded.headers["retry-after"]) > 0);
    assert.equal((await request("/auth/me", "x".repeat(43), "10.0.0.10")).statusCode, 401);
  } finally {
    await ctx.db.dropDatabase();
    await ctx.app.close();
  }
});

test("离线快照按 module 参数计入对应规则模块的额度", async () => {
  const ctx = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName: "triangle_rate_limit_snapshot_" + randomUUID().replaceAll("-", ""),
    logger: false,
    taOpenHeadquarters: true,
  });
  try {
    const registered = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: {
        email: "snapshot@tests.invalid",
        displayName: "snapshot",
        password: "rate-limit-test-password-5521",
      },
    });
    assert.equal(registered.statusCode, 201, registered.body);
    const token = registered.json().data.token as string;
    const get = (path: string) =>
      ctx.app.inject({
        method: "GET",
        url: "/api/v1" + path,
        headers: { authorization: "Bearer " + token },
      });
    const remaining = (res: { headers: Record<string, unknown> }) =>
      Number(res.headers["x-ratelimit-remaining"]);

    const cocSnapshot = await get("/offline/snapshot?module=coc7");
    assert.equal(cocSnapshot.statusCode, 200, cocSnapshot.body);
    assert.equal(remaining(cocSnapshot), 179);
    const cocRoute = await get("/coc7/characters");
    assert.equal(cocRoute.statusCode, 200, cocRoute.body);
    assert.equal(remaining(cocRoute), 178, "the CoC7 snapshot used the CoC7 allowance");

    const taSnapshot = await get("/offline/snapshot?module=ta");
    assert.equal(taSnapshot.statusCode, 200, taSnapshot.body);
    assert.equal(remaining(taSnapshot), 179);
    const platform = await get("/auth/me");
    assert.equal(platform.statusCode, 200, platform.body);
    assert.equal(remaining(platform), 179);

    // Query validation is unchanged, and an unknown module counts as platform.
    const unknown = await get("/offline/snapshot?module=dnd5e");
    assert.equal(unknown.statusCode, 400);
    assert.equal(unknown.json().error.code, "VALIDATION_ERROR");
    assert.equal(remaining(unknown), 178);
  } finally {
    await ctx.db.dropDatabase();
    await ctx.app.close();
  }
});
