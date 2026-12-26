import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { buildApp } from "../src/app.js";
import type { Card, Scenario } from "../src/coc7/api.js";
import { finishSnapshot, sealScenario } from "../src/coc7/snapshot.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";
import { moduleStorage } from "../src/platform/storage.js";

type Who = { token: string; user: { id: string } };
test("CoC7：结团冻结本桌理智、成长与私聊受众", { timeout: 120000 }, async (t) => {
  const dbName = "triangle_snapshot_progress_" + randomUUID().replaceAll("-", "");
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
  const storage = moduleStorage(db, { id: "coc7" });
  const cards = db.collection<Card>("coc7Characters");
  const scenarios = db.collection<Scenario>("coc7Scenarios");
  const req = (method: "POST" | "GET" | "PATCH", path: string, who?: Who, payload?: object) =>
    app.inject({
      method,
      url: "/api/v1" + path,
      headers: who ? { authorization: "Bearer " + who.token } : {},
      ...(payload === undefined ? {} : { payload }),
    });
  const data = (r: Awaited<ReturnType<typeof req>>, status = 200) => {
    assert.equal(r.statusCode, status, r.body);
    return r.json().data;
  };
  const post = async (path: string, who: Who, body?: object, status = 200) =>
    data(await req("POST", path, who, body), status);
  const password = "Snapshot-test-3897!";
  const passwordHash = await hashPassword(password);
  async function account(displayName: string, role: UserDoc["role"]): Promise<Who> {
    const email = randomUUID() + "@snapshot.test";
    await db.collection<UserDoc>("users").insertOne({
      _id: randomUUID(),
      email,
      displayName,
      role,
      passwordHash,
      createdAt: new Date(),
    });
    return data(await req("POST", "/auth/login", undefined, { email, password }));
  }
  const kp = await account("甲桌守密人", "gm"),
    observer = await account("乙桌守密人", "gm"),
    first = await account("甲调查员", "player"),
    second = await account("乙调查员", "player");
  async function createCard(who: Who, name: string) {
    const batch = await post("/coc7/generation-batches", who, undefined, 201);
    return post(
      "/coc7/characters",
      who,
      {
        batchId: batch.id,
        method: "random",
        choice: 0,
        profile: { name, age: 25, occupationId: "occ-2" },
      },
      201,
    );
  }
  const a = await createCard(first, "调查员一"),
    b = await createCard(second, "调查员二");
  async function start(keeper: Who, title: string): Promise<string> {
    const { id } = await post("/coc7/scenarios", keeper, { title, capacity: 2 }, 201);
    const path = `/coc7/scenarios/${id}`;
    for (const [who, card] of [
      [first, a],
      [second, b],
    ] as const) {
      await post(path + "/join", who, { characterId: card.id });
      await post(`${path}/reviews/${who.user.id}`, keeper, {
        characterId: card.id,
        cardVersion: card.version,
        decision: "approved",
      });
    }
    await post(path + "/start", keeper);
    return id;
  }
  const id = await start(kp, "旧宅"),
    other = await start(observer, "山谷");
  const path = `/coc7/scenarios/${id}`;
  const get = async (suffix: string, who: Who) => data(await req("GET", path + suffix, who));
  const archive = async (who: Who) => {
    const r = await req("GET", path + "/archive", who);
    assert.equal(r.statusCode, 200);
    return strFromU8(unzipSync(r.rawPayload)["index.html"]);
  };
  const transcript = async (who: Who) => {
    const r = await req("GET", path + "/export", who);
    assert.equal(r.statusCode, 200);
    assert.match(r.body, /旧宅/);
    return r.body;
  };
  const live = async () => (await cards.findOne({ _id: a.id }))!;
  const scenario = async () => (await scenarios.findOne({ _id: id }))!;
  const madness = async (sid: string, keeper: Who, cid: string, condition: string, text: string) =>
    post(`/coc7/scenarios/${sid}/characters/${cid}/madness`, keeper, {
      operationId: randomUUID(),
      version: (await cards.findOne({ _id: cid }))!.version,
      mode: "temporary_active",
      conditions: [condition],
      audience: "whisper",
      text,
      reason: "不得归档的私密原因",
    });
  await madness(other, observer, a.id, "乙桌独有病症", "乙桌独有指令");
  await madness(id, kp, a.id, "深海恐惧", "甲的指令<script>hidden()</script>");
  await madness(id, kp, b.id, "飞行恐惧", "乙的指令");
  const markId = randomUUID();
  for (const [keeper, scenarioId, skillId, operationId] of [
    [observer, other, "right-17", randomUUID()],
    [kp, id, "right-18", markId],
  ] as const) {
    data(
      await req("PATCH", `/coc7/characters/${a.id}/experience-marks`, keeper, {
        operationId,
        version: (await live()).version,
        scenarioId,
        skillId,
        action: "add",
      }),
    );
  }

  await t.test("进行中 ZIP 和文本不收录私聊", async () => {
    for (const who of [kp, first]) {
      assert.doesNotMatch(await archive(who), /的指令|私密原因/);
      assert.doesNotMatch(await transcript(who), /的指令|私密原因/);
    }
  });

  await t.test("取快照期间新日预约变化则放弃草稿，只撤本次屏障", async (t) => {
    const read = scenarios.findOne.bind(scenarios);
    const collection = storage.collection.bind(storage);
    t.mock.method(storage, "collection", (name: string) =>
      name === "coc7Scenarios" ? scenarios : collection(name),
    );
    t.mock.method(
      scenarios,
      "findOne",
      async () => {
        const current = await read({ _id: id });
        await scenarios.updateOne(
          { _id: id },
          { $set: { _dayTransition: { operationId: randomUUID(), day: 2 } } },
        );
        return current;
      },
      { times: 1 },
    );
    assert.equal((await sealScenario(storage, id, kp.user.id)).kind, "pending");
    const current = await scenario();
    assert.equal(current.status, "active");
    assert.equal(current._snapshot, undefined);
    assert.ok(current._dayTransition);
    assert.deepEqual(
      (await live()).editLocks?.map((l) => l.phase),
      ["active", "active"],
    );
  });

  await t.test("封存恢复本桌已写入的待投递私聊，不投递其他桌消息，不复制内部来源", async () => {
    const queued = (scenarioId: string, content: string) => ({
      _id: randomUUID(),
      scenarioId,
      userId: kp.user.id,
      senderId: kp.user.id,
      recipientId: first.user.id,
      author: "守密人",
      recipientName: "调查员一",
      authorRole: "gm" as const,
      kind: "system" as const,
      content,
      createdAt: new Date(),
      _delivery: "whisper",
    });
    const here = queued(id, "封存补送"),
      there = queued(other, "他桌待发");
    await cards.updateOne({ _id: a.id }, { $push: { _pendingMessages: { $each: [here, there] } } });
    await post(path + "/end", kp);
    const closed = await scenario();
    assert.equal(closed.status, "completed");
    assert.equal(closed._dayTransition, undefined);
    assert.equal(closed._snapshot?.pending, undefined);
    const frozen = closed._snapshot!.cards.find((c) => c.id === a.id)!;
    assert.deepEqual(frozen._sanitySnapshot?.conditions, ["深海恐惧"]);
    assert.deepEqual(
      frozen._experienceSnapshot?.marks.map((mark) => mark.skillId),
      ["right-18"],
    );
    assert.doesNotMatch(
      JSON.stringify(closed._snapshot),
      /乙桌独有|私密原因|的指令|sourceId|_pendingMessages|enrollmentLocks/,
    );
    assert.ok(!JSON.stringify(closed._snapshot).includes(markId));
    const card = await live();
    assert.deepEqual(
      card._pendingMessages?.map((m) => m._id),
      [there._id],
    );
    assert.deepEqual(
      card.editLocks?.map((l) => l.scenarioId),
      [other],
    );
    assert.deepEqual(
      card.enrollmentLocks?.map((l) => l.scenarioId),
      [other],
    );
    assert.equal(await db.collection("coc7Messages").countDocuments({ content: here.content }), 0);
    assert.equal(await db.collection("coc7Whispers").countDocuments({ content: here.content }), 1);
  });

  await t.test("结团 ZIP 与文本按既有身份收录私聊，HTML 转义且不含私密原因", async () => {
    for (const who of [kp, first, second]) {
      const html = await archive(who);
      assert.doesNotMatch(html, /<script>/);
      if (who !== second) assert.match(html, /&lt;script&gt;hidden\(\)&lt;\/script&gt;/);
      for (const body of [html, await transcript(who)]) {
        assert.equal(body.includes("甲的指令"), who !== second);
        assert.equal(body.includes("封存补送"), who !== second);
        assert.equal(body.includes("乙的指令"), who !== first);
        assert.doesNotMatch(body, /乙桌独有|私密原因|_sanitySnapshot|_experienceSnapshot/);
      }
    }
  });

  await t.test("重放收尾和他桌改卡不改变历史，旁观 GM 不读摘要，玩家只读本人", async () => {
    const closed = await scenario();
    await cards.updateOne(
      { _id: a.id },
      {
        $set: { "profile.name": "改名后的活卡", [`_sanity.${id}.conditions`]: ["活卡改写"] },
        $unset: { [`_experience.${id}`]: "" },
        $inc: { version: 1 },
      },
    );
    await finishSnapshot(storage, {
      ...closed,
      _snapshot: { ...closed._snapshot!, pending: true },
    });
    assert.deepEqual((await scenario())._snapshot, closed._snapshot);
    assert.equal(
      await db
        .collection("coc7Messages")
        .countDocuments({ scenarioId: id, content: "本次调查已结束。记录封存。" }),
      1,
    );
    assert.deepEqual(
      (await live()).enrollmentLocks?.map((l) => l.scenarioId),
      [other],
    );
    for (const suffix of ["/sanity", "/experience"]) {
      assert.equal((await req("GET", path + suffix, observer)).statusCode, 403);
      for (const who of [kp, first, second]) {
        const rows = (await get(suffix, who)).cards;
        const ids = rows.map(
          (row: { characterId?: string; cardId?: string }) => row.characterId ?? row.cardId,
        );
        assert.ok(ids.every((cid: string) => who === kp || cid === (who === first ? a.id : b.id)));
        assert.doesNotMatch(JSON.stringify(rows), /活卡|乙桌独有|私密原因|sourceId|sourceLosses/);
        if (who === second) continue;
        const row = rows[ids.indexOf(a.id)];
        if (suffix === "/sanity") assert.deepEqual(row.conditions, ["深海恐惧"]);
        else
          assert.ok(
            row.skills.some(
              (s: { skillId: string; marked: boolean }) => s.skillId === "right-18" && s.marked,
            ),
          );
      }
    }
    const refused = await req("GET", path + "/room", observer);
    assert.equal(refused.statusCode, 403);
    assert.equal(refused.json().error.code, "COC_ROOM");
    for (const who of [kp, first]) {
      const room = await get("/room", who);
      assert.equal(room.scenario.snapshotStatus, "frozen");
      assert.doesNotMatch(
        JSON.stringify(room),
        /活卡|深海恐惧|_sanitySnapshot|_experienceSnapshot/,
      );
    }
  });

  await t.test("旧快照缺摘要时不从活卡回填", async () => {
    await scenarios.updateOne(
      { _id: id },
      {
        $unset: {
          "_snapshot.cards.$[c]._sanitySnapshot": "",
          "_snapshot.cards.$[c]._experienceSnapshot": "",
        },
      },
      { arrayFilters: [{ "c.id": a.id }] },
    );
    for (const suffix of ["/sanity", "/experience"]) {
      assert.deepEqual((await get(suffix, first)).cards, []);
    }
    const room = await get("/room", first);
    assert.equal(room.characters[0].profile.name, "调查员一");
    assert.doesNotMatch(JSON.stringify(room), /活卡|深海恐惧|乙桌独有/);
  });
});
