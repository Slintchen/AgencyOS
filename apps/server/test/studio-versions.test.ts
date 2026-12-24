import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import diceChat from "../../../examples/modules/dice-chat/index.js";
import { buildApp } from "../src/app.js";

test("STU-03: page through an author's frozen releases, including pre-1.36 editions", async (t) => {
  const dbName = "triangle_studio_versions_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({
    dbName,
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    installed: [diceChat],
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
  const account = async (displayName: string) => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { displayName, email: randomUUID() + "@studio.test", password: "test-publications" },
    });
    assert.equal(response.statusCode, 201);
    return response.json().data;
  };
  const author = await account("作者");
  const other = await account("另一位作者");
  const module = "dice-chat";
  const list = async (query: string, status = 200, token = author.token) => {
    const r = await app.inject({
      url: "/api/v1/scenario-studio/releases?" + query,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    assert.equal(r.statusCode, status, r.body.slice(0, 250));
    if (status === 200) assert.equal(r.headers["cache-control"], "private, no-store");
    return r.json().data ?? r.json().error;
  };
  // Seed an upgrade fixture: old publications have no timestamp, and concurrent releases
  // can have the same timestamp AND revision even though they belong to different drafts.
  const old = randomUUID(),
    modern = randomUUID(),
    twin = randomUUID();
  const sameTime = new Date("2026-09-01T09:00:00Z");
  const edition = (draftId: string, revision: number, publishedAt?: Date) => ({
    _id: randomUUID() as string,
    draftId,
    revision,
    ownerId: author.user.id as string,
    module,
    title: "同名稿",
    chapters: [{ id: randomUUID(), title: "开场", text: "开门", hostNotes: "秘密" }],
    ...(publishedAt ? { publishedAt } : {}),
  });
  const ties = [edition(modern, 2, sameTime), edition(twin, 2, sameTime)].sort((a, b) =>
    b._id.localeCompare(a._id),
  );
  const legacy = [edition(old, 3), edition(old, 2), edition(old, 1)];
  const expected = [...ties, edition(modern, 1, sameTime), ...legacy];
  const foreign = { ...edition(randomUUID(), 1, sameTime), ownerId: other.user.id };
  await db
    .collection<(typeof expected)[number]>("scenarioReleases")
    .insertMany([...expected, foreign, { ...edition(randomUUID(), 5, sameTime), module: "other" }]);
  const all = `module=${module}`;
  let query = all + "&limit=1";
  for (const [index, entry] of expected.entries()) {
    const { items, nextBefore } = await list(query);
    assert.equal(items.length, 1);
    assert.equal(items[0].id, entry._id);
    assert.equal(items[0].publishedAt, entry.publishedAt?.toISOString());
    assert.equal(nextBefore, index + 1 < expected.length ? entry._id : undefined);
    query = `${all}&limit=1&before=${nextBefore}`;
  }
  assert.deepEqual(
    (await list(`${all}&draftId=${old}`)).items.map((r: { revision: number }) => r.revision),
    [3, 2, 1],
  );
  for (const suffix of [
    `before=${foreign._id}`,
    `before=${ties[0]._id}&draftId=${old}`,
    `before=${randomUUID()}`,
  ])
    assert.equal((await list(`${all}&${suffix}`, 404)).code, "STUDIO_NOT_FOUND");
  assert.deepEqual(await list(`${all}&draftId=${old}`, 200, other.token), { items: [] });
  for (const bad of [
    "",
    "module=",
    ...["limit=51", "limit=0", "limit=2.5", "before=x", "draftId=x", "ownerId=x", "module=ta"].map(
      (s) => `${all}&${s}`,
    ),
  ])
    assert.equal((await list(bad, 400)).code, "VALIDATION_ERROR");
  assert.equal((await list("module=ta", 409)).code, "STUDIO_MODULE");
  await list(all, 401, "");
});
