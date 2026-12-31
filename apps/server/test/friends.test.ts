import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { MongoClient } from "mongodb";
import type { AuthUser } from "../src/platform/accounts.js";
import { createFriends } from "../src/platform/friends.js";

const absent = { status: 404, code: "SOCIAL_NOT_FOUND" };
const conflict = { status: 409, code: "SOCIAL_CONFLICT" };
const limited = { status: 429, code: "SOCIAL_LIMIT" };
const invalid = { status: 400, code: "SOCIAL_INVALID" };
const person = ({ id, displayName }: AuthUser) => ({ id, displayName });

async function setup(t: test.TestContext) {
  const client = new MongoClient(process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017");
  const name = `test_friends_${randomUUID().replaceAll("-", "")}`;
  const db = client.db(name);
  t.after(async () => {
    try {
      assert.equal(db.databaseName, name);
      await db.dropDatabase();
    } finally {
      await client.close();
    }
  });
  const accounts: AuthUser[] = ["a", "b", "c"].map((key) => ({
    id: randomUUID(),
    displayName: "同名",
    email: `${key}@example.test`,
    role: key === "c" ? "gm" : "player",
  }));
  await db.collection<{ _id: string }>("users").insertMany(
    accounts.map(({ id, ...rest }) => ({
      _id: id,
      ...rest,
      passwordHash: "hidden",
      signature: "secret",
    })),
  );
  const [a, b, c] = accounts;
  const tableId = randomUUID();
  const notifications: string[][] = [];
  const revoked: string[][] = [];
  const options = {
    share: async (user: AuthUser, peer: string, table: string) =>
      user.id === a.id && peer === b.id && table === tableId,
    revoke: async (left: string, right: string) => {
      revoked.push([left, right]);
    },
    notify: (ids: string[]) => {
      notifications.push(ids);
    },
  };
  const service = await createFriends(db, options);
  return { ...service, db, a, b, c, tableId, notifications, revoked, options };
}

test("first use, code rotation, same-name peers and offline requests disclose only id and nickname", async (t) => {
  const { list, act, generation, a, b, c, db, options, notifications } = await setup(t);
  const states = await Promise.all(Array.from({ length: 8 }, () => list(a)));
  const code = states[0].code;
  assert.match(code, /^F-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.ok(states.every((state) => state.code === code && state.accepting));
  await assert.rejects(act(a, { action: "request", code }), invalid);
  await assert.rejects(act(b, { action: "request", code: a.email }), invalid);
  await act(b, { action: "request", code: code.toLowerCase().replaceAll("-", " ") });
  assert.deepEqual(notifications, [[a.id, b.id].sort()]);
  await act(c, { action: "request", code });
  const restarted = await createFriends(db, options);
  assert.deepEqual(
    (await restarted.list(a)).incoming.sort(byId),
    [person(b), person(c)].sort(byId),
  );
  assert.deepEqual((await list(b)).outgoing, [person(a)]);
  await assert.rejects(act(b, { action: "accept", userId: a.id }), absent);
  await assert.rejects(act(c, { action: "accept", userId: b.id }), absent);
  await assert.rejects(act(a, { action: "withdraw", userId: b.id }), absent);
  await assert.rejects(act(a, { action: "request", code: (await list(b)).code }), {
    ...conflict,
    message: /对方已申请/,
  });
  assert.equal(await generation(b.id, a.id), null);
  await act(a, { action: "accept", userId: b.id });
  await act(c, { action: "withdraw", userId: a.id });
  const epoch = await generation(a.id, b.id);
  assert.ok(epoch);
  await act(a, { action: "rotate" });
  assert.notEqual((await list(a)).code, code);
  assert.equal(await generation(b.id, a.id), epoch);
  await assert.rejects(act(c, { action: "request", code }), absent);
  assert.deepEqual((await list(a)).friends, [person(b)]);
  assert.deepEqual((await list(a)).incoming, []);
  assert.deepEqual((await list(b)).friends, [person(a)]);
});
function byId(a: { id: string }, b: { id: string }) {
  return a.id.localeCompare(b.id);
}

test("seat authority, closed applications, withdrawal and directional 24-hour ignore cooldown", async (t) => {
  const { list, act, a, b, c, db, tableId } = await setup(t);
  const seat = { action: "requestSeat", userId: b.id, tableId } as const;
  await assert.rejects(act(c, seat), absent);
  await assert.rejects(act(a, { ...seat, tableId: randomUUID() }), absent);
  await act(a, seat);
  assert.deepEqual((await list(b)).incoming, [person(a)]);
  await act(a, { action: "withdraw", userId: b.id });
  await act(b, { action: "settings", accepting: false });
  await act(b, { action: "rotate" });
  const target = await list(b);
  assert.equal(target.accepting, false);
  await assert.rejects(act(a, seat), absent);
  const byCode = { action: "request", code: target.code } as const;
  await assert.rejects(act(a, byCode), absent);
  await act(b, { action: "settings", accepting: true });
  await act(a, byCode);
  await act(b, { action: "ignore", userId: a.id });
  assert.deepEqual((await list(a)).outgoing, []);
  await assert.rejects(act(a, seat), limited);
  await assert.rejects(act(a, byCode), limited);
  await act(b, { action: "request", code: (await list(a)).code });
  await act(b, { action: "withdraw", userId: a.id });
  await assert.rejects(act(a, byCode), limited);
  const rows = db.collection("socialFriends");
  const row = await rows.findOne();
  assert.ok(row && +row.cooldowns[0].until > Date.now() + 23 * 3_600_000);
  await rows.updateOne({}, { $set: { "cooldowns.0.until": new Date(0) } });
  await act(a, seat);
  assert.deepEqual((await list(b)).incoming, [person(a)]);
});

test("crossed requests and concurrent accepts create only one generation", async (t) => {
  const { list, act, generation, a, b, db } = await setup(t);
  const [left, right] = await Promise.all([list(a), list(b)]);
  const results = await Promise.allSettled([
    act(a, { action: "request", code: right.code }),
    act(b, { action: "request", code: left.code }),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(await db.collection("socialFriends").countDocuments(), 1);
  assert.equal(await generation(a.id, b.id), null);
  const [sender, recipient] = results[0].status === "fulfilled" ? [a, b] : [b, a];
  const accepted = await Promise.allSettled(
    Array.from({ length: 6 }, () => act(recipient, { action: "accept", userId: sender.id })),
  );
  assert.equal(accepted.filter((r) => r.status === "fulfilled").length, 1);
  assert.ok(await generation(a.id, b.id));
  assert.equal(await generation(a.id, b.id), await generation(b.id, a.id));
});

test("remove freezes first, failed revocation can retry after restart and old invitations remain invalid", async (t) => {
  const { list, act, generation, a, b, db, options, revoked } = await setup(t);
  const request = { action: "request", code: (await list(b)).code } as const;
  const accept = { action: "accept", userId: a.id } as const;
  const remove = { action: "remove", userId: b.id } as const;
  await act(a, request);
  await act(b, accept);
  const old = await generation(a.id, b.id);
  assert.ok(old);
  const observed: unknown[] = [];
  const first = await createFriends(db, {
    ...options,
    revoke: async () => {
      observed.push(await generation(a.id, b.id));
      observed.push(await act(a, request).catch((e) => e.code));
      observed.push(await act(a, remove).catch((e) => e.code));
      throw new Error("interrupted");
    },
  });
  await assert.rejects(first.act(a, remove), conflict);
  assert.deepEqual(observed, [null, absent.code, conflict.code]);
  assert.equal(await generation(a.id, b.id), null);
  await assert.rejects(act(a, request), absent);
  const retry = await createFriends(db, options);
  await retry.act(a, remove);
  assert.deepEqual(revoked, [[a.id, b.id]]);
  await act(a, request);
  await act(b, accept);
  const current = await generation(a.id, b.id);
  assert.ok(current && current !== old);
});

test("a failed block stays private and frozen until the original actor retries", async (t) => {
  const { list, act, generation, a, b, db, options, notifications } = await setup(t);
  await act(a, { action: "request", code: (await list(b)).code });
  await act(b, { action: "accept", userId: a.id });
  const block = { action: "block", userId: b.id } as const;
  const failed = await createFriends(db, {
    ...options,
    revoke: async () => {
      throw new Error("interrupted");
    },
  });
  notifications.length = 0;
  await assert.rejects(failed.act(a, block), conflict);
  assert.equal(await generation(b.id, a.id), null);
  await assert.rejects(act(a, { action: "unblock", userId: b.id }), conflict);
  await assert.rejects(act(b, { action: "block", userId: a.id }), conflict);
  await act(a, block);
  assert.deepEqual(notifications, [[a.id]]);
  await act(a, { action: "unblock", userId: b.id });
  assert.equal(await generation(b.id, a.id), null);
});

test("blocking clears requests or friendships privately; independent unblocks never restore a relation", async (t) => {
  const { list, act, generation, a, b, c, notifications, revoked } = await setup(t);
  const request = { action: "request", code: (await list(b)).code } as const;
  await assert.rejects(act(c, { action: "block", userId: b.id }), absent);
  await act(a, request);
  await act(b, { action: "block", userId: a.id });
  assert.deepEqual(notifications.at(-1), [b.id]);
  assert.deepEqual((await list(b)).blocked, [person(a)]);
  assert.deepEqual((await list(a)).blocked, []);
  assert.deepEqual((await list(a)).outgoing, []);
  await assert.rejects(act(a, request), absent);
  await act(a, { action: "block", userId: b.id });
  await act(b, { action: "unblock", userId: a.id });
  await assert.rejects(act(a, request), absent);
  await act(a, { action: "unblock", userId: b.id });
  assert.deepEqual(notifications.at(-1), [a.id]);
  assert.deepEqual((await list(b)).incoming, []);
  await act(a, request);
  await act(b, { action: "accept", userId: a.id });
  await act(a, { action: "block", userId: b.id });
  assert.deepEqual(revoked.at(-1), [a.id, b.id]);
  assert.equal(await generation(a.id, b.id), null);
  await act(a, { action: "unblock", userId: b.id });
  assert.deepEqual((await list(b)).friends, []);
  assert.equal(await generation(b.id, a.id), null);
});

test("rolling request budget is shared by code and seat attempts across instances", async (t) => {
  const { act, db, options, a, b, tableId } = await setup(t);
  const other = await createFriends(db, options);
  const results = await Promise.allSettled(
    Array.from({ length: 16 }, (_, i) =>
      i % 2
        ? act(a, { action: "request", code: "F-AAAA-AAAA" })
        : other.act(a, { action: "requestSeat", tableId, userId: randomUUID() }),
    ),
  );
  const errors = results.map((r) => r.status === "rejected" && r.reason.code);
  assert.equal(errors.filter((code) => code === absent.code).length, 10);
  assert.equal(errors.filter((code) => code === limited.code).length, 6);
  await db.collection("socialLimits").updateOne({}, { $set: { "times.0": new Date(0) } });
  await act(a, { action: "requestSeat", tableId, userId: b.id });
  await assert.rejects(other.act(a, { action: "requestSeat", tableId, userId: b.id }), limited);
  await act(b, { action: "accept", userId: a.id });
});
