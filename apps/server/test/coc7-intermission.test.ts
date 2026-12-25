import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildApp } from "../src/app.js";
import type { ExperienceView } from "../src/coc7/experience-schema.js";
import type { BatchView } from "../src/coc7/intermission-schema.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";

type Who = { token: string; user: { id: string } };

test("CoC7 幕间批次", { timeout: 120000 }, async (t) => {
  const dbName = "triangle_intermission_" + randomUUID().replaceAll("-", "");
  const options = {
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName,
    logger: false,
  };
  let { app, db } = await buildApp(options);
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
    who?: Who,
    payload?: object,
    status = 200,
    method: "GET" | "POST" | "PATCH" = payload ? "POST" : "GET",
  ) => {
    const r = await app.inject({
      method,
      url: "/api/v1" + path,
      headers: who ? { authorization: "Bearer " + who.token } : {},
      ...(payload ? { payload } : {}),
    });
    assert.equal(r.statusCode, status, r.body);
    return status >= 400 ? r.json().error.code : r.json().data;
  };
  const password = "Intermission-97531!";
  const passwordHash = await hashPassword(password);
  async function account(displayName: string, role: UserDoc["role"]): Promise<Who> {
    const email = randomUUID() + "@intermission.test";
    await db.collection<UserDoc>("users").insertOne({
      _id: randomUUID(),
      displayName,
      email,
      role,
      passwordHash,
      createdAt: new Date(),
    });
    return request("/auth/login", undefined, { email, password });
  }
  const kp = await account("甲桌 KP", "gm"),
    observer = await account("乙桌 KP", "gm");
  const players: Who[] = [];
  const ids: string[] = [];
  for (const name of ["甲", "乙", "丙", "丁"]) {
    const player = await account(name, "player");
    players.push(player);
    const batch = await request("/coc7/generation-batches", player, {}, 201);
    const card = await request(
      "/coc7/characters",
      player,
      {
        batchId: batch.id,
        method: "random",
        choice: 0,
        profile: { name: "调查员" + name, age: 25, occupationId: "occ-2" },
      },
      201,
    );
    ids.push(card.id);
  }
  async function open(host: Who, capacity: number) {
    const { id } = await request("/coc7/scenarios", host, { title: "跨桌推进", capacity }, 201);
    const path = "/coc7/scenarios/" + id;
    for (const [index, player] of players.slice(0, capacity).entries()) {
      const characterId = ids[index];
      await request(path + "/join", player, { characterId });
      await request(path + "/reviews/" + player.user.id, host, {
        characterId,
        cardVersion: 0,
        decision: "approved",
      });
    }
    await request(path + "/start", host, {});
    return { id, path };
  }
  const first = await open(kp, 4),
    other = await open(observer, 1);
  const list = first.path + "/intermission",
    day = first.path + "/sanity/new-day";
  const room = async () =>
    (await request(first.path + "/room", kp)).characters as { id: string; version: number }[];
  async function targets() {
    const live = await room();
    return ids.map((characterId) => ({
      characterId,
      version: live.find((c) => c.id === characterId)!.version,
    }));
  }
  const command = { operationId: randomUUID(), gameDay: 1, cards: await targets() };
  const interrupt = async (url: string, body: { operationId: string }) => {
    // Fail only the parent progress write following card 2's successful CAS. No
    // mocks of the route or the storage driver: the sheets really commit first.
    const collection = "coc7Intermissions";
    await db.command({
      collMod: collection,
      validator: {
        $or: [{ _id: { $ne: body.operationId } }, { "cards.1.status": { $ne: "done" } }],
      },
    });
    try {
      await request(url, kp, body, 500);
    } finally {
      await db.command({ collMod: collection, validator: {} });
    }
    await app.close();
    ({ app, db } = await buildApp(options));
  };
  await t.test("仅当前 KP 可读写，拒绝漏卡、复选和额外字段", async () => {
    for (const user of [observer, players[0]]) {
      await request(list, user, undefined, 403);
      await request(day, user, command, 403);
    }
    for (const cards of [command.cards.slice(1), [...command.cards.slice(1), command.cards[1]]]) {
      assert.equal(await request(day, kp, { ...command, cards }, 400), "COC_BATCH_TARGETS");
    }
    assert.deepEqual(await request(list, kp), { gameDay: 1, items: [] });
  });
  await t.test("同号并发只推进一次，新日仅影响本桌；异参、异桌、旧日重用不生效", async () => {
    const [a, b]: BatchView[] = await Promise.all([
      request(day, kp, command),
      request(day, kp, command),
    ]);
    assert.deepEqual(a, b);
    assert.equal(a.day, 2);
    assert.ok(a.complete && a.cards.every((c) => c.status === "done"));
    assert.deepEqual(await request(list, kp), { gameDay: 2, items: [] });
    assert.deepEqual(await request(other.path + "/intermission", observer), {
      gameDay: 1,
      items: [],
    });
    assert.deepEqual(
      (await targets()).map((c) => c.version),
      [1, 1, 1, 1],
    );
    assert.equal(await request(day, kp, { ...command, gameDay: 2 }, 409), "COC_OPERATION_CONFLICT");
    assert.equal(
      await request(
        other.path + "/sanity/new-day",
        observer,
        { ...command, cards: [command.cards[0]] },
        409,
      ),
      "COC_OPERATION_CONFLICT",
    );
    assert.equal(
      await request(day, kp, { ...command, operationId: randomUUID() }, 409),
      "COC_STALE",
    );
  });
  await t.test(
    "四卡新日中断：重启补记已提交子卡，冲突须明确续办；另一桌及后续日损不被重放清零",
    async () => {
      const sanity = async (at = first, host = kp) =>
        (await request(at.path + "/sanity", host)).cards as {
          characterId: string;
          version: number;
          dayLoss: number;
          gameDay: number;
          dayStartSan: number;
          history: { gameDay: number; dayLoss: number }[];
        }[];
      const adjust = async (at: typeof first, host: Who, index: number, dayLoss: number) => {
        const card = (await targets())[index];
        await request(at.path + "/characters/" + card.characterId + "/madness", host, {
          operationId: randomUUID(),
          version: card.version,
          dayLoss,
        });
      };
      await adjust(other, observer, 0, 7);
      await adjust(first, kp, 0, 3);
      const cards = await targets();
      cards[2].version--;
      const body = { operationId: randomUUID(), gameDay: 2, cards };
      await interrupt(day, body);
      const current = await request(list, kp);
      assert.equal(current.gameDay, 2);
      assert.equal(current.items.length, 1);
      assert.deepEqual(
        current.items[0].cards.map((c: BatchView["cards"][number]) => c.status),
        ["done", "pending", "conflict", "pending"],
      );
      assert.equal(
        await request(day, kp, { ...body, operationId: randomUUID() }, 409),
        "COC_DAY_BUSY",
      );
      const before = await targets();
      assert.equal(before[1].version, cards[1].version + 1);
      assert.equal(before[3].version, cards[3].version);
      const partial: BatchView = await request(day, kp, body);
      assert.deepEqual(
        partial.cards.map((c) => c.status),
        ["done", "done", "conflict", "done"],
      );
      assert.equal(partial.complete, false);
      const resume = { operationId: randomUUID(), resumeOf: body.operationId, cards: [before[2]] };
      const completed: BatchView = await request(day, kp, resume);
      assert.ok(completed.complete && completed.cards.every((c) => c.status === "done"));
      assert.equal(completed.day, 3);
      assert.deepEqual(
        (await targets()).map((c) => c.version),
        before.map((c, i) => c.version + Number(i >= 2)),
      );
      assert.equal(await request(day, kp, { ...resume, cards: [] }, 409), "COC_OPERATION_CONFLICT");
      await adjust(first, kp, 0, 5);
      assert.deepEqual(await request(day, kp, resume), completed);
      assert.deepEqual(await request(day, kp, body), completed);
      const own = (await sanity()).find((c) => c.characterId === ids[0])!;
      assert.equal(own.gameDay, 3);
      assert.equal(own.dayLoss, 5);
      assert.equal(own.history.find((h) => h.gameDay === 2)?.dayLoss, 3);
      const second = (await sanity(other, observer))[0];
      assert.equal(second.gameDay, 1);
      assert.equal(second.dayLoss, 7);
      assert.deepEqual(await request(list, kp), { gameDay: 3, items: [] });
    },
  );
  const growth = list + "/growth";
  const experience = async (): Promise<ExperienceView[]> =>
    (await request(first.path + "/experience", kp)).cards;
  const mark = async (index: number, skillId: string) => {
    const { characterId, version } = (await targets())[index];
    const operationId = randomUUID();
    await request(
      `/coc7/characters/${characterId}/experience-marks`,
      kp,
      {
        scenarioId: first.id,
        version,
        operationId,
        action: "add",
        skillId,
      },
      200,
      "PATCH",
    );
    return "manual:" + operationId;
  };
  await t.test("四卡成长中断后续办：不重掷、不重发或吞掉冻结后新增来源", async () => {
    const [one, two] = (await experience())[0].skills.map((s) => s.skillId);
    for (const i of ids.keys()) await mark(i, one);
    await mark(0, two);
    const cards = (await targets()).map((c, i) => ({
      ...c,
      skillIds: i === 0 ? [one, two] : [one],
    }));
    cards[2].version--;
    const body = { operationId: randomUUID(), cards };
    const reports = async (user: Who, peer?: Who) => {
      const path = peer ? `/whispers/${peer.user.id}/messages` : "/messages";
      const data = await request(first.path + path, user);
      return (data.items as { id: string; content: string }[]).filter((m) =>
        m.content.includes("幕间成长检定"),
      );
    };
    const logs = async () => (await Promise.all(players.map((p) => reports(kp, p)))).flat();
    await request(growth, kp, { ...body, cards: [{ ...cards[0], skillIds: [one, one] }] }, 400);
    await request(growth, players[0], body, 403);
    await interrupt(growth, body);
    assert.deepEqual(await reports(players[2]), []);
    assert.deepEqual(await reports(players[2], kp), []);
    assert.deepEqual(await reports(players[2], players[0]), []);
    const interrupted = await logs();
    assert.equal(interrupted.length, 3);
    const pending: BatchView = (await request(list, kp)).items[0];
    assert.deepEqual(
      pending.cards.map((c) => c.status),
      ["done", "pending", "conflict", "pending"],
    );
    assert.doesNotMatch(JSON.stringify(pending), /sourceIds|manual:|ownerId|requests/);
    const extra = await mark(2, one);
    const retried: BatchView = await request(growth, kp, {
      operationId: randomUUID(),
      resumeOf: body.operationId,
      cards: [],
    });
    assert.deepEqual(
      retried.cards.map((c) => c.status),
      ["done", "done", "conflict", "done"],
    );
    assert.deepEqual(retried.cards[0].results, pending.cards[0].results);
    assert.equal((await logs()).length, 4);
    const resume = {
      operationId: randomUUID(),
      resumeOf: body.operationId,
      cards: [(await targets())[2]],
    };
    const [a, b]: BatchView[] = await Promise.all([
      request(growth, kp, resume),
      request(growth, kp, resume),
    ]);
    assert.deepEqual(a, b);
    assert.ok(a.complete && a.cards.every((c) => c.status === "done"));
    assert.equal(a.cards[0].results?.length, 2);
    assert.deepEqual(await request(growth, kp, body), a);
    const after = await targets();
    const repeat: BatchView = await request(growth, kp, {
      operationId: randomUUID(),
      cards: after.map((c) => ({ ...c, skillIds: [one] })),
    });
    assert.ok(repeat.complete && repeat.cards.every((c) => c.status === "skipped"));
    assert.deepEqual(await targets(), after);
    const all = await logs();
    assert.equal(all.length, 5);
    assert.deepEqual(all.slice(0, 3), interrupted);
    assert.deepEqual(await reports(kp), []);
    assert.deepEqual(await reports(players[2]), []);
    const received = await Promise.all(players.map((p) => reports(p, kp)));
    assert.deepEqual(
      received.map((messages) => messages.length),
      [2, 1, 1, 1],
    );
    assert.deepEqual(
      received.flat().map((m) => m.id),
      all.map((m) => m.id),
    );
    const selected = (await experience())
      .find((c) => c.cardId === ids[2])!
      .skills.find((s) => s.skillId === one)!;
    assert.ok(selected.settled);
    assert.deepEqual(
      selected.sources.map((s) => s.sourceId),
      [extra],
    );
  });
  await t.test("手动放弃冲突卡只终止该项，不清标；重试不得换技能或换版本", async () => {
    const skillId = (await experience())[0].skills[2].skillId;
    await mark(0, skillId);
    const [card] = await targets();
    const body = {
      operationId: randomUUID(),
      cards: [{ ...card, version: 0, skillIds: [skillId] }],
    };
    const batch: BatchView = await request(growth, kp, body);
    assert.equal(batch.cards[0].status, "conflict");
    assert.equal(
      await request(growth, kp, { ...body, cards: [{ ...card, skillIds: [skillId] }] }, 409),
      "COC_OPERATION_CONFLICT",
    );
    const resume = {
      operationId: randomUUID(),
      resumeOf: body.operationId,
      cards: [{ ...card, skip: true }],
    };
    const skipped: BatchView = await request(growth, kp, resume);
    assert.ok(skipped.complete && skipped.cards[0].status === "skipped");
    assert.deepEqual(await request(growth, kp, body), skipped);
    assert.deepEqual((await targets())[0], card);
    assert.ok((await experience())[0].skills[2].marked);
    assert.deepEqual(await request(list, kp), { gameDay: 3, items: [] });
  });
  await t.test("新日未完成时可聊天、开战、结团，封存后禁止续办", async () => {
    const cards = await targets();
    cards[0].version--;
    const body = { operationId: randomUUID(), gameDay: 3, cards };
    const batch: BatchView = await request(day, kp, body);
    assert.equal(batch.complete, false);
    assert.equal(batch.cards[0].status, "conflict");
    const [card] = await targets();
    assert.equal(
      await request(
        first.path + "/characters/" + card.characterId + "/madness",
        kp,
        {
          operationId: randomUUID(),
          version: card.version,
          dayLoss: 4,
        },
        409,
      ),
      "COC_SANITY_CONFLICT",
    );
    await request(first.path + "/messages", players[0], { content: "不等日账，继续调查" }, 201);
    const { combat } = await request(first.path + "/combat/start", kp, {
      operationId: randomUUID(),
      mode: "manual",
      members: [
        { kind: "investigator", id: ids[0], side: "甲" },
        { kind: "investigator", id: ids[1], side: "乙" },
      ],
    });
    assert.equal(combat.status, "active");
    await request(first.path + "/combat/commands", kp, {
      operationId: randomUUID(),
      combatId: combat.combatId,
      version: combat.version,
      action: "end",
    });
    await request(first.path + "/end", kp, {});
    assert.equal(await request(list, kp, undefined, 409), "COC_ROOM_CLOSED");
    assert.equal(await request(day, kp, body, 409), "COC_ROOM_CLOSED");
    assert.equal(
      await request(
        day,
        kp,
        { operationId: randomUUID(), resumeOf: body.operationId, cards: [card] },
        409,
      ),
      "COC_ROOM_CLOSED",
    );
  });
});
