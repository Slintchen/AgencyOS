import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildApp } from "../src/app.js";
import type { Message } from "../src/coc7/api.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";

type Who = { token: string; user: { id: string } };
const command = (action: string, fields: object = {}) => ({
  operationId: randomUUID(),
  action,
  ...fields,
});

test("CoC7：孤注一掷沿用原骰受众、同骰互斥、重试不重掷", { timeout: 120000 }, async (t) => {
  const dbName = "triangle_push_" + randomUUID().replaceAll("-", "");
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
  const req = (method: "GET" | "POST", path: string, who?: Who, payload?: object) =>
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
  const post = async (path: string, who: Who, payload?: object, status = 200) =>
    data(await req("POST", path, who, payload), status);
  const password = "Push-test-4179!";
  const passwordHash = await hashPassword(password);
  async function account(displayName: string, role: UserDoc["role"]): Promise<Who> {
    const email = randomUUID() + "@push.test";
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
  const kp = await account("本桌守密人", "gm"),
    player = await account("玩家", "player"),
    other = await account("另一玩家", "player");
  const { id } = await post("/coc7/scenarios", kp, { title: "深夜潜入", capacity: 2 }, 201);
  const path = `/coc7/scenarios/${id}`;
  async function join(who: Who, name: string) {
    const batch = await post("/coc7/generation-batches", who, undefined, 201);
    const card = await post(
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
    await post(path + "/join", who, { characterId: card.id });
    await post(`${path}/reviews/${who.user.id}`, kp, {
      characterId: card.id,
      cardVersion: card.version,
      decision: "approved",
    });
    return card.id;
  }
  const cid = await join(player, "调查员甲"),
    secondId = await join(other, "调查员乙");
  const tactical = `/tables/${id}/tactical`;
  const view = async () => data(await req("GET", tactical, kp));
  const act = async (action: object) =>
    post(tactical, kp, { version: (await view()).version, action });
  await act({
    op: "settings",
    settings: { ...(await view()).settings, enabled: true, sceneChat: true },
  });
  const tiles = Array(25).fill(0);
  await act({
    op: "publish",
    scenes: ["door", "hall"].map((id) => ({
      id,
      name: id,
      width: 5,
      height: 5,
      ground: tiles,
      objects: tiles,
      rugs: tiles,
      props: tiles,
      blocked: tiles,
    })),
  });
  const deploy = (cardId: string, scene: string, x: number) =>
    act({ op: "deploy", id: `investigator:${cardId}`, scene, x, y: 1 });
  await deploy(cid, "door", 1);
  await deploy(secondId, "hall", 2);
  await post(path + "/start", kp);
  const whispers = (who: Who) => `${path}/whispers/${who.user.id}`;
  const roll = async (base = path, extra: object = {}) => {
    for (let i = 0; i < 25; ++i) {
      const m = await post(
        `${base}/rolls`,
        player,
        {
          operationId: randomUUID(),
          kind: "skill",
          key: "right-18",
          purpose: "撬开门锁",
          difficulty: "extreme",
          ...extra,
        },
        201,
      );
      if (!m.roll.success && m.roll.level !== "fumble" && m.roll.value > 2) return m;
    }
    assert.fail("未取得可燃运的失败骰");
  };
  const push = (messageId: string, who: Who, body: object, base = path) =>
    req("POST", `${base}/rolls/${messageId}/push`, who, body);
  const spend = (messageId: string, base = path) =>
    req("POST", `${base}/rolls/${messageId}/luck`, player, {
      operationId: randomUUID(),
      amount: 1,
    });
  const refused = async (
    pending: ReturnType<typeof req>,
    status = 409,
    code = "COC_PUSH_FORBIDDEN",
  ) => {
    const r = await pending;
    assert.equal(r.statusCode, status, r.body);
    assert.equal(r.json().error.code, code);
  };
  const messages = db.collection<Message & { _pushPending?: Message; _pushFingerprint?: string }>(
    "coc7Messages",
  );
  const dice = db.collection<{ _id: string; visibility: string; audience?: string[] }>("diceRolls");
  const resources = async () => data(await req("GET", `/coc7/characters/${cid}`, player)).resources;
  const history = async (who: Who, base = path) =>
    data(await req("GET", base + "/messages", who)).items as {
      id: string;
      roll?: Message["roll"];
    }[];

  await t.test("申请、批准、本人开骰：并发重放只提交一条子消息与一条骰账", async () => {
    const m = await roll();
    const before = await resources();
    const request = command("request", { justification: "  改用发卡  " });
    await refused(push(m.id, other, request), 403, "COC_PUSH_OWNER");
    await refused(push(m.id, player, { ...request, rollNow: true }), 400, "VALIDATION_ERROR");
    const pending = data(await push(m.id, player, request));
    assert.deepEqual(pending.roll.pushRequest, { status: "pending", justification: "改用发卡" });
    assert.ok(pending.updatedAt);
    assert.equal(pending._pushReceipts, undefined);
    assert.deepEqual(data(await push(m.id, player, request)), pending);
    await refused(
      push(m.id, player, { ...request, justification: "改用铁丝" }),
      409,
      "COC_OPERATION_CONFLICT",
    );
    await refused(push(m.id, player, command("roll")));
    await refused(push(m.id, other, command("approve")), 403, "COC_KEEPER");
    await refused(spend(m.id), 409, "COC_LUCK_RULE");
    const consequence = "发卡折断，巡警赶到";
    const approved = data(await push(m.id, kp, command("approve", { consequence, bonus: -2 })));
    assert.equal(approved.roll.pushRequest.status, "approved");
    await refused(spend(m.id), 409, "COC_LUCK_RULE");
    const body = command("roll");
    const count = await dice.countDocuments();
    const pair = await Promise.all([push(m.id, player, body), push(m.id, player, body)]);
    const child = data(pair[0]);
    assert.deepEqual(data(pair[1]), child);
    assert.deepEqual(data(await push(m.id, player, body)), child);
    assert.equal(child.roll.pushed, true);
    assert.equal(child.roll.pushOf, m.id);
    assert.equal(child.roll.consequence, consequence);
    assert.equal(child.roll.bonus, -2);
    assert.equal(child.roll.target, m.roll.target);
    assert.equal(child.roll.difficulty, m.roll.difficulty);
    assert.equal(child.roll.rolledByKeeper, false);
    assert.equal(child._pushFingerprint, undefined);
    assert.equal(await dice.countDocuments(), count + 1);
    assert.equal(await messages.countDocuments({ "roll.pushOf": m.id }), 1);
    const parent = (await history(player)).find((item) => item.id === m.id)!;
    assert.equal(parent.roll.pushRequest.status, "rolled");
    assert.equal(parent.roll.pushRequest.childId, child.id);
    await refused(push(m.id, player, command("roll")));
    await refused(push(child.id, player, command("request")));
    for (const msg of [m, child]) await refused(spend(msg.id), 409, "COC_LUCK_RULE");
    assert.deepEqual(await resources(), before);
  });

  await t.test("不同编号的并发代掷只能提交一个子骰，批准后终止与亲投互斥", async () => {
    const m = await roll();
    data(await push(m.id, player, command("request")));
    const before = await dice.countDocuments();
    const replies = await Promise.all([
      push(m.id, kp, command("approve", { rollNow: true, bonus: 1 })),
      push(m.id, kp, command("approve", { rollNow: true, bonus: -1 })),
    ]);
    assert.deepEqual(replies.map((r) => r.statusCode).sort(), [200, 409]);
    assert.equal(await dice.countDocuments(), before + 1);
    assert.equal(await messages.countDocuments({ "roll.pushOf": m.id }), 1);
    const another = await roll();
    data(await push(another.id, player, command("request")));
    data(await push(another.id, kp, command("approve")));
    const [stop, play] = await Promise.all([
      push(another.id, kp, command("reject")),
      push(another.id, player, command("roll")),
    ]);
    assert.deepEqual([stop.statusCode, play.statusCode].sort(), [200, 409]);
    const parent = await messages.findOne({ _id: another.id });
    assert.equal(parent?.roll.pushRequest.status, play.statusCode === 200 ? "rolled" : "rejected");
    assert.equal(
      await messages.countDocuments({ "roll.pushOf": another.id }),
      play.statusCode === 200 ? 1 : 0,
    );
  });

  await t.test("拒绝未投申请释放燃运；并发燃运与申请恰有一个成功", async () => {
    for (const approve of [false, true]) {
      const m = await roll();
      data(await push(m.id, player, command("request")));
      if (approve) data(await push(m.id, kp, command("approve")));
      const rejected = data(await push(m.id, kp, command("reject", { rejectionNote: "无法继续" })));
      assert.equal(rejected.roll.pushRequest.status, "rejected");
      assert.equal(rejected.roll.pushRequest.rejectionNote, "无法继续");
      await refused(push(m.id, player, command("roll")));
      assert.equal(data(await spend(m.id)).roll.luck.amount, 1);
      await refused(push(m.id, player, command("request")));
    }
    const m = await roll();
    const [attempt, luck] = await Promise.all([
      push(m.id, player, command("request")),
      spend(m.id),
    ]);
    assert.deepEqual([attempt.statusCode, luck.statusCode].sort(), [200, 409]);
    const result = await messages.findOne({ _id: m.id });
    assert.notEqual(!!result?.roll.pushRequest, !!result?.roll.luck);
    await roll();
  });

  await t.test("私聊仅限玩家与本桌 KP；代投与重试不泄露到公共记录", async () => {
    const m = await roll(whispers(kp), { kind: "attribute", key: "STR", bonus: -1 });
    const playerPair = await roll(whispers(other));
    await refused(push(playerPair.id, player, command("request"), whispers(other)));
    await refused(push(m.id, player, command("request")), 404, "COC_MESSAGE");
    await refused(push(m.id, kp, command("approve"), whispers(other)), 404, "COC_MESSAGE");
    const body = command("request", { justification: "密室后门" });
    data(await push(m.id, player, body, whispers(kp)));
    await refused(push((await roll()).id, player, body), 409, "COC_OPERATION_CONFLICT");
    await refused(spend(m.id, whispers(kp)), 409, "COC_LUCK_RULE");
    const approve = command("approve", { rollNow: true, consequence: "惊动暗哨" });
    const run = () => push(m.id, kp, approve, whispers(player));
    const [one, two] = await Promise.all([run(), run()]);
    const child = data(one);
    assert.deepEqual(data(two), child);
    assert.deepEqual(data(await run()), child);
    assert.equal(child.roll.rolledByKeeper, true);
    assert.equal(child.roll.bonus, -1);
    assert.equal(child.senderId, kp.user.id);
    assert.equal(child.recipientId, player.user.id);
    assert.equal(child.channel, "whisper");
    await refused(push(child.id, player, command("request"), whispers(kp)));
    assert.ok((await history(player, whispers(kp))).some((item) => item.id === child.id));
    for (const list of [
      await history(player),
      await history(kp),
      await history(other, whispers(kp)),
    ])
      assert.doesNotMatch(JSON.stringify(list), /密室后门|惊动暗哨/);
    const raw = await db.collection<Message>("coc7Whispers").findOne({ _id: child.id });
    assert.equal((await dice.findOne({ _id: raw!._diceRollIds![0] }))?.visibility, "private");
  });

  await t.test("场景新成员看不到原骰、子骰及骰账，离场后原操作重放重新鉴权", async () => {
    const m = await roll(path, { scene: "door" });
    data(await push(m.id, player, command("request")));
    await deploy(secondId, "door", 2);
    data(await push(m.id, kp, command("approve")));
    const body = command("roll");
    const child = data(await push(m.id, player, body));
    assert.equal(child.scene.id, "door");
    assert.ok(!(await history(other)).some((item) => item.id === m.id || item.id === child.id));
    const raw = await messages.findOne({ _id: child.id });
    assert.deepEqual(raw?.audience, [player.user.id]);
    assert.deepEqual((await dice.findOne({ _id: raw!._diceRollIds![0] }))?.audience, raw?.audience);
    await deploy(cid, "hall", 1);
    await refused(push(m.id, player, body), 404, "COC_MESSAGE");
  });

  await t.test("理智、幸运、战斗、标准对抗、已燃运与其他角色不可申请", async () => {
    for (const kind of ["sanity", "luck"]) {
      const m = await post(path + "/rolls", player, { kind, purpose: "特殊检定" }, 201);
      await refused(push(m.id, player, command("request")));
    }
    const spent = await roll();
    data(await spend(spent.id));
    await refused(push(spent.id, player, command("request")));
    for (const field of ["combatId", "attackId", "opposedId", "characterId"]) {
      const m = await roll();
      await messages.updateOne({ _id: m.id }, { $set: { [`roll.${field}`]: secondId } });
      await refused(push(m.id, player, command("request")));
    }
  });

  await t.test("封存恢复已提交但中断投递的子骰，封存后拒绝新动作", async () => {
    const m = await roll();
    data(await push(m.id, player, command("request")));
    const child = data(await push(m.id, kp, command("approve", { rollNow: true })));
    const stored = await messages.findOne({ _id: child.id, scenarioId: id });
    assert.ok(stored?._pushFingerprint);
    const before = await dice.countDocuments();
    // Simulate a committed parent with an undelivered outbox entry in this disposable DB only.
    await messages.updateOne({ _id: m.id }, { $set: { _pushPending: stored } });
    await messages.deleteOne({ _id: child.id, scenarioId: id });
    await post(path + "/end", kp);
    assert.deepEqual(await messages.findOne({ _id: child.id }), stored);
    assert.equal((await messages.findOne({ _id: m.id }))?._pushPending, undefined);
    assert.equal(await dice.countDocuments(), before);
    await refused(push(m.id, player, command("request")), 409, "COC_ROOM_CLOSED");
  });
});
