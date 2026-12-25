import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildApp } from "../src/app.js";
import type { Card, Message, Scenario } from "../src/coc7/api.js";
import { applyLoss, decide, lossValue, newDay, summary } from "../src/coc7/sanity-rules.js";
import { sanityRequests } from "../src/coc7/sanity-schema.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";

test("理智：只接受有界正骰式，大失败取理论最大值，实际扣除决定提示", () => {
  const schema = sanityRequests["POST /coc7/scenarios/{id}/sanity/settle"].shape.failureLoss;
  for (const value of ["0", "999", "1d2", "10D100+99"])
    assert.equal(schema.safeParse(value).success, true, value);
  for (const value of [
    "DB",
    "-1",
    "1000",
    "1d6-2",
    "0D6",
    "1D1",
    "11D6",
    "1D101",
    "1D6+100",
    "1D6+1D4",
  ])
    assert.equal(schema.safeParse(value).success, false, value);
  assert.equal(
    lossValue("1D6+2", true, () => assert.fail()),
    8,
  );
  assert.equal(
    lossValue("2d6+3", false, (n, d) => n * d),
    15,
  );
  const base = newDay(undefined, 1, 45);
  const loss = applyLoss(base, 45, 6, { sourceKey: "a", sourceCap: 7 });
  assert.equal(loss.result.hint, "int");
  const second = applyLoss(loss.state, 39, 6, { sourceKey: "a", sourceCap: 7 });
  assert.equal(second.result.actualLoss, 1);
  assert.equal(second.state.dayLoss, 7);
  assert.equal(
    applyLoss(second.state, 38, 6, { sourceKey: "a", sourceCap: 7 }).result.actualLoss,
    0,
  );
  assert.equal(
    applyLoss(second.state, 38, 6, { sourceKey: "a", sourceCap: 7, overrideLoss: 2 }).result.hint,
    "indefinite",
  );
  assert.equal(applyLoss(base, 4, 100, {}).result.hint, "permanent");
  assert.equal(applyLoss(base, 0, 100, {}).result.hint, "none");
  assert.equal(
    applyLoss(base, 45, 1, { sourceKey: "toString", sourceCap: 2 }).result.actualLoss,
    1,
  );
  const next = newDay(second.state, 2, 38);
  assert.equal(next.dayLoss, 0);
  assert.deepEqual(next.history, [{ gameDay: 1, dayStartSan: 45, dayLoss: 7 }]);
  assert.equal(next.sourceLosses.a, 7);
  assert.equal(newDay(next, 2, 30), next);
});

test("疯狂：潜伏、复发及总结共用一个时钟，跨日保留病症，摘要无多余嵌套字段", () => {
  const base = newDay(undefined, 1, 45);
  const command = { operationId: randomUUID(), version: 1 };
  let count = 0;
  const roll = () => (++count === 1 ? 6 : 4);
  const active = decide(
    base,
    {
      ...command,
      mode: "temporary_active",
      totalHours: "roll",
      boutKind: "realtime",
      duration: "roll",
      conditions: ["畏高"],
    },
    roll,
  );
  assert.equal(active.bout?.rounds, 4);
  const latent = decide(active, { ...command, mode: "temporary_latent", elapsedHours: 2 }, roll);
  assert.equal(latent.bout, undefined);
  assert.equal(applyLoss(latent, 40, 1, {}).result.hint, "relapse");
  const relapse = decide(
    latent,
    {
      ...command,
      mode: "temporary_active",
      totalHours: "roll",
      boutKind: "summary",
      duration: "roll",
    },
    roll,
  );
  assert.deepEqual(relapse.episode, { totalHours: 6, elapsedHours: 2 });
  assert.equal(relapse.bout?.hours, 4);
  assert.equal(count, 2);
  const next = newDay(relapse, 2, 40);
  assert.deepEqual(next.conditions, ["畏高"]);
  Object.assign(next.bout!, { secret: "private" });
  Object.assign(next.episode!, { secret: "private" });
  Object.assign(next.history[0], { secret: "private" });
  assert.doesNotMatch(JSON.stringify(summary(next)), /private|sourceLosses/);
  const indefinite = decide(
    next,
    { ...command, mode: "indefinite_active", boutKind: "summary", duration: "roll" },
    roll,
  );
  assert.equal(indefinite.episode, undefined);
  assert.equal(indefinite.bout?.hours, 4);
  assert.equal(count, 3);
});

type Who = { token: string; user: { id: string } };
test("CoC7：本桌理智、疯狂与私聊结算", { timeout: 120000 }, async (t) => {
  const dbName = "triangle_sanity_" + randomUUID().replaceAll("-", "");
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
  const req = async (path: string, who?: Who, payload?: object, expected = 200) => {
    const r = await app.inject({
      url: "/api/v1" + path,
      method: payload ? "POST" : "GET",
      headers: who ? { authorization: `Bearer ${who.token}` } : {},
      ...(payload && { payload }),
    });
    assert.equal(r.statusCode, expected, `${path} ${r.body}`);
    return expected >= 400 ? r.json().error : r.json().data;
  };
  const password = "Mind-test-2359!";
  const passwordHash = await hashPassword(password);
  const account = async (displayName: string, role: UserDoc["role"]): Promise<Who> => {
    const email = randomUUID() + "@sanity.test";
    await db.collection<UserDoc>("users").insertOne({
      _id: randomUUID(),
      email,
      displayName,
      role,
      passwordHash,
      createdAt: new Date(),
    });
    return req("/auth/login", undefined, { email, password });
  };
  const kp = await account("本桌KP", "gm"),
    player = await account("甲", "player"),
    other = await account("乙", "player"),
    observer = await account("旁观GM", "gm");
  const { id } = await req("/coc7/scenarios", kp, { title: "调查精神状态", capacity: 2 }, 201);
  const base = `/coc7/scenarios/${id}`;
  const join = async (who: Who, name: string) => {
    const batch = await req("/coc7/generation-batches", who, {}, 201);
    const card = await req(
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
    await req(base + "/join", who, { characterId: card.id });
    await req(`${base}/reviews/${who.user.id}`, kp, {
      characterId: card.id,
      cardVersion: card.version,
      decision: "approved",
    });
    return card.id as string;
  };
  const cid = await join(player, "调查员甲"),
    second = await join(other, "调查员乙");
  await req(base + "/start", kp, {});
  const cards = db.collection<Card>("coc7Characters"),
    messages = db.collection<Message>("coc7Messages"),
    whispers = db.collection<Message>("coc7Whispers"),
    scenarios = db.collection<Scenario>("coc7Scenarios");
  await cards.updateOne(
    { _id: cid },
    {
      $set: {
        "resources.san": 45,
        "stats.INT": 70,
        combatStatus: { condition: "normal", major: true },
      },
    },
  );
  const api = base + "/sanity",
    settle = api + "/settle",
    privateSettle = `${base}/whispers/${player.user.id}/sanity/settle`;
  const madness = `${base}/characters/${cid}/madness`,
    reality = `${base}/characters/${cid}/reality-check`;
  const mine = async () => (await req(api, player)).cards[0];
  const cmd = async (extra: object = {}) => ({
    operationId: randomUUID(),
    version: (await mine()).version,
    ...extra,
  });
  const cost = { characterId: cid, successLoss: "0", failureLoss: "1D6" };
  await t.test("群发只通知玩家；不改卡、不扣点，参与者与观察者按身份读取", async () => {
    const before = await mine();
    assert.equal(before.dayStartSan, 45);
    assert.equal((await req(api, kp)).cards.length, 2);
    assert.equal((await req(api, other)).cards[0].characterId, second);
    await req(api, observer, undefined, 403);
    const b = {
      operationId: randomUUID(),
      characterIds: [cid, second],
      audience: "whisper",
      text: "私下检定",
    };
    await req(api + "/prompts", player, b, 403);
    const prompts = await req(api + "/prompts", kp, b);
    assert.deepEqual(await req(api + "/prompts", kp, b), prompts);
    assert.equal(prompts.messageIds.length, 2);
    assert.equal(await whispers.countDocuments({ content: "私下检定" }), 2);
    assert.equal(await messages.countDocuments({ content: "私下检定" }), 0);
    assert.deepEqual(await mine(), before);
  });
  await t.test("S01：原骰大失败 97/45 不另掷 D6，同号并发回执相同且异号不能再扣", async () => {
    const original = await req(
      base + "/rolls",
      player,
      { kind: "sanity", operationId: randomUUID(), purpose: "目睹异常" },
      201,
    );
    assert.equal((await mine()).san, 45);
    await messages.updateOne(
      { _id: original.id },
      { $set: { "roll.value": 97, "roll.level": "fumble", "roll.success": false } },
    );
    const b = await cmd({
      ...cost,
      rollMessageId: original.id,
      sourceKey: "代号甲",
      sourceCap: 7,
      reason: "秘密缘由",
    });
    await req(settle, player, b, 403);
    await req(privateSettle, kp, b, 404);
    const count = await db.collection("diceRolls").countDocuments();
    const [a, c] = await Promise.all([req(settle, kp, b), req(settle, kp, b)]);
    assert.deepEqual(a, c);
    assert.equal(a.actualLoss, 6);
    assert.equal(a.card.san, 39);
    assert.equal(a.card.dayLoss, 6);
    assert.equal(a.card.threshold, 9);
    assert.equal(a.hint, "int");
    assert.equal(await db.collection("diceRolls").countDocuments(), count);
    assert.equal(await messages.countDocuments({ _id: a.messageId }), 1);
    assert.deepEqual(await req(settle, kp, b), a);
    assert.equal(
      (await req(settle, kp, { ...b, successLoss: "1" }, 409)).code,
      "COC_OPERATION_CONFLICT",
    );
    assert.equal(
      (await req(settle, kp, { ...b, operationId: randomUUID() }, 409)).code,
      "COC_SANITY_SETTLED",
    );
    assert.doesNotMatch(
      JSON.stringify([
        await mine(),
        await req(base + "/messages", other),
        await req(`/coc7/characters/${cid}`, player),
      ]),
      /秘密缘由|代号甲/,
    );
  });
  await t.test("INT、抽症状只作建议；私聊指令仅发本人，无公开公告、无物理状态变化", async () => {
    const cmdInt = await cmd({ checkInt: true });
    const check = await req(madness, kp, cmdInt);
    assert.deepEqual(await req(madness, kp, cmdInt), check);
    assert.equal(check.hint, check.success ? "temporary" : "suppressed");
    assert.equal(check.card.mode, "lucid");
    const draw = await req(madness, kp, await cmd({ drawSymptom: true }));
    assert.ok(draw.value >= 1 && draw.value <= 10);
    const command = await cmd({
      mode: "temporary_active",
      totalHours: 6,
      boutKind: "realtime",
      duration: 6,
      conditions: ["畏高"],
      text: "只向甲发出指令",
      reason: "KP暗线",
      audience: "whisper",
    });
    await req(madness, player, command, 403);
    const active = await req(madness, kp, command);
    assert.equal(active.card.bout.rounds, 6);
    assert.equal((await mine()).mode, "temporary_active");
    const thread = await req(`${base}/whispers/${kp.user.id}/messages`, player);
    assert.match(JSON.stringify(thread), /只向甲发出指令/);
    assert.doesNotMatch(JSON.stringify(thread), /KP暗线/);
    assert.doesNotMatch(
      JSON.stringify([
        await req(base + "/messages", other),
        await req(api, other),
        await req(base + "/room", other),
      ]),
      /只向甲发出指令|KP暗线|畏高|temporary_active/,
    );
    assert.equal((await cards.findOne({ _id: cid }))?.combatStatus?.major, true);
    await req(madness, kp, await cmd({ mode: "temporary_latent", elapsedHours: 2 }));
  });
  await t.test("S02：现实认知先掷后算；复发、日损跨线优先级，不自动改状态", async () => {
    const b = await cmd();
    await req(reality, other, b, 403);
    const roll = await req(reality, player, b);
    assert.deepEqual(await req(reality, player, b), roll);
    assert.equal(roll.card.san, 39);
    assert.equal(roll.card.sourceLosses, undefined);
    await whispers.updateOne(
      { _id: roll.messageId },
      { $set: { "roll.value": 88, "roll.level": "failure", "roll.success": false } },
    );
    const body = await cmd({ ...cost, rollMessageId: roll.messageId, failureLoss: "1" });
    await req(settle, kp, body, 404);
    const first = await req(privateSettle, kp, body);
    assert.equal(first.card.san, 38);
    assert.equal(first.hint, "relapse");
    assert.equal(first.card.dayLoss, 7);
    assert.equal(await messages.countDocuments({ _id: first.messageId }), 0);
    const later = await req(
      privateSettle,
      kp,
      await cmd({ ...cost, successLoss: "3", failureLoss: "3" }),
    );
    assert.equal(later.card.dayLoss, 10);
    assert.equal(later.hint, "indefinite");
    assert.equal(later.card.mode, "temporary_latent");
    assert.deepEqual(later.card.episode, { totalHours: 6, elapsedHours: 2 });
  });
  await t.test("新日中断或封存屏障只阻止专用新写，旧版本不覆盖；普通骰不受影响", async () => {
    const b = await cmd({ ...cost, overrideLoss: 2 });
    await scenarios.updateOne(
      { _id: id },
      { $set: { _dayTransition: { operationId: randomUUID(), day: 2 } } },
    );
    await req(settle, kp, b, 409);
    await req(base + "/rolls", player, { kind: "sanity", purpose: "普通骰继续可用" }, 201);
    await scenarios.updateOne({ _id: id }, { $unset: { _dayTransition: "" } });
    const operationId = randomUUID();
    await cards.updateOne(
      { _id: cid },
      { $push: { editLocks: { operationId, scenarioId: id, phase: "starting" } } },
    );
    await req(settle, kp, b, 409);
    await cards.updateOne({ _id: cid }, { $pull: { editLocks: { operationId } } });
    await req(settle, kp, { ...b, version: b.version - 1, operationId: randomUUID() }, 409);
    assert.equal((await mine()).san, 35);
  });
  await t.test("公屏与私聊同 ID 原骰分别结算，操作号不得跨频道或跨卡复用", async () => {
    const roll = { kind: "sanity", operationId: randomUUID(), purpose: "核对同号原骰" };
    await req(base + "/rolls", player, roll, 201);
    await req(`${base}/whispers/${kp.user.id}/rolls`, player, roll, 201);
    const first = await cmd({ ...cost, rollMessageId: roll.operationId, overrideLoss: 0 });
    const publicReceipt = await req(settle, kp, first);
    assert.equal((await req(privateSettle, kp, first, 409)).code, "COC_OPERATION_CONFLICT");
    const secondVersion = (await req(api, other)).cards[0].version;
    assert.equal(
      (
        await req(
          `${base}/characters/${second}/madness`,
          kp,
          { operationId: first.operationId, version: secondVersion, mode: "permanent" },
          409,
        )
      ).code,
      "COC_OPERATION_CONFLICT",
    );
    const next = await cmd({ ...cost, rollMessageId: roll.operationId, overrideLoss: 0 });
    const privateReceipt = await req(privateSettle, kp, next);
    assert.notEqual(publicReceipt.messageId, privateReceipt.messageId);
    assert.equal(privateReceipt.card.san, 35);
    assert.equal(privateReceipt.hint, "none");
    assert.equal(await messages.countDocuments({ _id: privateReceipt.messageId }), 0);
  });
  await t.test("结团只读本桌快照：旧快照缺省不回填，其他玩家与旁观 GM 不可见", async () => {
    const before = await mine();
    await req(base + "/end", kp, {});
    await cards.updateOne(
      { _id: cid },
      { $set: { "resources.san": 2, [`_sanity.${id}.mode`]: "permanent" } },
    );
    assert.deepEqual(await mine(), before);
    assert.deepEqual((await req(api, kp)).cards, [before]);
    assert.deepEqual((await req(api, other)).cards, []);
    await req(api, observer, undefined, 403);
    await req(
      madness,
      kp,
      { operationId: randomUUID(), version: before.version, mode: "lucid" },
      409,
    );
    await scenarios.updateOne(
      { _id: id },
      { $unset: { "_snapshot.cards.$[]._sanitySnapshot": "" } },
    );
    assert.deepEqual((await req(api, player)).cards, []);
  });
});
