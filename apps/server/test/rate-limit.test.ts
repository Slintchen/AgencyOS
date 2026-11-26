import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";

test("限流按账号和规则模块分别计数，并按网络地址设总上限", async () => {
  const ctx = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName: "triangle_rate_limit_" + randomUUID().replaceAll("-", ""),
    logger: false,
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
