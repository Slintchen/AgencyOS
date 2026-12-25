import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildApp } from "../src/app.js";
import type { Card, Message } from "../src/coc7/api.js";
import { advance, type Opposed } from "../src/coc7/opposed-model.js";
import type { OpposedView } from "../src/coc7/opposed-schema.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";

type Who = { token: string; user: { id: string } };

test("CoC7 对抗：先达标、再等级、再原目标；同值和双败不自动选胜者", () => {
  const side = (target: number, value: number, level: string, passed = true) => ({
    target,
    value,
    level,
    passed,
    confirmed: true,
  });
  const decide = (first: object, second: object) => {
    const o = { first, second } as Opposed;
    advance(o);
    return [o.status, o.outcome];
  };
  const a = side(60, 40, "regular");
  assert.deepEqual(decide(a, side(55, 35, "regular")), ["resolved", "first"]);
  assert.deepEqual(decide(a, side(55, 21, "hard")), ["resolved", "second"]);
  assert.deepEqual(decide(a, side(55, 21, "hard", false)), ["resolved", "first"]);
  assert.deepEqual(decide(a, side(60, 35, "regular")), ["tie_pending_kp", undefined]);
  assert.deepEqual(decide(side(35, 96, "fumble", false), side(60, 65, "failure", false)), [
    "tie_pending_kp",
    undefined,
  ]);
});

test("CoC7：标准对抗权限、燃运、加赛与独立揭示", { timeout: 120000 }, async (t) => {
  const dbName = "triangle_formal_" + randomUUID().replaceAll("-", "");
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
  const req = (path: string, who?: Who, payload?: object) =>
    app.inject({
      method: payload ? "POST" : "GET",
      url: "/api/v1" + path,
      headers: who ? { authorization: "Bearer " + who.token } : {},
      ...(payload ? { payload } : {}),
    });
  const data = (r: Awaited<ReturnType<typeof req>>, status = 200) => {
    assert.equal(r.statusCode, status, r.body);
    return r.json().data;
  };
  const post = async (path: string, who: Who, body: object, status = 200) =>
    data(await req(path, who, body), status);
  const password = "Formal-Check-558!";
  const passwordHash = await hashPassword(password);
  async function account(displayName: string, role: UserDoc["role"]): Promise<Who> {
    const email = randomUUID() + "@formal.test";
    await db.collection<UserDoc>("users").insertOne({
      _id: randomUUID(),
      displayName,
      email,
      passwordHash,
      role,
      createdAt: new Date(),
    });
    return data(await req("/auth/login", undefined, { email, password }));
  }
  const kp = await account("本桌 KP", "gm"),
    observer = await account("旁观 GM", "gm"),
    alice = await account("甲", "player"),
    bob = await account("乙", "player");
  const { id } = await post("/coc7/scenarios", kp, { title: "调查对抗", capacity: 2 }, 201);
  const base = `/coc7/scenarios/${id}`,
    path = base + "/opposed";
  async function enroll(who: Who, name: string) {
    const batch = await post("/coc7/generation-batches", who, {}, 201);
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
    await post(base + "/join", who, { characterId: card.id });
    await post(base + "/reviews/" + who.user.id, kp, {
      characterId: card.id,
      cardVersion: card.version,
      decision: "approved",
    });
    return { type: "investigator", characterId: card.id as string, kind: "attribute", key: "STR" };
  }
  const first = await enroll(alice, "调查员甲"),
    second = await enroll(bob, "调查员乙");
  const tactical = `/tables/${id}/tactical`;
  const view = async () => data(await req(tactical, kp));
  const map = async (action: object) =>
    post(tactical, kp, { version: (await view()).version, action });
  await map({
    op: "settings",
    settings: { ...(await view()).settings, enabled: true, sceneChat: true },
  });
  const tiles = Array(25).fill(0);
  await map({
    op: "publish",
    scenes: ["hall", "cellar"].map((key) => ({
      id: key,
      name: key,
      width: 5,
      height: 5,
      ground: tiles,
      objects: tiles,
      rugs: tiles,
      props: tiles,
      blocked: tiles,
    })),
  });
  const deploy = async (characterId: string, scene: string, x: number) =>
    map({ op: "deploy", id: `investigator:${characterId}`, scene, x, y: 1 });
  await deploy(first.characterId, "hall", 1);
  await deploy(second.characterId, "cellar", 2);
  await post(base + "/start", kp, {});
  const npc = await post(
    base + "/npcs",
    kp,
    { name: "密室哨兵", skills: [{ name: "追查足迹", value: 65 }] },
    201,
  );
  const secret = {
    type: "npc",
    npcId: npc.id,
    kind: "skill",
    key: npc.skills[0].id,
    bonus: 1,
    hidden: true,
  };
  const create = (a: object, b: object) => ({
    first: a,
    second: b,
    title: "入口遭遇",
    operationId: randomUUID(),
  });
  const list = async (who: Who): Promise<OpposedView[]> => data(await req(path, who)).items;
  const lookup = async (who: Who, opId: string) => {
    const item = (await list(who)).find((v) => v.id === opId);
    assert.ok(item);
    return item;
  };
  const commands = (v: OpposedView) => `${path}/${v.id}/commands`;
  const cmd = (v: OpposedView, action: string, extra: object = {}) => ({
    operationId: randomUUID(),
    version: v.version,
    action,
    ...extra,
  });
  const act = async (
    v: OpposedView,
    who: Who,
    action: string,
    extra: object = {},
  ): Promise<OpposedView> => post(commands(v), who, cmd(v, action, extra));
  const checks = db.collection<Opposed>("coc7OpposedChecks"),
    messages = db.collection<Message>("coc7Messages"),
    cards = db.collection<Card>("coc7Characters");
  const luck = async () => (await cards.findOne({ _id: first.characterId }))!.resources.luck;
  await t.test(
    "同桌本人发起、不可指定对手卡值、KP 可代掷和提前终止；同号并发仅落一次",
    async () => {
      await post(path, alice, create(first, secret), 403);
      await post(path, observer, create(first, second), 403);
      await post(path, alice, create(first, { ...second, target: 97 }), 400);
      await post(path, kp, create(first, { ...secret, npcId: randomUUID() }), 404);
      const input = create(first, second);
      const responses = await Promise.all([req(path, alice, input), req(path, alice, input)]);
      responses.sort((a, b) => b.statusCode - a.statusCode);
      const v: OpposedView = data(responses[0], 201);
      assert.deepEqual(data(responses[1]), v);
      assert.equal(v.second.target, undefined);
      assert.equal(v.second.canRoll, false);
      assert.equal((await lookup(bob, v.id)).second.canRoll, true);
      await post(commands(v), alice, cmd(v, "roll", { side: "second" }), 403);
      await post(commands(v), bob, cmd(v, "cancel"), 403);
      const roll = cmd(v, "roll", { side: "first" });
      const [a, b] = await Promise.all([post(commands(v), kp, roll), post(commands(v), kp, roll)]);
      assert.deepEqual(a, b);
      assert.equal(await messages.countDocuments({ "roll.opposedId": v.id }), 1);
      assert.equal(a.first.confirmed, true);
      await post(commands(v), kp, cmd(v, "cancel"), 409);
      const bad = await req(commands(v), kp, { ...roll, side: "second" });
      assert.equal(bad.statusCode, 409, bad.body);
      assert.equal(bad.json().error.code, "COC_OPERATION_CONFLICT");
      const cancelled = await act(a, kp, "cancel");
      assert.equal(cancelled.status, "cancelled");
      await post(commands(v), bob, cmd(cancelled, "roll", { side: "second" }), 409);
      await post(base + "/dice", alice, { operationId: randomUUID(), count: 1, sides: 100 }, 201);
    },
  );
  await t.test("暗骰不发通用消息、不改变公开视图，燃运只扣一次，手裁先于单独揭示", async () => {
    let rolled: OpposedView | undefined;
    for (let attempt = 0; attempt < 12; attempt++) {
      const v: OpposedView = await post(
        path,
        kp,
        { ...create(first, secret), title: "深潜者密道" },
        201,
      );
      const before = await lookup(alice, v.id);
      const number = await messages.countDocuments({ scenarioId: id });
      const hidden = await act(v, kp, "roll", { side: "second" });
      assert.equal(hidden.second.target, 65);
      assert.ok(hidden.second.value);
      assert.equal(await messages.countDocuments({ scenarioId: id }), number);
      assert.deepEqual(await lookup(alice, v.id), before);
      assert.deepEqual(before.second, {
        hidden: true,
        canRoll: false,
        canConfirm: false,
        canLuck: false,
      });
      assert.equal(before.title, "暗骰对抗");
      const raw = await checks.findOne({ _id: v.id });
      const ledger = "/dice/rolls/" + raw!.second.diceId;
      assert.equal(data(await req(ledger, kp)).visibility, "private");
      for (const reader of [alice, bob, observer]) {
        data(await req(ledger, reader), 404);
        assert.doesNotMatch(
          JSON.stringify(await lookup(reader, v.id)),
          /密室哨兵|追查足迹|深潜者密道/,
        );
      }
      const own = await act(before, alice, "roll", { side: "first" });
      if (own.first.canLuck) {
        rolled = own;
        break;
      }
      assert.equal(own.first.confirmed, true);
    }
    assert.ok(rolled);
    const messageId = rolled.first.messageId!;
    const url = base + "/rolls/" + messageId;
    const spend = { operationId: randomUUID(), amount: 1 };
    const initial = await luck();
    const blocked = await req(url + "/push", alice, {
      operationId: randomUUID(),
      action: "request",
    });
    assert.equal(blocked.statusCode, 409, blocked.body);
    assert.equal(blocked.json().error.code, "COC_PUSH_FORBIDDEN");
    await post(url + "/luck", bob, spend, 403);
    const changed = await post(url + "/luck", alice, spend);
    assert.deepEqual(await post(url + "/luck", alice, spend), changed);
    assert.equal(changed.roll.growthEligible, false);
    assert.equal(changed.roll.opposedId, rolled.id);
    assert.equal(await luck(), initial - 1);
    const updated = await lookup(alice, rolled.id);
    assert.equal(updated.first.value, rolled.first.value! - 1);
    assert.equal(updated.first.luckSpent, 1);
    assert.equal(updated.first.canLuck, false);
    assert.equal(updated.first.canConfirm, true);
    await post(commands(updated), alice, cmd(rolled, "confirm", { side: "first" }), 409);
    const closed = await act(updated, alice, "confirm", { side: "first" });
    assert.equal(closed.outcome, undefined);
    const judged = await act(await lookup(kp, closed.id), kp, "rule", {
      outcome: "second",
      note: "守卫察觉",
    });
    const safe = await lookup(alice, closed.id);
    assert.equal(safe.outcome, "second");
    assert.equal(safe.note, "守卫察觉");
    assert.equal(safe.second.value, undefined);
    assert.doesNotMatch(
      (await req(base + "/messages", observer)).body,
      /密室哨兵|追查足迹|深潜者密道/,
    );
    await post(commands(safe), alice, cmd(safe, "reveal"), 403);
    const shown = await act(judged, kp, "reveal");
    assert.equal(shown.revealed, true);
    assert.equal((await lookup(alice, closed.id)).second.value, judged.second.value);
    data(
      await req("/dice/rolls/" + (await checks.findOne({ _id: closed.id }))!.second.diceId, alice),
      404,
    );
  });
  await t.test("环境双败 KP 可加赛，低者胜；重放不重掷，双暗仅 KP 可见", async () => {
    const env = { type: "environment", name: "门锁", target: 0 };
    const hidden = { ...env, hidden: true };
    const only = await post(path, kp, create(hidden, hidden), 201);
    for (const user of [alice, observer])
      assert.ok(!(await list(user)).some((v) => v.id === only.id));
    for (let i = 0; i < 10; i++) {
      let o: OpposedView = await post(path, kp, create(env, { ...env, name: "门闩" }), 201);
      o = await act(o, kp, "roll", { side: "first" });
      o = await act(o, kp, "roll", { side: "second" });
      if (o.first.passed || o.second.passed) continue;
      assert.equal(o.status, "tie_pending_kp");
      const tie = cmd(o, "tie_break");
      const done = await post(commands(o), kp, tie);
      assert.deepEqual(await post(commands(o), kp, tie), done);
      const delta = done.first.tieValue - done.second.tieValue;
      assert.equal(done.outcome, delta < 0 ? "first" : delta > 0 ? "second" : undefined);
      assert.equal(done.round, 2);
      assert.equal((await checks.findOne({ _id: o.id }))?.ties.length, 1);
      return;
    }
    assert.fail("未得到双败样本");
  });
  await t.test("本人先掷可自行确认，暗骰后投不泄露进度；确认后不能燃运", async () => {
    const invitation = await post(path, kp, create(first, secret), 201);
    const mine = await act(invitation, alice, "roll", { side: "first" });
    const before = mine.first.canConfirm
      ? await act(mine, alice, "confirm", { side: "first" })
      : mine;
    const initial = await luck();
    await post(
      base + `/rolls/${mine.first.messageId}/luck`,
      alice,
      { operationId: randomUUID(), amount: 1 },
      409,
    );
    assert.equal(await luck(), initial);
    const done = await act(await lookup(kp, mine.id), kp, "roll", { side: "second" });
    assert.deepEqual(await lookup(alice, mine.id), before);
    assert.equal((await checks.findOne({ _id: mine.id }))?._luckReservation, undefined);
    const ruled = await act(done, kp, "rule", { outcome: "unchanged" });
    assert.equal(ruled.note, "");
    assert.equal((await lookup(alice, mine.id)).outcome, "unchanged");
  });
  await t.test("场景严格限制现有及历史受众，离场后不能重放或燃运，封存后只读", async () => {
    const invited = await post(path, kp, { ...create(first, secret), scene: "hall" }, 201);
    assert.ok(!(await list(bob)).some((o) => o.id === invited.id));
    const body = cmd(invited, "roll", { side: "first" });
    const rolled = await post(commands(invited), alice, body);
    assert.equal(rolled.scene, "hall");
    await deploy(second.characterId, "hall", 2);
    assert.ok(!(await list(bob)).some((o) => o.id === invited.id));
    await deploy(first.characterId, "cellar", 1);
    assert.ok(!(await list(alice)).some((o) => o.id === invited.id));
    await post(commands(invited), alice, body, 404);
    await post(
      base + `/rolls/${rolled.first.messageId}/luck`,
      alice,
      { operationId: randomUUID(), amount: 1 },
      403,
    );
    await post(base + "/end", kp, {});
    await post(commands(invited), kp, cmd(rolled, "cancel"), 409);
    assert.equal((await lookup(alice, invited.id)).first.canConfirm, false);
    assert.ok(!(await list(bob)).some((o) => o.id === invited.id));
  });
});
