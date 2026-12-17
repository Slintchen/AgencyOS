import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { hashPassword, tokenHash } from "../src/platform/accounts.js";
test("公开离线快照：按账号和规则隔离，剔除秘密内容，并受会话期限约束", async () => {
  const ctx = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName: "triangle_offline_" + randomUUID().replaceAll("-", ""),
    logger: false,
    taOpenHeadquarters: true,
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
    const cocCardIds: string[] = [];
    for (const user of [p, other]) {
      const batch = (await request(user.token, "/coc7/generation-batches", "POST", {})).json().data;
      const created = await request(user.token, "/coc7/characters", "POST", {
        batchId: batch.id,
        method: "random",
        profile: { name: user.user.displayName, age: 25, occupationId: catalog.occupations[0].id },
      });
      assert.equal(created.statusCode, 201, created.body);
      cocCardIds.push(created.json().data.id);
    }
    await request(gm.token, "/coc7/scenarios", "POST", {
      title: "快照剧本",
      summary: "公开简介",
      keeperNotes: "SECRET_KEEPER_NOTES",
      capacity: 4,
      startMode: "when_full",
    });
    const expiresAt = new Date(Date.now() + 3_600_000);
    await ctx.db
      .collection("sessions")
      .updateOne({ _id: tokenHash(p.token) }, { $set: { expiresAt } });
    const resource = (snapshot: { resources: { path: string; value: any }[] }, path: string) =>
      snapshot.resources.find((entry) => entry.path === path)?.value;
    const data = async (token: string, path: string) => {
      const res = await request(token, path);
      assert.equal(res.statusCode, 200, res.body);
      return res.json().data;
    };
    const missions = ["published", "active", "active"].map((status, i) => ({
      _id: randomUUID(),
      branchId: "hq",
      code: "SNAPSHOT-" + i,
      name: "快照任务 " + i,
      type: "retrieval",
      status,
      participantIds: i === 0 ? [] : [i === 1 ? p.user.id : other.user.id],
      scheduledAt: new Date().toISOString(),
      createdAt: new Date(Date.now() + i),
      summary: "公开简报",
      capacity: 2,
      roomId: i === 0 ? null : randomUUID(),
      gmNotes: "SECRET_GM_MISSION",
      reportData: { [other.user.id]: { narrative: "SECRET_REPORT" } },
    }));
    // The fixture is inserted after the HQ migration. A published mission in
    // another company must stay out of both player and GM headquarters snapshots.
    await ctx.db.collection("missions").insertMany([
      ...missions,
      { ...missions[0], _id: randomUUID(), branchId: randomUUID() },
    ]);
    await ctx.db.collection("coc7Characters").updateOne(
      { _id: cocCardIds[0] },
      {
        $set: {
          ammunition: { "1": { key: "existing-weapon", rounds: 3, reserve: 9, jammed: false } },
          combatStatus: { condition: "normal", major: false },
          resourceHistory: [
            {
              at: new Date(),
              actorId: keeperId,
              actorName: "KP",
              reason: "复核",
              before: { hp: 10, mp: 5, san: 40, luck: 30 },
              after: { hp: 10, mp: 5, san: 41, luck: 30 },
            },
          ],
        },
      },
    );
    const onlineTa = await data(p.token, "/characters/me");
    const onlineCoc = await data(p.token, "/coc7/characters");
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
    assert.equal(s.expiresAt, expiresAt.toISOString());
    assert.deepEqual(resource(s, "/coc7/characters"), onlineCoc);
    assert.equal(onlineCoc.length, 1);
    const [brief] = resource(s, "/coc7/scenarios");
    assert.deepEqual(brief.participants, []);
    assert.equal(brief.canStart, false);
    assert.ok(!reply.body.includes("SECRET_KEEPER_NOTES"));
    for (const r of s.resources)
      assert.ok(!/whispers|npcs|music|archives|documents|media/.test(r.path));
    const gmSnapshot = (await request(gm.token, "/offline/snapshot?module=coc7")).json().data;
    assert.equal(
      gmSnapshot.resources.find((r: any) => r.path === "/coc7/characters").value.length,
      2,
    );
    assert.ok(!JSON.stringify(gmSnapshot).includes("SECRET_KEEPER_NOTES"));
    const ta = await data(p.token, "/offline/snapshot?module=ta");
    assert.deepEqual(resource(ta, "/characters/me"), onlineTa);
    assert.ok(!JSON.stringify(ta.resources.map((r: any) => r.path)).includes("coc7"));
    const playerMissions = resource(ta, "/missions");
    assert.deepEqual(
      playerMissions.map((m: any) => [m.id, m.joined]),
      [
        [missions[1]._id, true],
        [missions[0]._id, false],
      ],
    );
    const gmMissions = resource(await data(gm.token, "/offline/snapshot?module=ta"), "/missions");
    assert.deepEqual(
      gmMissions.map((m: any) => m.id),
      missions.map((m) => m._id).reverse(),
    );
    assert.doesNotMatch(
      JSON.stringify(gmMissions),
      /SECRET_GM_MISSION|SECRET_REPORT|participantIds/,
    );

    // Future additions to the online card cannot become persistable without allowlist review.
    await ctx.db.collection("characters").updateOne(
      { _id: onlineTa.id },
      {
        $set: {
          futureOnlineField: "NEW_TA_ONLINE",
          ["qualities." + Object.keys(onlineTa.qualities)[0] + ".futureField"]: "NEW_TA_NESTED",
        },
      },
    );
    await ctx.db.collection("coc7Characters").updateOne(
      { _id: cocCardIds[0] },
      {
        $set: {
          futureOnlineField: "NEW_COC_ONLINE",
          "profile.futureField": "NEW_COC_PROFILE",
          "ammunition.1.futureField": "NEW_COC_AMMUNITION",
          "resourceHistory.0.after.futureField": "NEW_COC_RESOURCE_HISTORY",
        },
      },
    );
    assert.deepEqual(
      resource(await data(p.token, "/offline/snapshot?module=ta"), "/characters/me"),
      onlineTa,
    );
    assert.deepEqual(
      resource(await data(p.token, "/offline/snapshot?module=coc7"), "/coc7/characters"),
      onlineCoc,
    );
    for (const [module, path] of [
      ["ta", "/gm/characters"],
      ["coc7", "/coc7/characters"],
    ]) {
      const cards = resource(await data(gm.token, "/offline/snapshot?module=" + module), path);
      assert.equal(cards.length, 2);
      assert.doesNotMatch(JSON.stringify(cards), /NEW_TA_|NEW_COC_/);
    }
    await request(p.token, "/auth/logout", "POST", {});
    assert.equal((await request(p.token, "/offline/snapshot?module=coc7")).statusCode, 401);
  } finally {
    await ctx.db.dropDatabase();
    await ctx.app.close();
  }
});
