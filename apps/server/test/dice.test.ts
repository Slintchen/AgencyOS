import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { hashPassword, type UserDoc } from "../src/domain.js";
import {
  facesOf,
  parseDiceExpression,
  rollExpression,
  type DiceBatch,
  type DiceRollDoc,
} from "../src/platform/dice/index.js";
import { damage, percentile } from "../src/coc7/rolls.js";
import { statKeys } from "../src/coc7/rules.js";

const fixed = (faces: number[]) => () => {
  const face = faces.shift();
  assert.ok(face !== undefined, "test ran out of faces");
  return face;
};

test("掷骰表达式：XdN、加减、常数与 kh/kl，规范化并检查上限", () => {
  assert.equal(parseDiceExpression("6d4").expression, "6d4");
  assert.equal(parseDiceExpression(" 1D100 ").expression, "1d100");
  assert.equal(parseDiceExpression("d20").expression, "1d20");
  assert.equal(parseDiceExpression("1d6 + 1d4 + 2").expression, "1d6+1d4+2");
  assert.equal(parseDiceExpression("2D20KH1").expression, "2d20kh1");
  assert.equal(parseDiceExpression("-1d4+10").expression, "-1d4+10");
  for (const bad of [
    "",
    "2",
    "abc",
    "1d6*2",
    "1d6++1",
    "101d6",
    "0d6",
    "1d1",
    "1d1001",
    "2d20kh3",
    "2d20kh0",
    "1d6+".repeat(10) + "1",
    "1d6+100001",
    "1d6".padEnd(201, "+"),
  ])
    assert.throws(() => parseDiceExpression(bad), bad);
  // Ten terms is the limit, not over it.
  assert.equal(parseDiceExpression(Array(10).fill("1d6").join("+")).terms.length, 10);
  assert.equal(parseDiceExpression("100d1000").terms.length, 1);

  const plain = rollExpression("1d6-1d4+2", fixed([5, 3]));
  assert.deepEqual(
    plain.terms.map((t) => [t.sign, t.faces, t.kept]),
    [
      [1, [5], [true]],
      [-1, [3], [true]],
    ],
  );
  assert.equal(plain.modifier, 2);
  assert.equal(plain.total, 4);
  const advantage = rollExpression("2d20kh1", fixed([3, 17]));
  assert.deepEqual(advantage.terms[0].kept, [false, true]);
  assert.deepEqual(advantage.terms[0].keep, { mode: "highest", count: 1 });
  assert.equal(advantage.total, 17);
  const ties = rollExpression("3d6kl2", fixed([4, 2, 2]));
  assert.deepEqual(ties.terms[0].kept, [false, true, true]);
  assert.equal(ties.total, 4);
  const tied = rollExpression("2d20kh1", fixed([9, 9]));
  assert.deepEqual(tied.terms[0].kept, [true, false]);
  for (let i = 0; i < 200; i++) {
    const r = rollExpression("3d4");
    assert.ok(r.terms[0].faces.every((f) => Number.isInteger(f) && f >= 1 && f <= 4));
  }
  assert.throws(() => rollExpression("1d6", () => 7));
});

function fakeBatch(faces: number[]) {
  const rolls: DiceRollDoc[] = [];
  const batch: DiceBatch = {
    roll(request) {
      const outcome = rollExpression(request.expression, fixed(faces));
      const doc: DiceRollDoc = {
        _id: randomUUID(),
        kind: "roll",
        module: "coc7",
        tableId: request.tableId,
        actorId: request.actorId,
        expression: outcome.expression,
        terms: outcome.terms,
        modifier: outcome.modifier,
        total: outcome.total,
        purpose: request.purpose ?? "",
        visibility: request.visibility,
        createdAt: new Date(),
      };
      rolls.push(doc);
      return doc;
    },
    async commit() {},
  };
  return { batch, rolls };
}

test("CoC7 用平台 d10 组合百分骰与奖惩骰，伤害只掷真正要掷的骰子", () => {
  const context = { tableId: null, actorId: "a", visibility: "table" as const };
  // A d10 face of 10 is the digit 0: units 0 with tens 3 and 7.
  let f = fakeBatch([10, 3, 7]);
  const bonus = percentile(f.batch, context, 50, "regular", 1, "侦查");
  assert.equal(f.rolls[0].expression, "1d10+2d10");
  assert.equal(bonus.result.units, 0);
  assert.deepEqual(bonus.result.tens, [3, 7]);
  assert.equal(bonus.result.value, 30);
  f = fakeBatch([10, 3, 7]);
  assert.equal(percentile(f.batch, context, 50, "regular", -1, "侦查").result.value, 70);
  f = fakeBatch([10, 10]);
  const hundred = percentile(f.batch, context, 50, "regular", 0, "侦查");
  assert.equal(f.rolls[0].expression, "1d10+1d10");
  assert.equal(hundred.result.value, 100);

  f = fakeBatch([2, 3]);
  const normal = damage(f.batch, context, "1D6+DB", "+1D4", "normal", "伤害");
  assert.equal(f.rolls[0].expression, "1d6+1d4");
  assert.equal(normal.result.total, 5);
  assert.deepEqual(
    normal.records.map((r) => r._id),
    f.rolls.map((r) => r._id),
  );
  f = fakeBatch([]);
  const maximum = damage(f.batch, context, "1D6+DB", "+1D4", "maximum", "伤害");
  assert.equal(f.rolls.length, 0);
  assert.equal(maximum.result.total, 10);
  f = fakeBatch([2]);
  const impale = damage(f.batch, context, "1D6+DB", "+1D4", "impale", "伤害");
  assert.equal(f.rolls[0].expression, "1d6");
  assert.equal(impale.result.total, 2 + 6 + 4);
  f = fakeBatch([4, 1]);
  assert.equal(damage(f.batch, context, "1D6-1D4", "", "normal", "伤害").result.total, 3);
  assert.equal(f.rolls[0].expression, "1d6-1d4");
  assert.throws(() => damage(fakeBatch([]).batch, context, "999D999", "", "normal", "伤害"));

  const record = fakeBatch([3, 4]);
  record.batch.roll({ ...context, expression: "2d6" });
  const die = facesOf(...record.rolls);
  assert.throws(() => die(4));
});

test(
  "掷骰服务：两套规则的掷骰都写入 diceRolls，自由骰由模块决定，按可见性读取",
  {
    timeout: 120000,
  },
  async () => {
    const dbName = "triangle_dice_test_" + randomUUID().replaceAll("-", "");
    const { app, db } = await buildApp({
      mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
      dbName,
      logger: false,
    });
    const call = (method: string, path: string, token?: string, payload?: unknown) =>
      app.inject({
        method: method as any,
        url: "/api/v1" + path,
        headers: token ? { authorization: `Bearer ${token}` } : {},
        ...(payload === undefined ? {} : { payload: payload as any }),
      });
    const data = (r: any, status = 200) => {
      assert.equal(r.statusCode, status, r.body);
      return r.json().data;
    };
    const failure = (r: any, status: number, code: string) => {
      assert.equal(r.statusCode, status, r.body);
      assert.equal(r.json().error.code, code);
    };
    const rolls = db.collection<any>("diceRolls");
    try {
      const password = "dice-service-test-2026";
      const register = async (name: string) =>
        data(
          await call("POST", "/auth/register", undefined, {
            email: `${name}@dice.test`,
            password,
            displayName: name,
          }),
          201,
        );
      const a = await register("a"),
        b = await register("b"),
        outsider = await register("outsider");
      await db.collection<UserDoc>("users").insertOne({
        _id: randomUUID(),
        email: "gm@dice.test",
        displayName: "GM",
        role: "gm",
        passwordHash: await hashPassword(password),
        createdAt: new Date(),
      });
      const gm = data(
        await call("POST", "/auth/login", undefined, { email: "gm@dice.test", password }),
      );
      const protocol = data(await call("GET", "/protocol"));
      assert.ok(protocol.capabilities.includes("dice.v1"));
      assert.equal(protocol.contractVersion, "1.6.0");

      // Triangle Agency: standard 6d4 through the service, no free rolls.
      const mission = data(
        await call("POST", "/missions", gm.token, {
          code: "DICE",
          name: "掷骰服务",
          type: "retrieval",
          scheduledAt: new Date().toISOString(),
          summary: "验证掷骰记录",
          capacity: 2,
        }),
        201,
      );
      data(await call("POST", `/missions/${mission.id}/join`, a.token));
      data(await call("POST", `/missions/${mission.id}/join`, b.token));
      data(await call("POST", `/missions/${mission.id}/start`, gm.token));
      const free = (token: string, body: Record<string, unknown>) =>
        call("POST", "/dice/rolls", token, { visibility: "table", ...body });
      failure(
        await free(a.token, { expression: "1d6", tableId: mission.id }),
        403,
        "DICE_FREE_ROLLS_DISABLED",
      );
      failure(
        await free(outsider.token, { expression: "1d6", tableId: mission.id }),
        404,
        "DICE_TABLE_NOT_FOUND",
      );
      const taRoll = data(
        await call("POST", `/rooms/${mission.id}/rolls`, a.token, {
          purpose: "ask_the_agency",
          quality: "empathy",
          label: "请求现实改写",
        }),
        201,
      );
      assert.equal("diceRollId" in taRoll, false);
      assert.equal(taRoll.roll.algorithm, "crypto.randomInt/standard-6d4");
      const taRecord = await rolls.findOne({ module: "ta", tableId: mission.id });
      assert.equal(taRecord.expression, "6d4");
      assert.equal(taRecord.actorId, a.user.id);
      assert.equal(taRecord.visibility, "table");
      assert.deepEqual(taRecord.terms[0].faces, taRoll.roll.dice);
      assert.equal(
        taRecord.total,
        taRoll.roll.dice.reduce((x: number, y: number) => x + y, 0),
      );
      const taView = data(await call("GET", `/dice/rolls/${taRecord._id}`, b.token));
      assert.deepEqual(taView.terms[0].faces, taRoll.roll.dice);
      assert.deepEqual(taView.adjustments, []);
      data(await call("GET", `/dice/rolls/${taRecord._id}`, gm.token));
      failure(
        await call("GET", `/dice/rolls/${taRecord._id}`, outsider.token),
        404,
        "DICE_ROLL_NOT_FOUND",
      );
      failure(await call("GET", `/dice/rolls/not-a-uuid`, a.token), 404, "DICE_ROLL_NOT_FOUND");

      // A QA spend is appended to the record; the rolled faces stay as they were.
      let dieIndex = taRoll.roll.dice.findIndex((face: number) => face !== 3);
      if (dieIndex < 0) {
        dieIndex = 0;
        const dice = [1, 3, 3, 3, 3, 3];
        await db
          .collection("messages")
          .updateOne({ _id: taRoll.id } as any, { $set: { "roll.dice": dice } });
        taRoll.roll.dice = dice;
      }
      const card = data(await call("GET", "/characters/me", a.token));
      data(
        await call("PATCH", `/gm/characters/${card.id}`, gm.token, {
          version: card.version,
          qualities: { ...card.qualities, empathy: { current: 1, max: 1 } },
        }),
      );
      await db
        .collection("missions")
        .updateOne({ _id: mission.id } as any, { $set: { chaos: 20 } });
      const adjusted = data(
        await call("POST", `/rooms/${mission.id}/rolls/${taRoll.id}/adjust`, a.token, { dieIndex }),
      );
      assert.equal(adjusted.roll.adjustedDice[dieIndex], 3);
      assert.equal("diceRollId" in adjusted, false);
      data(
        await call("POST", `/rooms/${mission.id}/rolls/${taRoll.id}/adjust`, a.token, { dieIndex }),
      );
      const afterQa = data(await call("GET", `/dice/rolls/${taRecord._id}`, a.token));
      assert.deepEqual(afterQa.terms, taView.terms);
      assert.equal(afterQa.adjustments.length, 1);
      assert.equal(afterQa.adjustments[0].actorId, a.user.id);
      assert.deepEqual(afterQa.adjustments[0].faces, [
        { term: 0, index: dieIndex, from: taRoll.roll.dice[dieIndex], to: 3 },
      ]);
      const roomMessages = data(await call("GET", `/rooms/${mission.id}/messages`, a.token)).items;
      assert.ok(roomMessages.every((m: any) => !("diceRollId" in m)));

      // CoC7: generation, checks, custom dice and Luck go through the service; free rolls are open.
      const cards: any[] = [];
      for (const player of [a, b]) {
        const batch = data(await call("POST", "/coc7/generation-batches", player.token), 201);
        const records = await rolls
          .find({ module: "coc7", actorId: player.user.id, tableId: null })
          .sort({ createdAt: 1, _id: 1 })
          .toArray();
        assert.equal(records.length, 6);
        assert.ok(records.every((r) => r.visibility === "private"));
        const luck = records.find((r) => r.expression === "3d6" && r.purpose === "幸运");
        assert.equal(luck.total * 5, batch.luck);
        for (const set of batch.sets) {
          const match = records.find(
            (r) =>
              r.terms.length === 8 &&
              statKeys.every(
                (k, i) =>
                  (r.terms[i].faces.reduce((x: number, y: number) => x + y, 0) +
                    (r.terms[i].count === 2 ? 6 : 0)) *
                    5 ===
                  set.stats[k],
              ),
          );
          assert.ok(match, "every attribute set comes from one recorded roll");
        }
        cards.push(
          data(
            await call("POST", "/coc7/characters", player.token, {
              batchId: batch.id,
              method: "random",
              profile: { name: "调查员" + player.user.displayName, age: 25, occupationId: "occ-2" },
            }),
            201,
          ),
        );
      }
      const s = data(
        await call("POST", "/coc7/scenarios", gm.token, { title: "掷骰剧本", capacity: 2 }),
        201,
      );
      const path = "/coc7/scenarios/" + s.id;
      for (const [i, player] of [a, b].entries()) {
        data(await call("POST", path + "/join", player.token, { characterId: cards[i].id }));
        data(
          await call("POST", path + "/reviews/" + player.user.id, gm.token, {
            characterId: cards[i].id,
            cardVersion: cards[i].version,
            decision: "approved",
          }),
        );
      }
      failure(
        await free(a.token, { expression: "1d6", tableId: s.id }),
        409,
        "DICE_TABLE_NOT_ACTIVE",
      );
      data(await call("POST", path + "/start", gm.token));

      for (const expression of ["101d6", "1d1", "abc", "1d6*2", Array(11).fill("1").join("+")])
        failure(await free(a.token, { expression, tableId: s.id }), 400, "DICE_EXPRESSION");
      assert.equal(
        (await free(a.token, { expression: "1d6", tableId: s.id, visibility: "everyone" }))
          .statusCode,
        400,
      );
      failure(
        await free(outsider.token, { expression: "1d6", tableId: s.id }),
        404,
        "DICE_TABLE_NOT_FOUND",
      );
      failure(
        await free(a.token, { expression: "1d6", tableId: randomUUID() }),
        404,
        "DICE_TABLE_NOT_FOUND",
      );
      const open = data(
        await free(a.token, { expression: "2d20kh1+3", tableId: s.id, purpose: "潜行" }),
        201,
      );
      assert.equal(open.module, "coc7");
      assert.equal(open.tableId, s.id);
      assert.equal(open.actorId, a.user.id);
      assert.equal(open.expression, "2d20kh1+3");
      assert.equal(open.terms[0].faces.length, 2);
      assert.equal(open.terms[0].kept.filter(Boolean).length, 1);
      assert.equal(open.total, Math.max(...open.terms[0].faces) + 3);
      assert.equal(open.modifier, 3);
      const chat = data(await call("GET", path + "/messages", b.token)).items;
      const posted = chat.find((m: any) => m.roll?.diceRollId === open.id);
      assert.ok(posted, "a public free roll appears in the scenario chat");
      assert.equal(posted.kind, "roll");
      assert.equal(posted.roll.kind, "dice");
      assert.equal(posted.roll.total, open.total);
      assert.equal(posted.content, "2d20kh1+3：潜行");
      assert.equal(posted.userId, a.user.id);
      assert.ok(chat.every((m: any) => !("_diceRollIds" in m)));
      assert.deepEqual(data(await call("GET", `/dice/rolls/${open.id}`, b.token)), open);
      data(await call("GET", `/dice/rolls/${open.id}`, gm.token));
      failure(
        await call("GET", `/dice/rolls/${open.id}`, outsider.token),
        404,
        "DICE_ROLL_NOT_FOUND",
      );

      const secret = data(
        await free(a.token, { expression: "1d100", tableId: s.id, visibility: "private" }),
        201,
      );
      const forHosts = data(
        await free(a.token, { expression: "1d100", tableId: s.id, visibility: "hosts" }),
        201,
      );
      data(await call("GET", `/dice/rolls/${secret.id}`, a.token));
      failure(await call("GET", `/dice/rolls/${secret.id}`, b.token), 404, "DICE_ROLL_NOT_FOUND");
      failure(await call("GET", `/dice/rolls/${secret.id}`, gm.token), 404, "DICE_ROLL_NOT_FOUND");
      data(await call("GET", `/dice/rolls/${forHosts.id}`, gm.token));
      failure(await call("GET", `/dice/rolls/${forHosts.id}`, b.token), 404, "DICE_ROLL_NOT_FOUND");
      const chatAfter = data(await call("GET", path + "/messages", gm.token)).items;
      assert.equal(
        chatAfter.some((m: any) => [secret.id, forHosts.id].includes(m.roll?.diceRollId)),
        false,
      );

      // A check rolls one units d10 and one tens d10 per candidate.
      const check = data(
        await call("POST", path + "/rolls", a.token, {
          kind: "attribute",
          key: "STR",
          purpose: "推开石门",
        }),
        201,
      );
      assert.equal("_diceRollIds" in check, false);
      const stored = await db.collection<any>("coc7Messages").findOne({ _id: check.id });
      assert.equal(stored._diceRollIds.length, 1);
      const checkRecord = await rolls.findOne({ _id: stored._diceRollIds[0] });
      assert.equal(checkRecord.expression, "1d10+1d10");
      assert.equal(checkRecord.tableId, s.id);
      assert.equal(checkRecord.terms[0].faces[0] % 10, check.roll.units);
      assert.deepEqual(
        checkRecord.terms[1].faces.map((f: number) => f % 10),
        check.roll.tens,
      );
      await db
        .collection<any>("coc7Messages")
        .updateOne(
          { _id: check.id },
          { $set: { "roll.value": 50, "roll.level": "failure", "roll.success": false } },
        );
      await db
        .collection<any>("coc7Characters")
        .updateOne({ _id: cards[0].id }, { $set: { "resources.luck": 60 } });
      const luck = { operationId: randomUUID(), amount: 10 };
      const spent = data(await call("POST", path + `/rolls/${check.id}/luck`, a.token, luck));
      assert.equal(spent.roll.value, 40);
      data(await call("POST", path + `/rolls/${check.id}/luck`, a.token, luck));
      const afterLuck = data(await call("GET", `/dice/rolls/${checkRecord._id}`, a.token));
      assert.deepEqual(afterLuck.terms, checkRecord.terms);
      assert.equal(afterLuck.adjustments.length, 1);
      assert.deepEqual(afterLuck.adjustments[0].result, { from: 50, to: 40 });
      assert.equal(afterLuck.adjustments[0].purpose, "燃运 10");

      const custom = data(
        await call("POST", path + "/dice", b.token, {
          operationId: randomUUID(),
          count: 3,
          sides: 6,
          purpose: "随机遭遇",
        }),
        201,
      );
      const customStored = await db.collection<any>("coc7Messages").findOne({ _id: custom.id });
      const customRecord = await rolls.findOne({ _id: customStored._diceRollIds[0] });
      assert.equal(customRecord.expression, "3d6");
      assert.deepEqual(customRecord.terms[0].faces, custom.roll.results);
      assert.equal(customRecord.actorId, b.user.id);

      // Combat rolls are recorded before the combat step that uses them is written.
      const npc = async (name: string) =>
        data(
          await call("POST", path + "/npcs", gm.token, {
            name,
            stats: { STR: 50, CON: 60, SIZ: 60, DEX: 30 },
            hp: 12,
            hpMax: 12,
            damageBonus: "0",
            skills: [{ name: "闪避", value: 30 }],
            weapons: [{ name: "棍棒", skill: "斗殴", value: 40, damage: "1D6" }],
          }),
          201,
        );
      const [left, right] = [await npc("左"), await npc("右")];
      let battle = data(
        await call("POST", path + "/combat/start", gm.token, {
          operationId: randomUUID(),
          mode: "manual",
          members: [
            { kind: "npc", id: left.id, side: "A" },
            { kind: "npc", id: right.id, side: "B" },
          ],
        }),
      ).combat;
      const command = async (action: string, extra: Record<string, unknown> = {}) => {
        battle = data(
          await call("POST", path + "/combat/commands", gm.token, {
            operationId: randomUUID(),
            combatId: battle.combatId,
            version: battle.version,
            action,
            ...extra,
          }),
        ).combat;
      };
      const attacker = battle.order[0],
        defender = battle.actors.find((x: any) => x.key !== attacker).key;
      await command("attack", { target: defender, weapon: 0 });
      await command("respond", { defense: "dodge" });
      assert.equal(battle.pending.phase, "luck");
      assert.equal(JSON.stringify(battle).includes("_diceRollIds"), false);
      for (const id of [battle.pending.attackMessageId, battle.pending.defenseMessageId]) {
        const m = await db.collection<any>("coc7Messages").findOne({ _id: id });
        const r = await rolls.findOne({ _id: m._diceRollIds[0] });
        assert.equal(r.tableId, s.id);
        assert.equal(r.expression, "1d10+1d10");
        assert.equal(r.terms[0].faces[0] % 10, m.roll.units);
        assert.deepEqual(
          r.terms[1].faces.map((f: number) => f % 10),
          m.roll.tens,
        );
      }
      await command("confirm");
      const hit = await db
        .collection<any>("coc7Messages")
        .findOne({ scenarioId: s.id, "roll.kind": "damage" });
      if (hit?.roll.details[0].dice.length) {
        const r = await rolls.findOne({ _id: hit._diceRollIds[0] });
        assert.equal(r.expression, "1d6");
        assert.deepEqual(r.terms[0].faces, hit.roll.details[0].dice);
      }

      // Every record names its module; none is ever rewritten by an adjustment.
      assert.equal(await rolls.countDocuments({ module: { $nin: ["ta", "coc7"] } }), 0);
      assert.equal(await rolls.countDocuments({ kind: "adjustment" }), 2);
    } finally {
      await db.dropDatabase();
      await app.close();
    }
  },
);
