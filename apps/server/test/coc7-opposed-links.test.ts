import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildApp } from "../src/app.js";
import type { Message } from "../src/coc7/api.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";

type Who = { token: string; user: { id: string } };
type Chat = Pick<Message, "kind" | "content" | "roll"> & { id: string };
const ref = (m: Chat) => ({ messageId: m.id, value: m.roll.value ?? m.roll.total });
const link = (a: Chat, b: Chat, outcome = "unchanged") => ({
  operationId: randomUUID(),
  first: ref(a),
  second: ref(b),
  outcome,
});

test("CoC7：KP 可选关联两次公开百分骰，仅追加裁定", { timeout: 120000 }, async (t) => {
  const dbName = "triangle_opposed_" + randomUUID().replaceAll("-", "");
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
  const password = "Opposed-test-4179!";
  const passwordHash = await hashPassword(password);
  async function account(displayName: string, role: UserDoc["role"]): Promise<Who> {
    const email = randomUUID() + "@opposed.test";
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
  const kp = await account("本桌守密人", "gm");
  const player = await account("玩家", "player");
  async function start(title: string, scenes = false) {
    const { id } = await post("/coc7/scenarios", kp, { title, capacity: 2 }, 201);
    const path = `/coc7/scenarios/${id}`;
    const batch = await post("/coc7/generation-batches", player, undefined, 201);
    const card = await post(
      "/coc7/characters",
      player,
      {
        batchId: batch.id,
        method: "random",
        choice: 0,
        profile: { name: "调查员甲", age: 25, occupationId: "occ-2" },
      },
      201,
    );
    await post(path + "/join", player, { characterId: card.id });
    await post(`${path}/reviews/${player.user.id}`, kp, {
      characterId: card.id,
      cardVersion: card.version,
      decision: "approved",
    });
    const tactical = `/tables/${id}/tactical`;
    const view = () => req("GET", tactical, kp).then((r) => data(r));
    const act = async (action: object) =>
      post(tactical, kp, { version: (await view()).version, action });
    if (scenes) {
      await act({
        op: "settings",
        settings: { ...(await view()).settings, enabled: true, sceneChat: true },
      });
      const tiles = Array(25).fill(0);
      await act({
        op: "publish",
        scenes: ["hall", "cellar"].map((id) => ({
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
      await act({ op: "deploy", id: `investigator:${card.id}`, scene: "cellar", x: 1, y: 1 });
    }
    await post(path + "/start", kp);
    return { id, path, card, act };
  }
  const { id, path, card, act } = await start("码头夺枪", true);
  const messages = async (who = player): Promise<Chat[]> =>
    data(await req("GET", path + "/messages", who)).items;
  const submit = (payload: object, who = kp) => req("POST", path + "/opposed-links", who, payload);
  const refused = async (payload: object, status: number, code: string, who = kp) => {
    const r = await submit(payload, who);
    assert.equal(r.statusCode, status, r.body);
    assert.equal(r.json().error.code, code);
  };
  const custom = (who: Who, extra: object = {}, base = path) =>
    post(base + "/dice", who, { operationId: randomUUID(), count: 1, sides: 100, ...extra }, 201);
  const free = async (expression = "1d100") => {
    const record = await post(
      "/dice/rolls",
      player,
      {
        tableId: id,
        expression,
        visibility: "table",
        purpose: "夺枪",
      },
      201,
    );
    const message = (await messages()).find((m) => m.roll?.diceRollId === record.id);
    assert.ok(message);
    return message;
  };
  const npc = await post(
    path + "/npcs",
    kp,
    {
      name: "看守",
      stats: { STR: 50, SIZ: 50, DEX: 50, CON: 50 },
      hp: 10,
      hpMax: 10,
      skills: [{ name: "格斗：斗殴", value: 40 }],
      weapons: [],
    },
    201,
  );

  await t.test("自由骰不必关联即可开战；结战后继续调查，战斗技能骰仍不能关联", async () => {
    const raw = await free();
    await custom(kp);
    let battle = (
      await post(path + "/combat/start", kp, {
        operationId: randomUUID(),
        mode: "manual",
        members: [
          { kind: "investigator", id: card.id, side: "甲" },
          { kind: "npc", id: npc.id, side: "乙" },
        ],
      })
    ).combat;
    assert.equal(battle.status, "active");
    const command = async (action: string, args: object = {}) => {
      battle = (
        await post(path + "/combat/commands", kp, {
          operationId: randomUUID(),
          combatId: battle.combatId,
          version: battle.version,
          action,
          ...args,
        })
      ).combat;
    };
    await command("attack", { target: battle.order[1] });
    await command("respond", { defense: "none" });
    // Either side can win initiative. Look up the public roll even if no confirmation is pending.
    const attack = (await messages()).find(
      (m) => m.roll?.combatId === battle.combatId && m.roll.kind === "skill",
    );
    assert.ok(attack);
    if (battle.pending) await command("mode", { mode: "narrative" });
    if (battle.status === "active") await command("end");
    assert.equal(battle.status, "ended");
    await post(path + "/messages", player, { content: "继续调查码头" }, 201);
    await refused(link(raw, attack), 409, "COC_OPPOSED_ROLL");
  });

  await t.test("两枚裸骰无需目标值：双败夺枪只追加一次系统裁定，不改原骰或角色卡", async () => {
    const first = await free();
    const second = await custom(kp, { purpose: "护枪" });
    const before = await messages();
    const room = () => req("GET", path + "/room", player).then((r) => data(r));
    const snapshot = await room();
    const payload = { ...link(first, second, "setback"), note: "双方夺枪失败，枪落入水中" };
    const responses = await Promise.all([submit(payload), submit(payload)]);
    responses.sort((a, b) => b.statusCode - a.statusCode);
    const result = data(responses[0], 201);
    assert.deepEqual(data(responses[1]), result);
    assert.deepEqual(data(await submit(payload)), result);
    assert.equal(result.kind, "system");
    assert.equal(result.authorRole, "gm");
    assert.ok(result.content.includes(`调查员甲（${first.roll.total}）`));
    assert.ok(result.content.includes(`守密人（${second.roll.total}）`));
    assert.match(result.content, /双方受挫.*双方夺枪失败，枪落入水中/);
    assert.equal(result.roll, undefined);
    assert.equal(result._opposedLink, undefined);
    assert.equal(result._requestHash, undefined);
    await refused({ ...payload, outcome: "first" }, 409, "COC_OPERATION_CONFLICT");
    await refused({ ...payload, note: "改写" }, 409, "COC_OPERATION_CONFLICT");
    const after = await messages();
    assert.deepEqual(
      after.filter((m) => m.id === result.id),
      [result],
    );
    assert.deepEqual(
      after.filter((m) => m.id !== result.id),
      before,
    );
    assert.deepEqual((await room()).characters, snapshot.characters);
  });

  await t.test("技能与属性可直接裁定，无须理由；拒绝过期值、重复来源和越权操作", async () => {
    const skill = await post(
      path + "/rolls",
      player,
      {
        kind: "skill",
        key: "left-25",
        purpose: "查看四周",
      },
      201,
    );
    const strength = await post(
      `${path}/npcs/${npc.id}/rolls`,
      kp,
      {
        kind: "attribute",
        key: "STR",
        purpose: "强行闯入",
        audience: "table",
      },
      201,
    );
    const payload = link(skill, strength, "second");
    const observer = await account("旁观 GM", "gm");
    await refused(payload, 403, "COC_KEEPER", player);
    await refused(payload, 403, "COC_ROOM", observer);
    await refused(link(skill, skill), 409, "COC_OPPOSED_DUPLICATE");
    for (const side of ["first", "second"] as const) {
      const source = payload[side];
      await refused(
        { ...payload, [side]: { ...source, value: source.value === 100 ? 99 : 100 } },
        409,
        "COC_OPPOSED_STALE",
      );
    }
    await refused({ ...payload, first: { ...payload.first, target: 99 } }, 400, "VALIDATION_ERROR");
    await refused({ ...payload, note: "甲".repeat(501) }, 400, "VALIDATION_ERROR");
    const result = data(await submit(payload), 201);
    assert.match(result.content, /乙方胜/);
    assert.doesNotMatch(result.content, /备注|undefined/);
    await refused(payload, 403, "COC_KEEPER", player);
  });

  await t.test("裁定后玩家仍可燃运，已发布的点数不变，新裁定须引用燃运后的点数", async () => {
    // Use an actual player check and its dice ledger. Criticals, fumbles and rolls ≤ 2 cannot spend 1.
    const roll = () =>
      post(path + "/rolls", player, { kind: "attribute", key: "STR", purpose: "推开石门" }, 201);
    let check = await roll();
    for (let i = 0; i < 20 && (check.roll.value <= 2 || check.roll.level === "fumble"); i++)
      check = await roll();
    const before = check.roll.value;
    const opponent = await custom(kp);
    const original = link(check, opponent, "first");
    const published = data(await submit(original), 201);
    assert.ok(published.content.includes(`调查员甲（${before}）`));
    const balance = async () =>
      data(await req("GET", `/coc7/characters/${card.id}`, player)).resources.luck;
    const luck = await balance();
    const spent = await post(`${path}/rolls/${check.id}/luck`, player, {
      operationId: randomUUID(),
      amount: 1,
    });
    assert.equal(spent.roll.luck.originalValue, before);
    assert.equal(spent.roll.value, before - 1);
    assert.equal(await balance(), luck - 1);
    const history = await messages();
    assert.deepEqual(
      history.find((m) => m.id === published.id),
      published,
    );
    assert.equal(history.find((m) => m.id === check.id)?.roll.value, before - 1);
    assert.deepEqual(data(await submit(original)), published);
    await refused({ ...original, operationId: randomUUID() }, 409, "COC_OPPOSED_STALE");
    const revised = data(await submit(link(spent, opponent, "custom")), 201);
    assert.ok(revised.content.includes(`调查员甲（${before - 1}）`));
  });

  await t.test("同桌公开记录以外的骰不可见；非百分骰、复合自由骰、理智与幸运不参与", async () => {
    const raw = await custom(kp);
    const secret = await post(
      `${path}/npcs/${npc.id}/rolls`,
      kp,
      {
        kind: "attribute",
        key: "STR",
        purpose: "秘密行动",
      },
      201,
    );
    assert.equal(secret.visibility, "keeper");
    const whisper = await custom(player, {}, `${path}/whispers/${kp.user.id}`);
    const another = await start("另一桌");
    const foreign = await custom(kp, {}, another.path);
    // Current clients cannot retract dice. Exercise an old retracted record that still has a roll.
    const removed = await custom(player);
    const updated = await db
      .collection<Message>("coc7Messages")
      .updateOne({ _id: removed.id, scenarioId: id }, { $set: { retractedAt: new Date() } });
    assert.equal(updated.matchedCount, 1);
    for (const hidden of [secret, whisper, foreign, removed])
      await refused(link(hidden, raw), 404, "COC_MESSAGE");
    for (const kind of ["sanity", "luck"]) {
      const special = await post(path + "/rolls", player, { kind, purpose: "特殊检定" }, 201);
      await refused(link(raw, special), 409, "COC_OPPOSED_ROLL");
    }
    for (const invalid of [
      await custom(player, { sides: 20 }),
      await custom(player, { count: 2, sides: 10 }),
      await free("1d100+1-1"),
    ])
      await refused(link(invalid, raw), 409, "COC_OPPOSED_ROLL");
  });

  await t.test("同场景发布不扩散到全桌；跨频道或新增听众时拒绝发布", async () => {
    const hall = await custom(kp, { scene: "hall" });
    const other = await custom(kp, { scene: "hall" });
    const cellar = await custom(kp, { scene: "cellar" });
    await refused(link(hall, cellar), 409, "COC_OPPOSED_CHANNEL");
    await refused(link(await custom(player), hall), 409, "COC_OPPOSED_CHANNEL");
    const result = data(await submit(link(hall, other)), 201);
    assert.equal(result.scene.id, "hall");
    assert.match(result.content, /维持现状/);
    assert.ok(!(await messages()).some((m) => m.id === result.id));
    await act({ op: "deploy", id: `investigator:${card.id}`, scene: "hall", x: 1, y: 1 });
    const fresh = await custom(player, { scene: "hall" });
    await refused(link(fresh, hall), 409, "COC_OPPOSED_AUDIENCE");
    assert.ok(!(await messages()).some((m) => m.id === result.id));
  });

  await t.test("封存后不可再追加裁定", async () => {
    const payload = link(await custom(kp), await custom(player));
    await post(path + "/end", kp);
    await refused(payload, 409, "COC_ROOM_CLOSED");
  });
});
