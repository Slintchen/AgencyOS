import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/platform/accounts.js";
import { customDice, parseDamage, rollDamage } from "../src/coc7/dice.js";
import { meleeOutcome, orderActors, damageFor, advance } from "../src/coc7/combat-rules.js";
test("CoC7：通用骰、受限伤害语法、穿刺及近战胜负", () => {
  const r = customDice(3, 6, () => 4);
  assert.deepEqual(r.results, [4, 4, 4]);
  assert.equal(r.total, 12);
  for (const [n, s] of [
    [0, 6],
    [101, 6],
    [1, 1],
    [1, 1001],
    [1.5, 6],
  ])
    assert.throws(() => customDice(n, s));
  for (const f of ["21D6", "0D6", "2D1", "eval(1)", "1D6++DB", "1D6/0", "999D999"])
    assert.throws(() => parseDamage(f, "1D4"), f);
  assert.equal(rollDamage("2D3+DB", "1D4", () => 2).total, 6);
  assert.equal(rollDamage("1D3+DB", "-2", () => 1).total, 0);
  const actor: any = { db: "1D4" },
    weapon: any = { damage: "2D3+DB", impale: true };
  assert.equal(damageFor(actor, weapon, "extreme", false, () => 2).total, 14);
  assert.equal(damageFor(actor, { ...weapon, impale: false }, "extreme", false, () => 2).total, 10);
  assert.equal(damageFor(actor, weapon, "extreme", true, () => 2).total, 6);
  const roll = (level: string) => ({ level }) as any;
  assert.equal(meleeOutcome(roll("regular"), roll("regular"), "dodge"), "neither");
  assert.equal(meleeOutcome(roll("regular"), roll("regular"), "fight_back"), "attacker");
  assert.equal(meleeOutcome(roll("failure"), roll("failure"), "fight_back"), "neither");
  assert.equal(meleeOutcome(roll("fumble"), undefined, "none", true), "neither");
  assert.deepEqual(
    orderActors([
      { key: "a", initiative: 50, weapon: 0, weapons: [{ slot: 0, skill: 30 }], tie: 0 },
      { key: "b", initiative: 50, weapon: 0, weapons: [{ slot: 0, skill: 60 }], tie: 1 },
      { key: "c", initiative: 100, weapons: [], tie: 2 },
    ] as any),
    ["c", "b", "a"],
  );
  const surprise: any = {
    actors: [
      {
        key: "a",
        initiative: 80,
        weapon: 0,
        weapons: [{ slot: 0, skill: 40 }],
        tie: 0,
        used: 0,
        skipAttack: false,
      },
      {
        key: "b",
        initiative: 30,
        weapon: 0,
        weapons: [{ slot: 0, skill: 40 }],
        tie: 1,
        used: 0,
        skipAttack: false,
      },
    ],
    opening: { attacker: "a" },
    openingDone: false,
    order: ["a"],
    index: 0,
    round: 1,
  };
  advance(surprise);
  assert.deepEqual(surprise.order, ["b", "a"]);
  advance(surprise);
  advance(surprise);
  assert.deepEqual(surprise.order, ["a", "b"]);
  assert.equal(surprise.round, 2);
});
test("CoC7：角色发言、自定义骰、撤回、燃运、战斗回合与幂等资源", { timeout: 120000 }, async () => {
  const name = "triangle_play_test_" + randomUUID().replaceAll("-", "");
  let ctx = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName: name,
    logger: false,
  });
  const req = (method: string, path: string, token?: string, payload?: unknown) =>
    ctx.app.inject({
      method: method as any,
      url: "/api/v1" + path,
      headers: token ? { authorization: "Bearer " + token } : {},
      ...(payload === undefined ? {} : { payload }),
    });
  const data = (r: any, status = 200) => {
    assert.equal(r.statusCode, status, r.body);
    return r.json().data;
  };
  const pw = "Play-test-4179!";
  try {
    const player = data(
        await req("POST", "/auth/register", undefined, {
          email: randomUUID() + "@play.test",
          displayName: "账号昵称",
          password: pw,
        }),
        201,
      ),
      outsider = data(
        await req("POST", "/auth/register", undefined, {
          email: randomUUID() + "@play.test",
          displayName: "外人",
          password: pw,
        }),
        201,
      );
    await ctx.db.collection<any>("users").insertOne({
      _id: randomUUID(),
      email: "kp@play.test",
      displayName: "KP昵称",
      role: "gm",
      passwordHash: await hashPassword(pw),
      createdAt: new Date(),
    });
    const gm = data(
      await req("POST", "/auth/login", undefined, { email: "kp@play.test", password: pw }),
    );
    const batch = data(await req("POST", "/coc7/generation-batches", player.token), 201);
    let card = data(
      await req("POST", "/coc7/characters", player.token, {
        batchId: batch.id,
        method: "random",
        choice: 0,
        profile: { name: "调查员甲", age: 25, occupationId: "occ-2" },
      }),
      201,
    );
    const gun = {
      typeId: "custom",
      name: "平衡左轮",
      custom: {
        skill: "手枪",
        damage: "2D3+DB",
        range: "15米",
        attacks: "1",
        ammo: "6",
        malfunction: "100",
        impale: true,
      },
    };
    const profile = card.profile;
    profile.backpack.weapons[1] = gun;
    card = data(
      await req("PATCH", "/coc7/characters/" + card.id, player.token, {
        version: card.version,
        profile,
      }),
    );
    await ctx.db.collection<any>("coc7Characters").updateOne(
      { _id: card.id },
      {
        $set: {
          "stats.DEX": 90,
          "stats.CON": 80,
          "stats.SIZ": 80,
          "stats.STR": 80,
          "resources.hp": 16,
          "resources.luck": 60,
        },
        $inc: { version: 1 },
      },
    );
    card = data(await req("GET", "/coc7/characters/" + card.id, player.token));
    const scenario = data(
        await req("POST", "/coc7/scenarios", gm.token, { title: "战斗测试", capacity: 2 }),
        201,
      ),
      p = "/coc7/scenarios/" + scenario.id;
    data(await req("POST", p + "/join", player.token, { characterId: card.id }));
    data(
      await req("POST", p + "/reviews/" + player.user.id, gm.token, {
        characterId: card.id,
        cardVersion: card.version,
        decision: "approved",
      }),
    );
    data(await req("POST", p + "/start", gm.token));
    const text = data(
      await req("POST", p + "/messages", player.token, { content: "可撤回秘密文字" }),
      201,
    );
    assert.equal(text.author, "调查员甲");
    const npc = data(
      await req("POST", p + "/npcs", gm.token, {
        name: "管家",
        stats: { STR: 50, CON: 60, SIZ: 60, DEX: 30 },
        hp: 12,
        hpMax: 12,
        damageBonus: "0",
        skills: [{ name: "闪避", value: 30 }],
        weapons: [{ name: "棍棒", skill: "斗殴", value: 40, damage: "1D6" }],
      }),
      201,
    );
    const speech = data(
      await req("POST", p + "/messages", gm.token, { content: "以管家的身份发言", npcId: npc.id }),
      201,
    );
    assert.equal(speech.author, "管家");
    assert.equal(speech.npcId, npc.id);
    assert.equal(
      (await req("POST", p + "/messages", player.token, { content: "伪装", npcId: npc.id }))
        .statusCode,
      403,
    );
    const body = { operationId: randomUUID(), count: 4, sides: 3, purpose: "测试每枚及总计" },
      dice = data(await req("POST", p + "/dice", player.token, body), 201);
    assert.equal(dice.roll.results.length, 4);
    assert.equal(
      dice.roll.total,
      dice.roll.results.reduce((a: number, b: number) => a + b, 0),
    );
    assert.deepEqual(data(await req("POST", p + "/dice", player.token, body)), dice);
    assert.equal(
      (await req("POST", p + "/dice", player.token, { ...body, sides: 6 })).statusCode,
      409,
    );
    assert.equal(
      (await req("POST", p + "/dice", outsider.token, { ...body, operationId: randomUUID() }))
        .statusCode,
      403,
    );
    const retract = data(
      await req("POST", p + "/messages/" + text.id + "/retract", player.token, {
        operationId: randomUUID(),
      }),
    );
    assert.ok(retract.retractedAt);
    assert.equal(retract.content, "消息已撤回");
    assert.equal("_retractedOriginal" in retract, false);
    assert.equal(
      (
        await req("POST", p + "/messages/" + dice.id + "/retract", gm.token, {
          operationId: randomUUID(),
        })
      ).statusCode,
      409,
    );
    assert.equal(
      data(await req("POST", p + "/messages/updates", player.token, { ids: [text.id] })).items[0]
        .content,
      "消息已撤回",
    );
    assert.ok(
      !data(await req("GET", p + "/messages", player.token)).items.some(
        (m: any) => m.content === "可撤回秘密文字",
      ),
    );
    const rollId = randomUUID(),
      baseRoll = {
        kind: "skill",
        characterId: card.id,
        characterName: "调查员甲",
        label: "侦查",
        value: 50,
        target: 40,
        level: "failure",
        success: false,
        difficulty: "regular",
        bonus: 0,
        units: 0,
        tens: [5],
        candidates: [50],
        purpose: "搜索",
      };
    await ctx.db.collection<any>("coc7Messages").insertOne({
      _id: rollId,
      scenarioId: scenario.id,
      userId: player.user.id,
      author: "调查员甲",
      kind: "roll",
      content: "侦查",
      roll: baseRoll,
      createdAt: new Date(),
    });
    const luck = { operationId: randomUUID(), amount: 10 };
    const adjusted = data(await req("POST", p + "/rolls/" + rollId + "/luck", player.token, luck));
    assert.equal(adjusted.roll.value, 40);
    assert.equal(adjusted.roll.luck.originalValue, 50);
    assert.equal(adjusted.roll.growthEligible, false);
    data(await req("POST", p + "/rolls/" + rollId + "/luck", player.token, luck));
    assert.equal(
      data(await req("GET", "/coc7/characters/" + card.id, player.token)).resources.luck,
      50,
    );
    const critical = randomUUID();
    await ctx.db.collection<any>("coc7Messages").insertOne({
      _id: critical,
      scenarioId: scenario.id,
      userId: player.user.id,
      author: "调查员甲",
      kind: "roll",
      content: "不能制造大成功",
      roll: baseRoll,
      createdAt: new Date(),
    });
    assert.equal(
      (
        await req("POST", p + "/rolls/" + critical + "/luck", player.token, {
          operationId: randomUUID(),
          amount: 49,
        })
      ).statusCode,
      409,
    );
    for (const kind of ["sanity", "luck", "damage"]) {
      const id = randomUUID();
      await ctx.db.collection<any>("coc7Messages").insertOne({
        _id: id,
        scenarioId: scenario.id,
        userId: player.user.id,
        author: "调查员甲",
        kind: "roll",
        content: "禁用燃运",
        roll: { ...baseRoll, kind },
        createdAt: new Date(),
      });
      assert.equal(
        (
          await req("POST", p + "/rolls/" + id + "/luck", player.token, {
            operationId: randomUUID(),
            amount: 1,
          })
        ).statusCode,
        409,
      );
    }
    const start = {
      operationId: randomUUID(),
      mode: "manual",
      members: [
        {
          kind: "investigator",
          id: card.id,
          side: "A",
          weapon: 1,
          readyFirearm: true,
          ammo: [{ slot: 1, rounds: 4, reserve: 3 }],
        },
        { kind: "npc", id: npc.id, side: "B" },
      ],
    };
    assert.equal((await req("POST", p + "/combat/start", player.token, start)).statusCode, 403);
    let battle = data(await req("POST", p + "/combat/start", gm.token, start)).combat;
    const blocked = await req("POST", p + "/end", gm.token);
    assert.equal(blocked.statusCode, 409);
    assert.equal(blocked.json().error.code, "COC_COMBAT_ACTIVE");
    assert.equal("_combat" in data(await req("GET", p, gm.token)), false);
    assert.equal("_combat" in data(await req("GET", p + "/room", player.token)).scenario, false);
    assert.equal(battle.actors[0].initiative, 140);
    assert.equal(battle.order[0], "investigator:" + card.id);
    const activeSource = await ctx.db
      .collection<any>("coc7Combats")
      .findOne({ _id: battle.combatId });
    await assert.rejects(
      ctx.db
        .collection<any>("coc7Combats")
        .insertOne({ ...activeSource, _id: randomUUID(), scenarioId: randomUUID() }),
      (e: any) => e.code === 11000,
    );
    assert.equal((await req("GET", p + "/combat/options", player.token)).statusCode, 403);
    const pv = data(await req("GET", p + "/combat", player.token)).combat;
    assert.equal("weapons" in pv.actors.find((a: any) => a.kind === "npc"), false);
    const command = async (action: string, token: string, extra: any = {}) => {
      const b = {
        operationId: randomUUID(),
        combatId: battle.combatId,
        version: battle.version,
        action,
        ...extra,
      };
      const result = data(await req("POST", p + "/combat/commands", token, b));
      battle = result.combat;
      return b;
    };
    const shot = await command("attack", player.token, { target: "npc:" + npc.id, weapon: 1 });
    assert.equal(battle.pending.phase, "response");
    assert.equal(battle.actors[0].weapons[1].rounds, 3);
    data(await req("POST", p + "/combat/commands", player.token, shot));
    assert.equal(
      data(await req("GET", "/coc7/characters/" + card.id, player.token)).ammunition["1"].rounds,
      3,
    );
    assert.equal(
      (
        await req("POST", p + "/combat/commands", player.token, {
          operationId: randomUUID(),
          combatId: battle.combatId,
          version: battle.version,
          action: "respond",
          defense: "none",
        })
      ).statusCode,
      403,
    );
    await command("respond", gm.token, { defense: "dive" });
    assert.equal(battle.pending.phase, "luck");
    assert.ok(battle.actors.find((a: any) => a.kind === "npc").skipAttack);
    // Controlled fixture: force a failed attack to test the actual pre-damage Luck transaction.
    const pending = battle.pending,
      source = await ctx.db.collection<any>("coc7Combats").findOne({ _id: battle.combatId });
    const forced = {
      ...source.pending.attackRoll,
      value: 50,
      target: 40,
      level: "failure",
      success: false,
      malfunction: false,
    };
    await ctx.db
      .collection<any>("coc7Combats")
      .updateOne({ _id: battle.combatId }, { $set: { "pending.attackRoll": forced } });
    await ctx.db
      .collection<any>("coc7Messages")
      .updateOne({ _id: pending.attackMessageId }, { $set: { roll: forced } });
    const combatLuck = { operationId: randomUUID(), amount: 10 };
    data(
      await req(
        "POST",
        p + "/rolls/" + pending.attackMessageId + "/luck",
        player.token,
        combatLuck,
      ),
    );
    battle = data(await req("GET", p + "/combat", player.token)).combat;
    assert.equal(battle.pending.attackRoll.value, 40);
    await command("confirm", gm.token);
    assert.equal(battle.pending, null);
    const after = data(await req("GET", p + "/npcs", gm.token)).find((n: any) => n.id === npc.id);
    assert.ok(after.hp < 12);
    assert.equal("_combatApplied" in after, false);
    assert.equal(
      (
        await req("POST", p + "/rolls/" + pending.attackMessageId + "/luck", player.token, {
          operationId: randomUUID(),
          amount: 1,
        })
      ).statusCode,
      409,
    );
    if (battle.status === "active") {
      const end = await command("end", gm.token);
      data(await req("POST", p + "/combat/commands", gm.token, end));
    }
    // Autonomous NPCs stop for player response and Luck confirmation; KP can resume/end.
    battle = data(
      await req("POST", p + "/combat/start", gm.token, {
        ...start,
        operationId: randomUUID(),
        mode: "auto",
      }),
    ).combat;
    await command("pass", player.token);
    assert.equal(battle.pending.phase, "response");
    assert.equal(battle.pending.target, "investigator:" + card.id);
    await command("respond", player.token, { defense: "dodge" });
    assert.equal(battle.pending.phase, "luck");
    assert.ok(battle.pending.confirmed.includes("npc:" + npc.id));
    assert.ok(!battle.pending.confirmed.includes("investigator:" + card.id));
    await command("confirm", player.token);
    assert.equal(battle.pending, null);
    if (battle.status === "active") await command("end", gm.token);
    const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jqgAAAABJRU5ErkJggg==",
        "base64",
      ),
      boundary = "play-image";
    const image = data(
      await ctx.app.inject({
        method: "POST",
        url: "/api/v1" + p + "/images",
        headers: {
          authorization: "Bearer " + player.token,
          "content-type": "multipart/form-data; boundary=" + boundary,
        },
        payload: Buffer.concat([
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.png"\r\nContent-Type: image/png\r\n\r\n`,
          ),
          png,
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]),
      }),
      201,
    );
    data(
      await req("POST", p + "/messages/" + image.id + "/retract", gm.token, {
        operationId: randomUUID(),
      }),
    );
    assert.equal((await req("GET", image.imageUrl, player.token)).statusCode, 404);
    const exported = await req("GET", p + "/export", gm.token);
    assert.ok(!exported.body.includes("可撤回秘密文字"));
    const thread = p + "/whispers/" + gm.user.id;
    const whisper = data(
      await req("POST", thread + "/messages", player.token, {
        operationId: randomUUID(),
        content: "私密撤回原文",
      }),
      201,
    );
    data(
      await req("POST", thread + "/messages/" + whisper.id + "/retract", player.token, {
        operationId: randomUUID(),
      }),
    );
    assert.equal(
      data(await req("POST", thread + "/messages/updates", player.token, { ids: [whisper.id] }))
        .items[0].content,
      "消息已撤回",
    );
    const wd = { operationId: randomUUID(), count: 2, sides: 3, purpose: "私人自定义骰" };
    const wr = data(await req("POST", thread + "/dice", player.token, wd), 201);
    assert.equal(wr.channel, "whisper");
    assert.equal(data(await req("POST", thread + "/dice", player.token, wd)).id, wr.id);
    const wm = randomUUID();
    await ctx.db.collection<any>("coc7Whispers").insertOne({
      _id: wm,
      scenarioId: scenario.id,
      senderId: player.user.id,
      recipientId: gm.user.id,
      author: "调查员甲",
      recipientName: "守密人",
      authorRole: "player",
      kind: "roll",
      content: "私密燃运检定",
      roll: { ...baseRoll, label: "私密燃运检定" },
      createdAt: new Date(),
      requestHash: "fixture",
    });
    data(
      await req("POST", thread + "/rolls/" + wm + "/luck", player.token, {
        operationId: randomUUID(),
        amount: 1,
      }),
    );
    assert.ok(
      !data(await req("GET", p + "/messages", gm.token)).items.some((m: any) =>
        m.content.includes("私密燃运检定"),
      ),
    );
    assert.ok(
      data(await req("GET", thread + "/messages", player.token)).items.some(
        (m: any) => m.kind === "system" && m.content.includes("燃烧了"),
      ),
    );
    assert.equal(
      (
        await req("POST", p + "/whispers/" + outsider.user.id + "/messages/updates", player.token, {
          ids: [wm],
        })
      ).statusCode,
      404,
    );
    // Simulate a crash after committed combat Luck and damage, before its message projection was saved.
    const committed = await ctx.db
        .collection<any>("coc7Messages")
        .findOne({ _id: pending.attackMessageId }),
      owner = await ctx.db.collection<any>("coc7Characters").findOne({ _id: card.id });
    await ctx.db.collection<any>("coc7Messages").updateOne(
      { _id: committed._id },
      {
        $set: {
          roll: forced,
          _luckPending: {
            ...combatLuck,
            characterId: card.id,
            userId: player.user.id,
            fingerprint: owner._appliedCocOps[combatLuck.operationId],
            at: new Date(),
            roll: committed.roll,
          },
        },
      },
    );
    // Startup reconciliation must not spend Luck or ammunition a second time.
    await ctx.app.close();
    ctx = await buildApp({
      mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
      dbName: name,
      logger: false,
    });
    assert.equal(
      data(await req("GET", "/coc7/characters/" + card.id, player.token)).resources.luck,
      39,
    );
  } finally {
    await ctx.db.dropDatabase();
    await ctx.app.close();
  }
});
