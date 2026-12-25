import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildApp } from "../src/app.js";
import type { Card, Message, Scenario } from "../src/coc7/api.js";
import { applyBatchGrowth, prepareGrowth } from "../src/coc7/experience-growth.js";
import type { ExperienceView } from "../src/coc7/experience-schema.js";
import { noPush } from "../src/coc7/push.js";
import { validateSpecialtyChange } from "../src/coc7/rules.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";
import { moduleStorage } from "../src/platform/storage.js";
import type { DiceBatch } from "../src/sdk/index.js";

type Who = { token: string; user: { id: string } };
const spot = "right-34",
  photo = "left-19",
  persuade = "right-25";
const skill = (card: ExperienceView, key = spot) => card.skills.find((s) => s.skillId === key)!;

test("CoC7 成长来源、卡片结算与中断恢复", { timeout: 120000 }, async (t) => {
  const dbName = "triangle_experience_" + randomUUID().replaceAll("-", "");
  const { app, db, dice } = await buildApp({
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
  const request = async (
    method: "GET" | "POST" | "PATCH",
    path: string,
    who?: Who,
    payload?: object,
    status = 200,
  ) => {
    const res = await app.inject({
      method,
      url: "/api/v1" + path,
      headers: who ? { authorization: `Bearer ${who.token}` } : {},
      ...(payload && { payload }),
    });
    assert.equal(res.statusCode, status, res.body);
    return status >= 400 ? res.json().error.code : res.json().data;
  };
  const password = "Experience-test-4000!",
    passwordHash = await hashPassword(password);
  const account = async (displayName: string, role: UserDoc["role"]): Promise<Who> => {
    const email = randomUUID() + "@experience.test";
    await db.collection<UserDoc>("users").insertOne({
      _id: randomUUID(),
      email,
      displayName,
      role,
      passwordHash,
      createdAt: new Date(),
    });
    return request("POST", "/auth/login", undefined, { email, password });
  };
  const kp = await account("本桌守密人", "gm"),
    player = await account("侦探", "player"),
    outsider = await account("旁观", "gm");
  const { id } = await request(
    "POST",
    "/coc7/scenarios",
    kp,
    { title: "一间暗房", capacity: 2 },
    201,
  );
  const path = `/coc7/scenarios/${id}`,
    privatePath = `${path}/whispers/${kp.user.id}`;
  const batch = await request("POST", "/coc7/generation-batches", player, undefined, 201);
  const investigator = await request(
    "POST",
    "/coc7/characters",
    player,
    {
      batchId: batch.id,
      method: "random",
      choice: 0,
      profile: {
        name: "摄影师",
        age: 26,
        occupationId: "occ-2",
        skills: [{ id: photo, specialty: "摄影" }],
      },
    },
    201,
  );
  const cid = investigator.id as string;
  await request("POST", path + "/join", player, { characterId: cid });
  await request("POST", `${path}/reviews/${player.user.id}`, kp, {
    characterId: cid,
    cardVersion: investigator.version,
    decision: "approved",
  });
  await request("POST", path + "/start", kp);
  const cards = db.collection<Card>("coc7Characters"),
    messages = db.collection<Message>("coc7Messages");
  const raw = async () => (await cards.findOne({ _id: cid }))!;
  const view = async (who = kp): Promise<ExperienceView> =>
    (await request("GET", path + "/experience", who)).cards[0];
  const body = async (action: string, skillId?: string, sourceId?: string) => ({
    scenarioId: id,
    version: (await raw()).version,
    operationId: randomUUID(),
    action,
    skillId,
    sourceId,
  });
  const patch = (command: object, status = 200, who = kp) =>
    request("PATCH", `/coc7/characters/${cid}/experience-marks`, who, command, status);
  const mark = async (action: string, skillId?: string, sourceId?: string) =>
    (await patch(await body(action, skillId, sourceId))).cards[0] as ExperienceView;
  const roll = (base: string, operationId: string) =>
    request(
      "POST",
      base + "/rolls",
      player,
      { operationId, kind: "skill", key: spot, purpose: "查验照片" },
      201,
    );
  let sameId = "";
  await t.test("真实公开和 KP 私聊骰同号并存；只有 KP 能查看来源和写入，本人只见标记", async () => {
    await cards.updateOne({ _id: cid }, { $set: { growth: { [spot]: 70 } } });
    for (let i = 0; i < 20; i++) {
      const operationId = randomUUID();
      const [chat, whisper] = await Promise.all([
        roll(path, operationId),
        roll(privatePath, operationId),
      ]);
      if ([chat, whisper].every((m) => m.roll.success && m.roll.value > 2)) {
        sameId = operationId;
        break;
      }
    }
    assert.ok(sameId);
    const initial = await view();
    assert.equal(skill(initial).marked, false);
    assert.equal(
      skill(initial).sources.filter((s) => s.sourceId.endsWith(sameId) && s.status === "candidate")
        .length,
      2,
    );
    assert.ok(!initial.skills.some((s) => ["left-25", "left-26"].includes(s.skillId)));
    assert.equal(await request("GET", path + "/experience", outsider, undefined, 403), "COC_ROOM");
    for (const who of [outsider, player])
      assert.equal(await patch(await body("add", spot), 403, who), "COC_KEEPER");
    for (const excluded of ["left-25", "left-26", "unknown"])
      assert.equal(await patch(await body("add", excluded), 400), "COC_GROWTH_SKILL");
    const command = await body("confirm", spot, `roll:${sameId}`);
    const [first, again] = await Promise.all([patch(command), patch(command)]);
    assert.equal(first.cards[0].version, initial.version + 1);
    assert.deepEqual(first, again);
    assert.equal(
      await patch({ ...command, sourceId: `whisper:${sameId}` }, 409),
      "COC_OPERATION_CONFLICT",
    );
    await mark("confirm", spot, `whisper:${sameId}`);
    await mark("add", spot);
    const mine = skill(await view(player));
    assert.equal(mine.marked, true);
    assert.deepEqual(mine.sources, []);
    assert.equal(skill(await view()).sources.filter((s) => s.status === "confirmed").length, 3);
  });

  await t.test("公屏燃运保留同号私聊和手工来源；最后一项撤销后消勾，重试不能复活", async () => {
    const luck = (base: string) =>
      request("POST", `${base}/rolls/${sameId}/luck`, player, {
        operationId: randomUUID(),
        amount: 1,
      });
    await luck(path);
    const after = skill(await view());
    assert.ok(after.marked && after.sources.some((s) => s.sourceId === `whisper:${sameId}`));
    assert.ok(!after.sources.some((s) => s.sourceId === `roll:${sameId}`));
    assert.equal(
      await patch(await body("confirm", spot, `roll:${sameId}`), 409),
      "COC_EXPERIENCE_SOURCE",
    );
    await luck(privatePath);
    const manual = skill(await view()).sources.find((s) => s.kind === "manual")!;
    assert.equal(skill(await mark("revoke", spot, manual.sourceId)).marked, false);
    await mark("add", spot);
    await mark("revokeAll", spot);
    assert.deepEqual(skill(await view()).sources, []);
  });

  await t.test("待结标记锁定摄影专长，撤销或本桌解除报名锁后可再改名", async () => {
    await mark("add", photo);
    const c = await raw();
    const changed = {
      ...c.profile,
      skills: c.profile.skills.map((s) => (s.id === photo ? { ...s, specialty: "美术" } : s)),
    };
    assert.equal(
      await request(
        "POST",
        "/coc7/sheet-preview",
        player,
        { cardId: cid, profile: changed, stats: c.stats },
        400,
      ),
      "COC_SPECIALTY_LOCKED",
    );
    assert.doesNotThrow(() => validateSpecialtyChange({ ...c, enrollmentLocks: [] }, changed));
    assert.equal(await patch(await body("nextCycle"), 409), "COC_EXPERIENCE_SOURCE");
    await mark("revokeAll", photo);
    validateSpecialtyChange(await raw(), changed);
  });

  await t.test("按检定身份和受众查候选：跳过换专长、其他桌、玩家间私聊和未确认骰", async () => {
    const combatId = randomUUID(),
      attackId = randomUUID(),
      opposedId = randomUUID();
    const seed = (extra: object): Message => ({
      _id: randomUUID(),
      userId: player.user.id,
      scenarioId: id,
      kind: "roll",
      author: "摄影师",
      content: "查验照片",
      createdAt: new Date(),
      roll: {
        characterId: cid,
        kind: "skill",
        key: photo,
        label: "技艺①（摄影）",
        target: 5,
        success: true,
        value: 4,
        purpose: "查验照片",
        ...extra,
      },
    });
    const opposed = seed({ opposedId });
    const combat = seed({
      combatId,
      attackId,
      key: undefined,
      label: "闪避",
      purpose: "闪避攻击",
      target: Math.floor((await raw()).stats.DEX / 2),
    });
    const pushed = seed({ pushed: true, pushOf: randomUUID() });
    await messages.insertMany([
      opposed,
      combat,
      pushed,
      seed({ label: "技艺①（美术）" }),
      seed({ kind: "attribute" }),
      seed({ luck: { amount: 1 } }),
      { ...seed({}), scenarioId: randomUUID() },
    ]);
    const privateCheck = { ...seed({}), senderId: player.user.id, recipientId: randomUUID() };
    await db.collection<typeof privateCheck>("coc7Whispers").insertOne(privateCheck);
    const battle = { _id: combatId, scenarioId: id, pending: { id: attackId } };
    const battles = db.collection<typeof battle>("coc7Combats");
    await battles.insertOne(battle);
    const contest = {
      _id: opposedId,
      scenarioId: id,
      status: "pending_luck",
      createdAt: new Date(),
      first: {
        type: "investigator",
        kind: "skill",
        characterId: cid,
        confirmed: true,
        passed: true,
        messageId: opposed._id,
      },
      second: { type: "environment" },
    };
    const checks = db.collection<typeof contest>("coc7OpposedChecks");
    await checks.insertOne(contest);
    const pending = await view();
    assert.deepEqual(
      skill(pending, photo).sources.map((s) => s.sourceId),
      [`roll:${pushed._id}`],
    );
    assert.equal(skill(pending, "left-28").sources.length, 0);
    await battles.updateOne({ _id: combatId }, { $unset: { pending: "" } });
    await checks.updateOne({ _id: opposedId }, { $set: { status: "resolved" } });
    const confirmed = await view();
    assert.deepEqual(
      skill(confirmed, "left-28").sources.map((s) => s.sourceId),
      [`roll:${combat._id}`],
    );
    assert.equal(skill(confirmed, photo).sources.length, 2);
    await mark("revoke", photo, `roll:${pushed._id}`);
    assert.equal(
      await patch(await body("confirm", photo, `roll:${pushed._id}`), 409),
      "COC_EXPERIENCE_SOURCE",
    );
    await mark("revokeAll", photo);
    await mark("revokeAll", "left-28");
  });

  await t.test(
    "冻结后新增来源保留；固定骰验证 +0 消费、摄影 88→92、首次精通 2D6、重放与账本",
    async () => {
      await cards.updateOne(
        { _id: cid },
        { $set: { growth: { [spot]: 30, [photo]: 83 }, "resources.san": 95 } },
      );
      for (const id of [spot, photo, persuade]) await mark("add", id);
      const selection = prepareGrowth(await raw(), id, [spot, photo]);
      await mark("add", spot);
      const s = (await db.collection<Scenario>("coc7Scenarios").findOne({ _id: id }))!;
      const storage = moduleStorage(db, { id: "coc7" });
      const ledger = dice.registerModule({
        id: "experienceTest",
        freeRolls: false,
        table: async () => null,
      });
      const sequence = [[20], [96], [4], [6, 6]];
      let interrupted = false;
      const access = {
        push: noPush,
        cardChanged: async () => {},
        dice: {
          ...ledger,
          async settleCommitted(...args: Parameters<typeof ledger.settleCommitted>) {
            if (!interrupted) {
              interrupted = true;
              throw new Error("模拟卡片提交后、骰账写入前的中断");
            }
            return ledger.settleCommitted(...args);
          },
          batch(): DiceBatch {
            const batch = ledger.batch();
            return {
              drafts: batch.drafts,
              roll(request) {
                const doc = batch.roll(request),
                  faces = sequence.shift()!;
                assert.equal(doc.terms[0].faces.length, faces.length);
                doc.terms[0].faces = faces;
                doc.total = faces.reduce((a, b) => a + b, 0);
                return doc;
              },
            };
          },
        },
      };
      const input = {
        cardId: cid,
        version: (await raw()).version,
        operationId: randomUUID(),
        actorId: kp.user.id,
        actorName: "守密人",
        selection,
      };
      const apply = () => applyBatchGrowth(storage, access, s, input);
      await assert.rejects(apply(), /模拟卡片提交后/);
      const committed = await raw();
      assert.equal(committed.version, input.version + 1);
      assert.deepEqual(committed.masteredSkills, [photo]);
      assert.equal(committed.resources.san, 99);
      assert.equal(sequence.length, 0);
      assert.equal(
        await db.collection("diceRolls").countDocuments({ module: "experienceTest" }),
        0,
      );
      const result = await apply();
      assert.equal((await raw()).version, committed.version);
      assert.deepEqual(result.results, [
        { skillId: spot, check: 20, gain: 0, before: 55, after: 55, sanDice: [], san: 95 },
        { skillId: photo, check: 96, gain: 4, before: 88, after: 92, sanDice: [6, 6], san: 99 },
      ]);
      assert.deepEqual(await apply(), result);
      assert.equal(
        await db
          .collection("diceRolls")
          .countDocuments({ module: "experienceTest", visibility: "private", actorId: kp.user.id }),
        4,
      );
      assert.equal(await messages.countDocuments({ scenarioId: id, content: /幕间成长检定/ }), 0);
      const thread = await request("GET", `${privatePath}/messages`, player);
      const growth = thread.items.filter((m: Message) => m.content.includes("幕间成长检定"));
      assert.equal(growth.length, 2);
      assert.ok(growth.some((m: Message) => m.content.includes("2D6=6+6")));
      const final = await raw();
      assert.deepEqual(final.masteredSkills, [photo]);
      assert.equal(final.resources.san, 99);
      assert.throws(() => prepareGrowth(final, id, [spot]), { code: "COC_GROWTH_SKIPPED" });
      const observed = await view();
      assert.equal(skill(observed, photo).marked, false);
      assert.equal(skill(observed, spot).sources.length, 1);
      assert.equal(skill(observed, persuade).marked, true);
      assert.equal(await patch(await body("add", photo), 409), "COC_EXPERIENCE_SETTLED");
      await mark("revokeAll", persuade);
      const next = await mark("nextCycle");
      assert.equal(next.cycle, 2);
      assert.equal(skill(next).marked, true);
      assert.equal(skill(next).settled, false);
      assert.deepEqual(await apply(), result);
    },
  );

  await t.test("HTTP 批次重放及换号均不重复结算；封存仅读旧卡摘要", async () => {
    const payload = {
      operationId: randomUUID(),
      cards: [{ characterId: cid, version: (await raw()).version, skillIds: [spot] }],
    };
    const run = (b: object) => request("POST", path + "/intermission/growth", kp, b);
    const result = await run(payload);
    assert.equal(result.cards[0].status, "done");
    const count = await db.collection("diceRolls").countDocuments();
    assert.deepEqual(await run(payload), result);
    const again = await run({
      operationId: randomUUID(),
      cards: [{ ...payload.cards[0], version: (await raw()).version }],
    });
    assert.equal(again.cards[0].status, "skipped");
    assert.equal(await db.collection("diceRolls").countDocuments(), count);
    await request("POST", path + "/end", kp);
    const frozen = await view(player);
    assert.ok(skill(frozen).settled);
    assert.deepEqual(skill(frozen).sources, []);
    await cards.updateOne({ _id: cid }, { $set: { "profile.name": "已改名" } });
    assert.deepEqual(await view(kp), frozen);
    assert.equal(await patch(await body("add", photo), 409), "COC_ROOM_CLOSED");
  });
});
