import assert from "node:assert/strict";
import crypto, { randomUUID } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import test, { type TestContext } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { buildApp } from "../src/app.js";
import type { CombatActor, CombatPending } from "../src/coc7/combat-rules.js";
import type { ExperienceView } from "../src/coc7/experience-schema.js";
import { blankBackpack } from "../src/coc7/sheet.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";

type Who = { token: string; user: { id: string } };
type Battle = {
  combatId: string;
  status: string;
  version: number;
  actors: CombatActor[];
  order: string[];
  index: number;
  pending: CombatPending | null;
};
type Line = {
  content: string;
  roll?: { combatId?: string; kind: string; expression?: string; total?: number };
};

// Only substitute the requested d10 faces for one HTTP call, never the combat result,
// messages or resource writes. The test runner isolates this file in its own process.
async function withD10<T>(t: TestContext, faces: number[], run: () => Promise<T>) {
  const original = crypto.randomInt;
  const dice = t.mock.method(crypto, "randomInt", (min: number, max: number) => {
    if (min !== 1 || max !== 11) return original(min, max);
    const face = faces.shift();
    assert.ok(face && face <= 10, "出现了意料之外的 D10");
    return face;
  });
  syncBuiltinESMExports();
  try {
    const result = await run();
    assert.deepEqual(faces, [], "缺少预期中的 D10");
    return result;
  } finally {
    dice.mock.restore();
    syncBuiltinESMExports();
  }
}

test("CoC7：进阶战斗的跨身份裁定与资源记账", { timeout: 120000 }, async (t) => {
  const dbName = "triangle_adv_combat_" + randomUUID().replaceAll("-", "");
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
      ...(payload && { payload }),
    });
  async function data(path: string, who?: Who, payload?: object, status = 200) {
    const r = await req(path, who, payload);
    assert.equal(r.statusCode, status, `${path}: ${r.body}`);
    return r.json().data;
  }
  async function denied(path: string, who: Who, payload: object, status = 409, code?: string) {
    const r = await req(path, who, payload);
    assert.equal(r.statusCode, status, `${path}: ${r.body}`);
    if (code) assert.equal(r.json().error.code, code, r.body);
  }
  const password = "Test-Combat-874!";
  const passwordHash = await hashPassword(password);
  async function login(displayName: string, role: UserDoc["role"]): Promise<Who> {
    const email = randomUUID() + "@battle.test";
    await db.collection<UserDoc>("users").insertOne({
      _id: randomUUID(),
      email,
      displayName,
      role,
      passwordHash,
      createdAt: new Date(),
    });
    return data("/auth/login", undefined, { email, password });
  }
  const kp = await login("本桌 KP", "gm"),
    alice = await login("甲", "player"),
    bob = await login("乙", "player"),
    outsider = await login("旁观者", "player");
  const table = await data("/coc7/scenarios", kp, { title: "仓库交火", capacity: 2 }, 201);
  const base = `/coc7/scenarios/${table.id}`,
    path = base + "/combat",
    commands = path + "/commands";
  async function enroll(who: Who, name: string) {
    const batch = await data("/coc7/generation-batches", who, {}, 201);
    const card = await data(
      "/coc7/characters",
      who,
      {
        batchId: batch.id,
        method: "random",
        choice: 0,
        profile: {
          name,
          age: 25,
          occupationId: "occ-2",
          skills: [{ id: "left-37", specialty: "冲锋枪", personal: 40 }],
          backpack: {
            ...blankBackpack(),
            weapons: [
              { typeId: "unarmed", name: "肉搏" },
              { typeId: "weapon-81", name: "汤普森冲锋枪", skillId: "left-37" },
              { typeId: "weapon-62", name: "12号泵动霰弹枪" },
              null,
              null,
              null,
            ],
          },
        },
      },
      201,
    );
    await data(base + "/join", who, { characterId: card.id });
    await data(base + "/reviews/" + who.user.id, kp, {
      characterId: card.id,
      cardVersion: card.version,
      decision: "approved",
    });
    return { kind: "investigator", id: card.id as string };
  }
  const a = await enroll(alice, "射手甲"),
    b = await enroll(bob, "调查员乙");
  await data(base + "/start", kp, {});
  const npc = await data(
    base + "/npcs",
    kp,
    {
      name: "铁甲守卫",
      stats: { DEX: 5, CON: 80 },
      hp: 200,
      hpMax: 200,
      armor: "2",
      damageBonus: "0",
      weapons: [{ name: "警棍", skill: "斗殴", value: 70, damage: "5" }],
    },
    201,
  );
  const shooter = `investigator:${a.id}`,
    defender = `investigator:${b.id}`,
    target = `npc:${npc.id}`;
  const guard = { kind: "npc", side: "B", id: npc.id };
  const gunner = (capacity = 50, rounds = 50) => ({
    ...a,
    side: "A",
    weapon: 1,
    readyFirearm: true,
    ammo: [{ slot: 1, capacity, rounds, reserve: 10 }],
  });
  const deploy = (members: object[], extra: object = {}) => ({
    operationId: randomUUID(),
    mode: "manual",
    members,
    ...extra,
  });
  const view = async (who = kp): Promise<Battle> => (await data(path, who)).combat;
  const card = (who = alice) => data("/coc7/characters/" + (who === alice ? a.id : b.id), who);
  const luck = (id: string) => `${base}/rolls/${id}/luck`;
  const spend = () => ({ operationId: randomUUID(), amount: 1 });
  async function start(ctx: TestContext, members: object[] = [gunner(), guard], extra = {}) {
    let battle: Battle = (await data(path + "/start", kp, deploy(members, extra))).combat;
    const command = (action: string, fields: object = {}) => ({
      operationId: randomUUID(),
      combatId: battle.combatId,
      version: battle.version,
      action,
      ...fields,
    });
    async function send(who: Who, body: object) {
      battle = (await data(commands, who, body)).combat;
      return battle;
    }
    const act = (who: Who, action: string, fields: object = {}) =>
      send(who, command(action, fields));
    const actor = (key: string) => battle.actors.find((actor) => actor.key === key)!;
    const lines = async (): Promise<Line[]> => (await data(base + "/messages", alice)).items;
    ctx.after(async () => {
      battle = await view();
      if (battle.status === "active") {
        if (battle.pending) await act(kp, "mode", { mode: "narrative" });
        await act(kp, "end");
      }
    });
    return {
      command,
      send,
      act,
      actor,
      lines,
      gun: () => actor(shooter).weapons.find((w) => w.slot === 1)!,
      state: () => battle,
      refresh: async () => (battle = await view()),
      damage: async () =>
        (await lines()).filter(
          (m) => m.roll?.combatId === battle.combatId && m.roll.kind === "damage",
        ),
    };
  }

  const preview = await data(path + "/options", kp);
  const option = preview.actors.find((item: CombatActor) => item.key === shooter);
  const playerBuild: number = option.build;
  assert.ok(Number.isInteger(playerBuild));
  await t.test("弹鼓需显式部署，不能推定满弹或越权读取；瞄准与急装消耗行动", async (ctx) => {
    assert.equal(option.eligible, true);
    assert.deepEqual(option.weapons[1].capacities, [20, 30, 50]);
    assert.deepEqual(option.weapons[2].segments, ["4D6", "2D6", "1D6"]);
    await denied(path + "/start", alice, deploy([gunner(), guard]), 403);
    await denied(path + "/start", kp, deploy([{ ...gunner(), ammo: [] }, guard]));
    await denied(path + "/start", kp, deploy([gunner(40, 15), guard]));
    await denied(path + "/start", kp, deploy([gunner(20, 21), guard]));
    const f = await start(ctx, [gunner(30, 14), guard]);
    assert.equal(f.gun().capacity, 30);
    assert.equal(f.gun().rounds, 14);
    assert.equal(f.gun().skill, 55);
    assert.equal(f.gun().malfunction, 96);
    assert.ok((await view(bob)).actors.every((actor) => !("weapons" in actor)));
    const aim = f.command("aim", { target, reason: "对准守卫的右肩", tactics: ["aim"] });
    await denied(commands, bob, aim, 403);
    const aimed = await f.send(alice, aim);
    assert.equal(aimed.order[aimed.index], target);
    assert.equal(f.gun().rounds, 14);
    assert.ok((await f.lines()).some((m) => m.content.includes("对准守卫的右肩")));
    await f.act(kp, "pass");
    const reload = await f.act(alice, "reload", { weapon: 1, tactics: ["quick_reload"] });
    assert.equal(reload.order[reload.index], target);
    assert.equal(f.gun().rounds, 24);
    assert.equal(f.gun().reserve, 0);
    assert.equal((await card()).ammunition[1].rounds, 24);
  });

  await t.test("霰弹须明确选段，远程第二段掷 2D6；重放不重复扣弹或结算", async (ctx) => {
    const f = await start(ctx, [{ ...a, weapon: 2, side: "A" }, guard]);
    const shot = { target, weapon: 2, range: "long", tactics: ["cover", "prone", "melee"] };
    await denied(commands, alice, f.command("attack", shot));
    const fire = f.command("attack", { ...shot, segment: 1 });
    const response = await f.send(alice, fire);
    assert.equal(response.pending?.segment, 1);
    assert.deepEqual(response.pending?.tactics, shot.tactics);
    assert.deepEqual(await f.send(alice, fire), response);
    assert.equal(f.actor(shooter).weapons[2].rounds, 4);
    await denied(commands, kp, f.command("respond", { defense: "maneuver" }));
    const rolled = await withD10(ctx, [2, 1], () => f.act(kp, "respond", { defense: "none" }));
    assert.equal(rolled.pending?.attackRoll?.difficulty, "hard");
    assert.equal(rolled.pending?.attackRoll?.success, true);
    const before = f.actor(target).hp;
    const confirm = f.command("confirm");
    const done = await f.send(kp, confirm);
    assert.equal(done.pending, null);
    assert.deepEqual(await f.send(kp, confirm), done);
    const damage = await f.damage();
    assert.deepEqual(
      damage.map((line) => line.roll?.expression),
      ["2D6"],
    );
    assert.equal(f.actor(target).hp, before - (damage[0].roll!.total! - 2));
    assert.equal((await card()).ammunition[2].rounds, 4);
  });

  const disarm = { target, intent: "disarm", reason: "拨开警棍" };
  const melee = { ...a, side: "A" };
  async function growthFor(messageId: string, who = kp) {
    const cards: ExperienceView[] = (await data(base + "/experience", who)).cards;
    return cards.flatMap(({ cardId, skills }) =>
      skills.flatMap(({ skillId, specialty, sources }) =>
        sources
          .filter((s) => s.sourceId === `roll:${messageId}`)
          .map(({ status }) => ({ cardId, skillId, specialty, status })),
      ),
    );
  }
  for (const build of [undefined, playerBuild + 3]) {
    await t.test(
      `敌人体格${build === undefined ? "未知" : "高出 3 "}时拦截常规战技，仍可切换口头裁定`,
      async (ctx) => {
        const f = await start(ctx, [melee, { ...guard, build }]);
        const initial = f.state();
        assert.equal(f.actor(target).build, build);
        await denied(commands, alice, f.command("maneuver", disarm), 409, "COC_MANEUVER_BUILD");
        assert.deepEqual(await view(), initial);
        assert.equal((await f.act(kp, "mode", { mode: "narrative" })).pending, null);
      },
    );
  }
  for (const build of [1, 2]) {
    await t.test(`体格高出 ${build} 自动惩罚；成功缴械只叙述，不扣血、不改装备`, async (ctx) => {
      const f = await start(ctx, [melee, { ...guard, build: playerBuild + build }]);
      const before = f.actor(target);
      await denied(commands, alice, f.command("maneuver", { target, intent: "custom" }));
      await denied(commands, bob, f.command("maneuver", disarm), 403);
      const response = await f.act(alice, "maneuver", disarm);
      assert.equal(response.pending?.intent, "disarm");
      assert.equal(response.pending?.reason, disarm.reason);
      assert.equal(response.pending?.phase, "response");
      await denied(commands, alice, f.command("respond", { defense: "none" }), 403);
      const rolled = await withD10(ctx, build === 1 ? [2, 1, 1] : [2, 1, 1, 1], () =>
        f.act(kp, "respond", { defense: "none" }),
      );
      assert.equal(rolled.pending?.attackRoll?.bonus, -build);
      assert.equal(rolled.pending?.attackRoll?.success, true);
      const messageId = rolled.pending.attackMessageId;
      assert.ok(messageId);
      assert.deepEqual(await growthFor(messageId), []);
      const confirm = f.command("confirm");
      await f.send(kp, confirm);
      await f.send(kp, confirm);
      assert.deepEqual(await growthFor(messageId), [
        { cardId: a.id, skillId: "left-33", specialty: "斗殴", status: "candidate" },
      ]);
      assert.deepEqual(await growthFor(messageId, alice), []);
      assert.equal(f.actor(target).hp, before.hp);
      assert.deepEqual(f.actor(target).weapons, before.weapons);
      assert.deepEqual(await f.damage(), []);
      assert.ok((await f.lines()).some((m) => /缴械.*成功/.test(m.content)));
    });
  }
  await t.test("战技反制按防守者的体格差判定，反制获胜不造成普通反击伤害", async (ctx) => {
    const f = await start(ctx, [melee, { ...guard, build: playerBuild - 2 }]);
    const hp = f.actor(shooter).hp;
    await f.act(alice, "attack", { target });
    const rolled = await withD10(ctx, [1, 1, 1, 1, 3, 7], () =>
      f.act(kp, "respond", { defense: "maneuver", intent: "restrain" }),
    );
    assert.equal(rolled.pending?.defenseRoll?.bonus, -2);
    assert.equal(rolled.pending?.defenseRoll?.success, true);
    assert.equal(rolled.pending?.attackRoll?.success, false);
    await f.act(kp, "confirm");
    assert.ok((await f.lines()).some((line) => /战技反制成功/.test(line.content)));
    assert.equal(f.actor(shooter).hp, hp);
    assert.deepEqual(await f.damage(), []);
  });

  await t.test("普通反击击败战技仍结算武器伤害", async (ctx) => {
    const f = await start(ctx, [
      { ...melee, armor: 4 },
      { ...guard, build: playerBuild },
    ]);
    const hp = f.actor(shooter).hp;
    await f.act(alice, "maneuver", disarm);
    const rolls = await withD10(ctx, [1, 1, 3, 7], () =>
      f.act(kp, "respond", { defense: "fight_back" }),
    );
    assert.equal(rolls.pending?.attackRoll?.success, false);
    assert.equal(rolls.pending?.defenseRoll?.success, true);
    await f.act(kp, "confirm");
    assert.equal(f.actor(shooter).hp, hp - 1);
    assert.equal((await card()).resources.hp, hp - 1);
    assert.deepEqual(
      (await f.damage()).map((m) => m.roll?.total),
      [5],
    );
  });

  const auto = { target, fireMode: "full_auto", shots: 12, progressive: true };
  const noDefense = { defense: "none" };
  const misses = { fired: 5, hits: 0 };
  await t.test("NPC 自律不代选连射防守或确认命中；转口头裁定保留已经确认的耗弹", async (ctx) => {
    const f = await start(ctx, [gunner(), guard], { mode: "auto" });
    const pending = await f.act(alice, "attack", { ...auto, groupSize: 4 });
    assert.equal(pending.pending?.phase, "response");
    assert.equal(pending.pending?.groupSize, 4);
    await withD10(ctx, [3, 6], () => f.act(kp, "respond", noDefense));
    const confirmed = await f.act(kp, "confirm");
    assert.equal(confirmed.pending?.fired, 0);
    assert.equal(f.gun().rounds, 50);
    const first = f.command("volley", { fired: 4, hits: 0 });
    await withD10(ctx, [2, 6, 7], () => f.send(kp, first));
    const paused = await f.act(kp, "mode", { mode: "narrative" });
    assert.equal(paused.pending, null);
    assert.deepEqual(await f.send(kp, first), paused);
    assert.equal((await card()).ammunition[1].rounds, 46);
    await denied(commands, kp, f.command("volley", { fired: 4, hits: 0 }));
  });

  await t.test(
    "全自动按 5/5/2 分组；开启累进才逐组加罚，余组不能超射或补燃已结算骰",
    async (ctx) => {
      const f = await start(ctx);
      await denied(commands, alice, f.command("attack", { ...auto, shots: 51 }));
      await denied(commands, alice, f.command("attack", { ...auto, shots: 21, groupSize: 1 }));
      await denied(commands, alice, f.command("attack", { ...auto, shots: 101 }), 400);
      const response = await f.act(alice, "attack", auto);
      assert.equal(response.pending?.phase, "response");
      assert.equal(response.pending?.attackRoll, undefined);
      assert.equal(response.pending?.groupSize, 5);
      assert.equal(response.pending?.shots, 12);
      assert.equal(response.pending?.fireMode, "full_auto");
      assert.equal(response.pending?.progressive, true);
      assert.equal(f.gun().rounds, 50);
      await denied(commands, kp, f.command("volley", misses));
      const first = await withD10(ctx, [1, 6], () => f.act(kp, "respond", noDefense));
      assert.equal(first.pending?.attackRoll?.bonus, 0);
      assert.equal(first.pending?.groupIndex, 0);
      assert.equal(first.pending?.fired, 0);
      const one = f.command("volley", misses);
      await denied(commands, outsider, one, 403);
      await denied(commands, alice, one, 403);
      for (const invalid of [
        { fired: 6, hits: 0 },
        { fired: 4, hits: 5 },
        { fired: 4, hits: 1, impales: 2 },
      ])
        await denied(commands, kp, f.command("volley", invalid));
      assert.deepEqual(await view(), first);
      const second = await withD10(ctx, [2, 6, 7], () => f.send(kp, one));
      assert.equal(second.pending?.attackRoll?.bonus, -1);
      assert.equal(second.pending?.groupIndex, 1);
      assert.equal(second.pending?.fired, 5);
      assert.notEqual(first.pending?.attackMessageId, second.pending?.attackMessageId);
      assert.equal(f.gun().rounds, 45);
      const balance = (await card()).resources.luck;
      await denied(luck(first.pending!.attackMessageId!), alice, spend(), 409, "COC_LUCK_CLOSED");
      assert.equal((await card()).resources.luck, balance);
      assert.deepEqual(await f.send(kp, one), second);
      await denied(commands, kp, { ...one, hits: 1 });
      await denied(commands, kp, { ...one, operationId: randomUUID() }, 409, "COC_COMBAT_STALE");
      const third = await withD10(ctx, [3, 6, 7, 8], () => f.act(kp, "volley", misses));
      assert.equal(third.pending?.attackRoll?.bonus, -2);
      assert.equal(third.pending?.groupIndex, 2);
      assert.equal(third.pending?.fired, 10);
      assert.notEqual(second.pending?.attackMessageId, third.pending?.attackMessageId);
      await denied(commands, kp, f.command("volley", { fired: 3, hits: 0 }));
      const done = await f.act(kp, "volley", { fired: 2, hits: 0 });
      assert.equal(done.pending, null);
      assert.equal(done.order[done.index], target);
      assert.equal((await card()).ammunition[1].rounds, 38);
    },
  );

  await t.test("玩家先找掩体、燃运、确认才生成首组骰；双方确认不能替 KP 射击", async (ctx) => {
    const f = await start(ctx, [gunner(), { ...b, side: "B" }], {
      opening: { attacker: shooter, target: defender, awareness: "aware" },
    });
    const dodge = f.actor(defender).dodge;
    const before = (await card(bob)).resources.luck;
    await f.act(alice, "attack", { target: defender, fireMode: "burst", shots: 6 });
    const miss = dodge + 1;
    const cover = await withD10(ctx, [miss % 10 || 10, Math.floor(miss / 10) || 10], () =>
      f.act(bob, "respond", { defense: "dive" }),
    );
    assert.equal(cover.pending?.defenseRoll?.success, false);
    assert.equal(cover.pending?.groupSize, 3);
    assert.equal(f.actor(defender).skipAttack, true);
    assert.equal((await view(alice)).pending?.attackMessageId, undefined);
    await denied(commands, alice, f.command("confirm"), 403);
    await denied(commands, kp, f.command("volley", { fired: 3, hits: 0 }));
    const save = luck(cover.pending!.defenseMessageId!);
    const adjustment = spend();
    await denied(save, alice, adjustment, 403, "COC_LUCK_OWNER");
    await data(save, bob, adjustment);
    await data(save, bob, adjustment);
    assert.equal((await card(bob)).resources.luck, before - 1);
    const corrected = await f.refresh();
    assert.equal(corrected.pending?.defenseRoll?.success, true);
    assert.equal(corrected.pending?.attackRoll, undefined);
    const first = await withD10(ctx, [3, 6, 7], () => f.act(bob, "confirm"));
    assert.equal(first.pending?.attackRoll?.bonus, -1);
    assert.ok(first.pending?.attackMessageId);
    const confirmed = await f.act(alice, "confirm");
    assert.equal(confirmed.pending?.fired, 0);
    assert.equal(f.gun().rounds, 50);
    await denied(luck(first.pending.attackMessageId), alice, spend(), 409, "COC_LUCK_CLOSED");
    const second = await withD10(ctx, [4, 6, 7], () => f.act(kp, "volley", { fired: 3, hits: 0 }));
    assert.equal(second.pending?.attackRoll?.bonus, -1);
    assert.equal(second.pending?.defenseMessageId, cover.pending?.defenseMessageId);
    assert.ok(!second.pending?.confirmed.includes(shooter));
    await data(luck(second.pending!.attackMessageId!), alice, spend());
    assert.equal((await f.refresh()).pending?.attackRoll?.value, 73);
    const done = await f.act(kp, "volley", { fired: 1, hits: 0 });
    assert.equal(done.pending, null);
    assert.equal((await card()).ammunition[1].rounds, 46);
  });

  await t.test("快速连射可主动停火，仅扣已射；同操作重放不再生成骰", async (ctx) => {
    const f = await start(ctx);
    const response = await f.act(alice, "attack", { target, fireMode: "rapid", shots: 3 });
    assert.equal(response.pending?.groupSize, 1);
    await withD10(ctx, [3, 7], () => f.act(kp, "respond", noDefense));
    const stop = f.command("volley", { fired: 1, hits: 0, stop: true });
    const done = await f.send(kp, stop);
    assert.equal(done.pending, null);
    assert.deepEqual(await f.send(kp, stop), done);
    assert.equal((await card()).ammunition[1].rounds, 49);
    const rolls = (await f.lines()).filter((m) => m.roll?.combatId === done.combatId);
    assert.equal(rolls.length, 1);
  });

  await t.test("逐发减甲，第二组 98 故障强制停火，第三组两发不扣；重试不重复伤害", async (ctx) => {
    const f = await start(ctx);
    const hp = f.actor(target).hp;
    await f.act(alice, "attack", auto);
    await withD10(ctx, [3, 1], () => f.act(kp, "respond", noDefense));
    const first = f.command("volley", { fired: 5, hits: 2, impales: 1 });
    // 1D10+2: a 4 that impales does 18, a 6 does 8. Armour 2 absorbs 4, not 2.
    const jam = await withD10(ctx, [4, 6, 8, 4, 9], () => f.send(kp, first));
    assert.equal(jam.pending?.attackRoll?.value, 98);
    assert.equal(jam.pending?.attackRoll?.malfunction, true);
    assert.equal(f.actor(target).hp, hp - 22);
    assert.equal(f.gun().rounds, 45);
    assert.deepEqual(await f.send(kp, first), jam);
    await denied(luck(jam.pending!.attackMessageId!), alice, spend(), 409, "COC_LUCK_RULE");
    const second = f.command("volley", { ...misses, jam: false });
    const done = await f.send(kp, second);
    assert.equal(done.pending, null);
    assert.deepEqual(await f.send(kp, second), done);
    assert.equal(f.gun().jammed, true);
    assert.equal(f.gun().rounds, 40);
    const stored = (await card()).ammunition[1];
    assert.equal(stored.jammed, true);
    assert.equal(stored.rounds, 40);
    const [guardSheet] = await data(base + "/npcs", kp);
    assert.equal(guardSheet.hp, hp - 22);
    assert.deepEqual(
      (await f.damage()).map((m) => m.roll!.total!).sort((a, b) => a - b),
      [8, 18],
    );
    await f.act(kp, "pass");
    await denied(commands, alice, f.command("attack", auto));
  });

  await t.test(
    "结团后保留双方可读的战报与离线档案，隐藏他人武器详情并禁止追加结算",
    async (ctx) => {
      const f = await start(ctx, [melee, { ...guard, build: playerBuild }]);
      const reason = "扯开披风<script>skirmish()</script>";
      await f.act(alice, "maneuver", { target, intent: "custom", reason });
      await withD10(ctx, [2, 1], () => f.act(kp, "respond", noDefense));
      await f.act(kp, "confirm");
      const ended = await f.act(kp, "end");
      assert.equal(ended.status, "ended");
      await data(base + "/end", kp, {});
      for (const who of [kp, alice, bob]) {
        const room = await data(base + "/room", who);
        assert.equal(room.scenario.snapshotStatus, "frozen");
        const latest = await view(who);
        assert.equal(latest.version, ended.version);
        assert.equal(
          "weapons" in latest.actors.find((actor) => actor.key === shooter)!,
          who !== bob,
        );
        const archive = await req(base + "/archive", who);
        assert.equal(archive.statusCode, 200);
        const html = strFromU8(unzipSync(archive.rawPayload)["index.html"]);
        assert.match(html, /扯开披风&lt;script&gt;skirmish\(\)&lt;\/script&gt;/);
        assert.doesNotMatch(html, /<script>/);
        assert.doesNotMatch(html, /_combatApplied|_pendingDice/);
      }
      await denied(commands, kp, {
        combatId: ended.combatId,
        version: ended.version,
        operationId: randomUUID(),
        action: "volley",
        ...misses,
      });
    },
  );
});
