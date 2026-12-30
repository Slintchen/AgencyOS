import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "../src/app.js";
import { createRegistration } from "../src/platform/registration.js";
import { registrationLimits } from "../src/platform/registration-limits.js";
import { createSender } from "../src/platform/sender.js";
import { hashPassword } from "../src/platform/accounts.js";

const password = "registration-test-password";
const smtp = {
  host: "mail.example.org",
  port: 465,
  secure: true,
  username: "test",
  from: "test@example.org",
  password,
  enabled: true,
  currentPassword: password,
};
async function setup(t: test.TestContext) {
  const folder = await mkdtemp(join(tmpdir(), "registration-test-"));
  const previous = process.env.AGENCY_SMTP_KEY_FILE;
  process.env.AGENCY_SMTP_KEY_FILE = join(folder, "smtp.key");
  t.after(async () => {
    if (previous === undefined) delete process.env.AGENCY_SMTP_KEY_FILE;
    else process.env.AGENCY_SMTP_KEY_FILE = previous;
    await rm(folder, { recursive: true, force: true });
  });
  const inbox = new Map<string, string>();
  const dbName = "test_registration_" + randomUUID().replaceAll("-", "");
  const { db, app } = await buildApp({
    dbName,
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    modules: [],
    installed: [],
    themes: [],
    logger: false,
    mailDelivery: async (_c, m) => {
      assert.match(m.html!, /<!doctype html>/);
      inbox.set(m.to, m.text.match(/\d{6}/)![0]);
    },
  });
  t.after(async () => {
    try {
      assert.equal(db.databaseName, dbName);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const request = async (
    path: string,
    body: object | undefined,
    status: number,
    token?: string,
    remoteAddress = "192.0.2.2",
  ) => {
    const res = await app.inject({
      url: "/api/v1/" + path,
      method: !body ? "GET" : path.startsWith("admin/") ? "PUT" : "POST",
      remoteAddress,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      payload: body,
    });
    assert.equal(res.statusCode, status, path + " " + res.json().error?.code);
    return res.json().data ?? res.json().error;
  };
  return { db, app, inbox, request };
}
test("policy interlocks, legacy login, no premature session, one winning registration", async (t) => {
  const { db, inbox, request, app } = await setup(t);
  const gmEmail = "gm@auth.test";
  await db.collection<{ _id: string } & Record<string, unknown>>("users").insertOne({
    _id: randomUUID(),
    email: gmEmail,
    displayName: "GM",
    role: "gm",
    passwordHash: await hashPassword(password),
    createdAt: new Date(),
  });
  const { token } = await request("auth/login", { email: gmEmail, password }, 200);
  const legacy = { email: "old@auth.test", password, displayName: "before" };
  await request("auth/register", legacy, 201);
  assert.equal(
    (await db.collection("users").findOne({ email: legacy.email }))?.emailVerifiedAt,
    undefined,
  );
  const policy = { emailVerification: true, currentPassword: password };
  await request("admin/registration-policy", policy, 409, token);
  await request("admin/smtp", smtp, 200, token);
  await request("admin/registration-policy", { ...policy, currentPassword: "wrong" }, 403, token);
  await request("admin/registration-policy", policy, 200, token);
  await request("admin/smtp", { ...smtp, enabled: false }, 409, token);
  await request("auth/login", { email: legacy.email, password }, 200);
  const profile = { ...legacy, email: "New@auth.test" };
  const count = () => db.collection("sessions").countDocuments();
  const before = await count();
  assert.equal((await request("auth/register", profile, 409)).code, "EMAIL_VERIFICATION_REQUIRED");
  const sent = await request("auth/register/code", { email: profile.email }, 200);
  assert.deepEqual(sent, await request("auth/register/code", { email: legacy.email }, 200));
  await request("auth/register/code", { email: "new@auth.test" }, 429);
  assert.equal(await count(), before);
  assert.equal(await db.collection("users").countDocuments(), 2);
  const code = inbox.get("new@auth.test")!;
  assert.match(code, /^\d{6}$/);
  const doc = await db.collection("registrationCodes").findOne();
  assert.ok(doc && !doc.email && !doc.code && doc.digest.length === 64);
  const attempts = await Promise.all(
    [1, 2].map(() =>
      app.inject({ url: "/api/v1/auth/register", method: "POST", payload: { ...profile, code } }),
    ),
  );
  assert.deepEqual(attempts.map((x) => x.statusCode).sort(), [201, 400]);
  assert.equal(await count(), before + 1);
  assert.ok(
    (await db.collection("users").findOne({ email: "new@auth.test" }))?.emailVerifiedAt instanceof
      Date,
  );
  const stats = await request("admin/registration-stats", undefined, 200, token);
  assert.equal(stats.sentToday, 2);
  assert.equal(stats.registeredToday, 2);
  assert.equal(stats.limitedToday, 1);
});
test("expiry, five wrong attempts, failed resend, policy epochs and separate instances", async (t) => {
  const { db, inbox, request } = await setup(t);
  const sender = createSender(db);
  await sender.save(smtp);
  await sender.setVerification(true);
  const codes = db.collection("registrationCodes");
  const email = "a@auth.test";
  const ip = "192.0.2.1";
  const other = await createRegistration(db, async () => {
    throw new Error("mock failure");
  });
  const fresh = async () => {
    await db.collection("registrationLimits").deleteMany({});
    await request("auth/register/code", { email }, 200);
    return inbox.get(email)!;
  };
  let code = await fresh();
  const wrong = code === "000000" ? "000001" : "000000";
  for (let i = 0; i < 5; i++)
    await assert.rejects(other.authorize(ip, { email, code: wrong }), {
      code: "REGISTRATION_CODE_INVALID",
    });
  await assert.rejects(other.authorize(ip, { email, code }), { code: "REGISTRATION_CODE_INVALID" });
  code = await fresh();
  await codes.updateOne({}, { $set: { expiresAt: new Date(0) } });
  await assert.rejects(other.authorize(ip, { email, code }), { code: "REGISTRATION_CODE_INVALID" });
  code = await fresh();
  await db.collection("registrationLimits").deleteMany({});
  await assert.rejects(other.send(ip, { email }, "en"), { code: "REGISTRATION_UNAVAILABLE" });
  assert.ok(await other.authorize(ip, { email, code }));
  code = await fresh();
  await other.update(false);
  await other.update(true);
  await assert.rejects(other.authorize(ip, { email, code }), { code: "REGISTRATION_CODE_INVALID" });
  assert.equal((await other.stats()).failedToday, 1);
});
test("shared rolling limits and two delivery slots survive service recreation", async (t) => {
  const { db } = await setup(t);
  const a = await registrationLimits(db),
    b = await registrationLimits(db);
  const settled = await Promise.allSettled(
    Array.from({ length: 12 }, (_, i) => (i % 2 ? a : b).signup("ip")),
  );
  assert.equal(settled.filter((r) => r.status === "fulfilled").length, 10);
  for (let i = 0; i < 5; i++) await a.request("ip");
  await assert.rejects(b.request("ip"), { code: "REGISTRATION_RATE_LIMIT" });
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let enter!: () => void;
  const ready = new Promise<void>((resolve) => {
    enter = resolve;
  });
  let entered = 0;
  const send = async () => {
    if (++entered === 2) enter();
    await held;
  };
  const active = Promise.all([a.deliver("one", send), b.deliver("two", send)]);
  try {
    await Promise.race([ready, active]);
    await assert.rejects(
      b.deliver("three", async () => {}),
      { code: "REGISTRATION_RATE_LIMIT" },
    );
  } finally {
    release();
    await active;
  }
  for (let i = 2; i < 15; i++) await a.deliver(String(i), async () => {});
  await assert.rejects(
    b.deliver("next", async () => {}),
    { code: "REGISTRATION_RATE_LIMIT" },
  );
});
