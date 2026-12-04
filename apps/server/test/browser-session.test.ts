import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildApp } from "../src/app.js";
import { browserSessionCookie } from "../src/platform/browser-session.js";

test("browser session restoration is opt-in, same-origin, and revoked by logout", async (t) => {
  const dbName = "triangle_browser_session_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName,
    logger: false,
  });
  t.after(async () => {
    try {
      assert.equal(db.databaseName, dbName);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });

  const credentials = { email: "browser@session.test", password: "example-login-password" };
  const register = await app.inject({
    method: "POST",
    url: "/api/v1/auth/register",
    payload: { ...credentials, displayName: "Browser Session" },
  });
  assert.equal(register.statusCode, 201);
  assert.equal(register.headers["set-cookie"], undefined);

  const login = (keepSignedIn?: boolean, host = "127.0.0.1:5174", cookie?: string) =>
    app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { host, ...(cookie ? { cookie } : {}) },
      payload: { ...credentials, keepSignedIn },
    });
  const restore = (cookie: string, site = "same-origin") =>
    app.inject({
      method: "POST",
      url: "/api/v1/auth/restore",
      headers: { host: "127.0.0.1:5174", cookie, "sec-fetch-site": site },
    });

  const regular = await login();
  assert.equal(regular.statusCode, 200);
  assert.equal(regular.headers["set-cookie"], undefined);
  const regularCookie = browserSessionCookie + "=" + regular.json().data.token;
  assert.equal((await restore(regularCookie)).statusCode, 401);

  const persistent = await login(true);
  assert.equal(persistent.statusCode, 200);
  const setCookie = String(persistent.headers["set-cookie"]);
  assert.match(setCookie, /; Path=\/api\/v1\/auth; HttpOnly; SameSite=Strict; Max-Age=[1-9]\d*/);
  assert.doesNotMatch(setCookie, /; Secure\b/);
  const cookie = setCookie.split(";")[0];
  assert.equal((await restore(cookie, "same-site")).statusCode, 401);
  assert.equal((await restore(cookie, "cross-site")).statusCode, 401);
  const restored = await restore(cookie);
  assert.equal(restored.statusCode, 200, restored.json().error?.message);
  assert.equal(restored.headers["cache-control"], "no-store");
  assert.deepEqual(restored.json(), persistent.json());
  assert.equal(
    (await app.inject({ method: "GET", url: "/api/v1/auth/me", headers: { cookie } })).statusCode,
    401,
  );

  const logout = await app.inject({
    method: "POST",
    url: "/api/v1/auth/logout",
    headers: {
      host: "127.0.0.1:5174",
      cookie,
      authorization: "Bearer " + restored.json().data.token,
    },
  });
  assert.equal(logout.statusCode, 200);
  assert.match(String(logout.headers["set-cookie"]), /Max-Age=0/);
  assert.equal((await restore(cookie)).statusCode, 401);

  const secure = await login(true, "agency.example.test");
  assert.equal(secure.statusCode, 200);
  assert.match(String(secure.headers["set-cookie"]), /; Secure$/);
  const withoutPersistence = await login(
    false,
    "agency.example.test",
    String(secure.headers["set-cookie"]).split(";")[0],
  );
  assert.equal(withoutPersistence.statusCode, 200);
  assert.match(String(withoutPersistence.headers["set-cookie"]), /Max-Age=0; Secure$/);
});
