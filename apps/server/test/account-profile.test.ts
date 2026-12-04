import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { io } from "socket.io-client";
import { buildApp } from "../src/app.js";

test("the current account can update its profile and revoke other sessions by changing its password", async (t) => {
  const dbName = "triangle_account_profile_" + randomUUID().replaceAll("-", "");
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

  const credentials = { email: "profile@example.test", password: "initial-test-password" };
  const register = await app.inject({
    method: "POST",
    url: "/api/v1/auth/register",
    payload: { ...credentials, displayName: "初始昵称" },
  });
  assert.equal(register.statusCode, 201);
  const { token, user } = register.json().data;
  const authorize = (value: string) => ({ authorization: "Bearer " + value });
  const me = (value = token) =>
    app.inject({ method: "GET", url: "/api/v1/auth/me", headers: authorize(value) });
  const updateProfile = (payload: object, value = token) =>
    app.inject({
      method: "PATCH",
      url: "/api/v1/auth/me",
      headers: value ? authorize(value) : {},
      payload,
    });
  const login = (password = credentials.password, keepSignedIn = false) =>
    app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { host: "localhost" },
      payload: { email: credentials.email, password, keepSignedIn },
    });
  const changePassword = (currentPassword: string, newPassword: string) =>
    app.inject({
      method: "POST",
      url: "/api/v1/auth/password",
      headers: authorize(token),
      payload: { currentPassword, newPassword },
    });

  assert.equal((await me()).json().data.signature, "");
  assert.equal((await updateProfile({ signature: "仅本人", role: "gm" })).statusCode, 400);
  assert.equal((await updateProfile({ signature: "两行\n文字" })).statusCode, 400);
  assert.equal((await updateProfile({ signature: "x".repeat(161) })).statusCode, 400);
  assert.equal((await updateProfile({ signature: "未认证" }, "")).statusCode, 401);

  const profile = await updateProfile({ displayName: " 新昵称 ", signature: " 已保存的签名 " });
  assert.equal(profile.statusCode, 200);
  assert.deepEqual(profile.json().data, { displayName: "新昵称", signature: "已保存的签名" });
  const updatedMe = (await me()).json().data;
  assert.equal(updatedMe.id, user.id);
  assert.equal(updatedMe.role, "player");
  assert.equal(updatedMe.displayName, "新昵称");
  assert.equal(updatedMe.signature, "已保存的签名");
  assert.deepEqual((await updateProfile({ signature: "" })).json().data, {
    displayName: "新昵称",
    signature: "",
  });

  const remembered = await login(credentials.password, true);
  assert.equal(remembered.statusCode, 200);
  assert.equal(remembered.json().data.user.signature, undefined);
  const oldToken = remembered.json().data.token;
  const cookie = String(remembered.headers["set-cookie"]).split(";")[0];
  const restore = () =>
    app.inject({ method: "POST", url: "/api/v1/auth/restore", headers: { cookie } });
  assert.equal((await restore()).statusCode, 200);

  const address = await app.listen({ port: 0, host: "127.0.0.1" });
  const socket = io(address, { auth: { token: oldToken }, reconnection: false });
  try {
    await once(socket, "connect", { signal: AbortSignal.timeout(8000) });
    const wrong = await changePassword("incorrect-password", "updated-test-password");
    assert.equal(wrong.statusCode, 400);
    assert.equal(wrong.json().error.code, "WRONG_CURRENT_PASSWORD");
    assert.equal((await me(oldToken)).statusCode, 200);

    const disconnect = once(socket, "disconnect", { signal: AbortSignal.timeout(8000) });
    const changed = await changePassword(credentials.password, "updated-test-password");
    assert.equal(changed.statusCode, 200);
    assert.deepEqual(changed.json().data, { changed: true });
    await disconnect;
    assert.equal((await me()).statusCode, 200);
    assert.equal((await me(oldToken)).statusCode, 401);
    assert.equal((await restore()).statusCode, 401);
    assert.equal((await login()).statusCode, 401);
    assert.equal((await login("updated-test-password")).statusCode, 200);
  } finally {
    socket.disconnect();
  }
});
