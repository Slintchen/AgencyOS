import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";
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
    drafts: rolls,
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
      taOpenHeadquarters: true,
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
      // dice.v1 arrived in 1.6.0; later minor versions keep it.
      const [major, minor] = protocol.contractVersion.split(".").map(Number);
      assert.ok(major === 1 && minor >= 6, protocol.contractVersion);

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
      // The roll's record is still pending (published, not yet recorded): the QA change records
      // the roll first and appends to it.
      await rolls.deleteOne({ _id: taRecord._id });
      await db
        .collection("messages")
        .updateOne({ _id: taRoll.id } as any, { $set: { _pendingDice: [taRecord] } });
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
      // The existing custom-dice shape, which older clients already render.
      assert.equal(posted.roll.kind, "custom");
      assert.equal(posted.roll.expression, "2d20kh1+3");
      assert.deepEqual(posted.roll.results, open.terms[0].faces);
      assert.equal(posted.roll.count, 2);
      assert.equal(posted.roll.sides, 20);
      assert.equal(posted.roll.total, open.total);
      assert.deepEqual(posted.roll.terms, open.terms);
      assert.equal(posted.roll.modifier, 3);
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
      if (hit?._diceRollIds.length) {
        const r = await rolls.findOne({ _id: hit._diceRollIds[0] });
        assert.equal(r.expression, "1d6");
        assert.deepEqual(r.terms[0].faces, hit.roll.details[0].dice);
      } else if (hit) {
        // An extreme success deals maximum damage: no die is rolled, so nothing is recorded.
        assert.deepEqual(hit.roll.details[0].dice, [6]);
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

test(
  "掷骰记录只随生效的写入出现一次，中断后可恢复；封存后或模块未就绪时不写自由骰",
  { timeout: 180000 },
  async () => {
    const dbName = "triangle_dice_ledger_" + randomUUID().replaceAll("-", "");
    const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
    let ctx: Awaited<ReturnType<typeof buildApp>> | undefined;
    const start = async () => {
      if (ctx) await ctx.app.close();
      ctx = await buildApp({ mongoUri, dbName, logger: false, taOpenHeadquarters: true });
    };
    const call = (method: string, path: string, token?: string, payload?: unknown) =>
      ctx!.app.inject({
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
    const col = (name: string) => ctx!.db.collection<any>(name);
    await start();
    try {
      const password = "dice-ledger-test-2026";
      const register = async (name: string) =>
        data(
          await call("POST", "/auth/register", undefined, {
            email: `${name}@ledger.test`,
            password,
            displayName: name,
          }),
          201,
        );
      const a = await register("a"),
        b = await register("b");
      await col("users").insertOne({
        _id: randomUUID(),
        email: "gm@ledger.test",
        displayName: "GM",
        role: "gm",
        passwordHash: await hashPassword(password),
        createdAt: new Date(),
      });
      const gm = data(
        await call("POST", "/auth/login", undefined, { email: "gm@ledger.test", password }),
      );
      const cards: any[] = [];
      for (const player of [a, b]) {
        const batch = data(await call("POST", "/coc7/generation-batches", player.token), 201);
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
      const openScenario = async (title: string) => {
        const s = data(
          await call("POST", "/coc7/scenarios", gm.token, { title, capacity: 2 }),
          201,
        );
        const path = "/coc7/scenarios/" + s.id;
        for (const [i, player] of [a, b].entries()) {
          data(await call("POST", path + "/join", player.token, { characterId: cards[i].id }));
          data(
            await call("POST", path + "/reviews/" + player.user.id, gm.token, {
              characterId: cards[i].id,
              cardVersion: data(await call("GET", "/coc7/characters/" + cards[i].id, gm.token))
                .version,
              decision: "approved",
            }),
          );
        }
        data(await call("POST", path + "/start", gm.token));
        return { s, path };
      };
      const { s, path } = await openScenario("账本剧本");
      const referenced = async () =>
        new Set(
          (await col("coc7Messages").find({ scenarioId: s.id }).toArray()).flatMap(
            (m) => m._diceRollIds ?? [],
          ),
        );
      // Every record of this scenario's chat and combat rolls is referenced by the chat.
      const orphans = async () => {
        const used = await referenced();
        return (
          await col("diceRolls")
            .find({ tableId: s.id, kind: "roll", visibility: { $ne: "private" } })
            .toArray()
        ).filter((r) => !used.has(r._id));
      };

      // Concurrent replays of one operation: one message, one record.
      for (let i = 0; i < 5; i++) {
        const body = { operationId: randomUUID(), count: 2, sides: 10, purpose: "并发重试" + i };
        const replies = await Promise.all([
          call("POST", path + "/dice", a.token, body),
          call("POST", path + "/dice", a.token, body),
        ]);
        for (const r of replies) assert.ok([200, 201].includes(r.statusCode), r.body);
        assert.deepEqual(replies[0].json().data, replies[1].json().data);
        const stored = await col("coc7Messages").findOne({ _id: body.operationId });
        assert.equal(stored._pendingDice?.length ?? 0, 0);
        const records = await col("diceRolls").find({ purpose: body.purpose }).toArray();
        assert.deepEqual(
          records.map((r) => r._id),
          stored._diceRollIds,
        );
        assert.deepEqual(records[0].terms[0].faces, stored.roll.results);
      }
      const whisper = path + "/whispers/" + b.user.id + "/rolls";
      for (let i = 0; i < 3; i++) {
        const body = {
          operationId: randomUUID(),
          kind: "attribute",
          key: "POW",
          purpose: "私语并发" + i,
        };
        const replies = await Promise.all([
          call("POST", whisper, a.token, body),
          call("POST", whisper, a.token, body),
        ]);
        for (const r of replies) assert.equal(r.statusCode, 201, r.body);
        const stored = await col("coc7Whispers").findOne({ _id: body.operationId });
        const records = await col("diceRolls")
          .find({ purpose: { $regex: "私语并发" + i + "$" } })
          .toArray();
        assert.deepEqual(
          records.map((r) => r._id),
          stored._diceRollIds,
        );
      }

      // Two combat steps on one version: the losing step records nothing.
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
      const command = (action: string, extra: Record<string, unknown> = {}) =>
        call("POST", path + "/combat/commands", gm.token, {
          operationId: randomUUID(),
          combatId: battle.combatId,
          version: battle.version,
          action,
          ...extra,
        });
      const defender = battle.actors.find((x: any) => x.key !== battle.order[0]).key;
      battle = data(await command("attack", { target: defender, weapon: 0 })).combat;
      const before = await col("diceRolls").countDocuments({ tableId: s.id });
      const raced = await Promise.all([
        command("respond", { defense: "dodge" }),
        command("respond", { defense: "dodge" }),
      ]);
      const won = raced.filter((r) => r.statusCode === 200);
      assert.equal(won.length, 1, raced.map((r) => r.body).join("\n"));
      failure(
        raced.find((r) => r.statusCode !== 200),
        409,
        "COC_COMBAT_STALE",
      );
      battle = won[0].json().data.combat;
      assert.equal(await col("diceRolls").countDocuments({ tableId: s.id }), before + 2);
      assert.equal(
        (await col("coc7Combats").findOne({ _id: battle.combatId }))._pendingDice?.length ?? 0,
        0,
      );
      battle = data(await command("confirm")).combat;
      battle = data(await command("end", { reason: "测试结束" })).combat;
      assert.deepEqual(await orphans(), []);

      // Luck on a combat roll published before its record was written: the record comes first,
      // then the spend is charged and appended to it.
      const fighter = data(await call("GET", "/coc7/characters/" + cards[0].id, a.token));
      const fist = fighter.weapons.find((w: any) => w && w.success != null).slot;
      const me = "investigator:" + cards[0].id,
        foe = "npc:" + left.id;
      battle = data(
        await call("POST", path + "/combat/start", gm.token, {
          operationId: randomUUID(),
          mode: "manual",
          members: [
            { kind: "investigator", id: cards[0].id, side: "A", weapon: fist },
            { kind: "npc", id: left.id, side: "B" },
          ],
        }),
      ).combat;
      const act = (token: string, action: string, extra: Record<string, unknown> = {}) =>
        call("POST", path + "/combat/commands", token, {
          operationId: randomUUID(),
          combatId: battle.combatId,
          version: battle.version,
          action,
          ...extra,
        });
      const investigatorFirst = battle.order[0] === me;
      if (investigatorFirst) {
        battle = data(await act(a.token, "attack", { target: foe, weapon: fist })).combat;
        battle = data(await act(gm.token, "respond", { defense: "dodge" })).combat;
      } else {
        battle = data(await act(gm.token, "attack", { target: me, weapon: 0 })).combat;
        battle = data(await act(a.token, "respond", { defense: "dodge" })).combat;
      }
      const side = investigatorFirst ? "attack" : "defense";
      const combatMessageId = battle.pending[side + "MessageId"];
      const combatMessage = await col("coc7Messages").findOne({ _id: combatMessageId });
      const combatRecord = await col("diceRolls").findOne({ _id: combatMessage._diceRollIds[0] });
      await col("diceRolls").deleteOne({ _id: combatRecord._id });
      const forcedCombat = {
        ...battle.pending[side + "Roll"],
        value: 50,
        target: 40,
        level: "failure",
        success: false,
        malfunction: false,
      };
      await col("coc7Combats").updateOne(
        { _id: battle.combatId },
        { $set: { ["pending." + side + "Roll"]: forcedCombat } },
      );
      await col("coc7Messages").updateOne(
        { _id: combatMessageId },
        { $set: { roll: forcedCombat, _pendingDice: [combatRecord] } },
      );
      await col("coc7Characters").updateOne(
        { _id: cards[0].id },
        { $set: { "resources.luck": 60 } },
      );
      const combatSpend = { operationId: randomUUID(), amount: 10 };
      const spentInCombat = data(
        await call("POST", path + "/rolls/" + combatMessageId + "/luck", a.token, combatSpend),
      );
      assert.equal(spentInCombat.roll.value, 40);
      assert.equal((await col("coc7Characters").findOne({ _id: cards[0].id })).resources.luck, 50);
      assert.deepEqual(
        data(await call("GET", "/dice/rolls/" + combatRecord._id, a.token)).adjustments.map(
          (x: any) => x.result,
        ),
        [{ from: 50, to: 40 }],
      );
      battle = data(await call("GET", path + "/combat", gm.token)).combat;
      battle = data(await act(gm.token, "confirm")).combat;
      battle = data(await act(gm.token, "end", { reason: "测试结束" })).combat;

      // A roll whose message is stored but whose record cannot be written yet still answers with
      // the stored roll, once; the record follows when writing works again.
      const waitFor = async (check: () => Promise<boolean>) => {
        for (let i = 0; i < 80; i++) {
          if (await check()) return;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        assert.fail("timed out waiting for the retried dice record");
      };
      await ctx!.db.command({
        collMod: "diceRolls",
        validator: { $expr: { $eq: [1, 0] } },
        validationAction: "error",
      });
      const blocked = data(
        await call("POST", path + "/rolls", a.token, {
          kind: "attribute",
          key: "STR",
          purpose: "补记失败",
        }),
        201,
      );
      const blockedFree = data(
        await call("POST", "/dice/rolls", a.token, {
          expression: "1d8",
          tableId: s.id,
          purpose: "补记失败的自由骰",
          visibility: "table",
        }),
        201,
      );
      const blockedSecret = data(
        await call("POST", "/dice/rolls", a.token, {
          expression: "1d4",
          tableId: s.id,
          purpose: "补记失败的私骰",
          visibility: "private",
        }),
        201,
      );
      // The returned id reads back before its record is written, under the same visibility.
      assert.deepEqual(
        data(await call("GET", `/dice/rolls/${blockedFree.id}`, a.token)),
        blockedFree,
      );
      assert.deepEqual(
        data(await call("GET", `/dice/rolls/${blockedFree.id}`, b.token)),
        blockedFree,
      );
      assert.deepEqual(
        data(await call("GET", `/dice/rolls/${blockedSecret.id}`, a.token)),
        blockedSecret,
      );
      failure(
        await call("GET", `/dice/rolls/${blockedSecret.id}`, b.token),
        404,
        "DICE_ROLL_NOT_FOUND",
      );
      const held = await col("coc7Messages").findOne({ _id: blocked.id });
      const heldIds = [held._diceRollIds[0], blockedFree.id, blockedSecret.id];
      assert.equal(held._pendingDice.length, 1);
      assert.equal(await col("diceRolls").countDocuments({ _id: { $in: heldIds } }), 0);
      assert.equal(
        await col("coc7Messages").countDocuments({ scenarioId: s.id, content: /补记失败$/ }),
        1,
      );
      await ctx!.db.command({ collMod: "diceRolls", validator: {} });
      await waitFor(
        async () => (await col("diceRolls").countDocuments({ _id: { $in: heldIds } })) === 3,
      );
      assert.deepEqual(
        data(await call("GET", `/dice/rolls/${blockedFree.id}`, b.token)),
        blockedFree,
      );
      assert.equal((await col("coc7Messages").findOne({ _id: blocked.id }))._pendingDice.length, 0);
      await waitFor(
        async () => (await col("coc7Scenarios").findOne({ _id: s.id }))._freeRolls.length === 0,
      );

      // Writes interrupted after the module stored its rolls are finished on restart or replay.
      const draft = (purpose: string, face: number) => ({
        _id: randomUUID(),
        kind: "roll",
        module: "coc7",
        tableId: s.id,
        actorId: a.user.id,
        expression: "1d6",
        terms: [{ sign: 1, count: 1, sides: 6, keep: null, faces: [face], kept: [true] }],
        modifier: 0,
        total: face,
        purpose,
        visibility: "table",
        createdAt: new Date(),
      });
      const inMessage = draft("中断的消息", 4),
        inJournal = draft("中断的自由骰", 5),
        onCard = draft("中断的成长", 6);
      await col("coc7Messages").insertOne({
        _id: randomUUID(),
        scenarioId: s.id,
        userId: a.user.id,
        author: "调查员a",
        kind: "roll",
        content: "1D6：中断的消息",
        roll: { kind: "custom", count: 1, sides: 6, results: [4], total: 4, expression: "1D6" },
        createdAt: new Date(),
        _diceRollIds: [inMessage._id],
        _pendingDice: [inMessage],
      });
      const journalMessage = {
        _id: randomUUID(),
        scenarioId: s.id,
        userId: a.user.id,
        author: "调查员a",
        kind: "roll",
        content: "1d6：中断的自由骰",
        roll: { kind: "custom", count: 1, sides: 6, results: [5], total: 5, expression: "1d6" },
        createdAt: new Date(),
        _diceRollIds: [inJournal._id],
      };
      await col("coc7Scenarios").updateOne(
        { _id: s.id },
        { $push: { _freeRolls: { roll: inJournal, message: journalMessage } } },
      );
      await col("coc7Characters").updateOne(
        { _id: cards[0].id },
        { $push: { _pendingDice: onCard } },
      );
      // A replay finds its stored message and records the roll the interruption lost.
      const replayBody = { operationId: randomUUID(), count: 1, sides: 6, purpose: "重放补记" };
      data(await call("POST", path + "/dice", a.token, replayBody), 201);
      const replayed = await col("coc7Messages").findOne({ _id: replayBody.operationId });
      const lost = await col("diceRolls").findOne({ _id: replayed._diceRollIds[0] });
      await col("diceRolls").deleteOne({ _id: lost._id });
      await col("coc7Messages").updateOne(
        { _id: replayBody.operationId },
        { $set: { _pendingDice: [lost] } },
      );
      data(await call("POST", path + "/dice", a.token, replayBody));
      assert.ok(await col("diceRolls").findOne({ _id: lost._id }));

      // A Luck spend journaled on a roll whose record was never written: the restart records the
      // roll, then finishes the spend, and CoC7 starts.
      const journaled = data(
        await call("POST", path + "/rolls", a.token, {
          kind: "attribute",
          key: "DEX",
          purpose: "重启燃运",
        }),
        201,
      );
      const journaledStored = await col("coc7Messages").findOne({ _id: journaled.id });
      const journaledRecord = await col("diceRolls").findOne({
        _id: journaledStored._diceRollIds[0],
      });
      await col("diceRolls").deleteOne({ _id: journaledRecord._id });
      await col("coc7Characters").updateOne(
        { _id: cards[0].id },
        { $set: { "resources.luck": 30 } },
      );
      const forcedCheck = { ...journaled.roll, value: 50, level: "failure", success: false };
      const restartSpend = randomUUID();
      await col("coc7Messages").updateOne(
        { _id: journaled.id },
        {
          $set: {
            roll: forcedCheck,
            _pendingDice: [journaledRecord],
            _luckPending: {
              operationId: restartSpend,
              fingerprint: "restart",
              characterId: cards[0].id,
              amount: 5,
              userId: a.user.id,
              at: new Date(),
              roll: {
                ...forcedCheck,
                value: 45,
                luck: { operationId: restartSpend, amount: 5, originalValue: 50 },
                growthEligible: false,
              },
            },
          },
        },
      );

      await start();
      assert.equal((await call("GET", path + "/room", a.token)).statusCode, 200);
      const recovered = await col("coc7Messages").findOne({ _id: journaled.id });
      assert.equal(recovered._luckPending, undefined);
      assert.equal(recovered.roll.value, 45);
      assert.equal((await col("coc7Characters").findOne({ _id: cards[0].id })).resources.luck, 25);
      assert.deepEqual(
        data(await call("GET", "/dice/rolls/" + journaledRecord._id, a.token)).adjustments.map(
          (x: any) => x.result,
        ),
        [{ from: 50, to: 45 }],
      );
      for (const d of [inMessage, inJournal, onCard])
        assert.ok(await col("diceRolls").findOne({ _id: d._id }), d.purpose);
      assert.equal(
        await col("coc7Messages").countDocuments({ "_pendingDice.0": { $exists: true } }),
        0,
      );
      assert.equal(
        await col("coc7Characters").countDocuments({ "_pendingDice.0": { $exists: true } }),
        0,
      );
      assert.equal((await col("coc7Scenarios").findOne({ _id: s.id }))._freeRolls.length, 0);
      assert.ok(await col("coc7Messages").findOne({ _id: journalMessage._id }));
      const view = data(await call("GET", path, gm.token));
      assert.equal("_freeRolls" in view, false);

      // A module that did not initialize answers 503 on the platform dice routes too.
      const { s: other, path: otherPath } = await openScenario("故障剧本");
      const kept = data(
        await call("POST", "/dice/rolls", a.token, {
          expression: "1d6",
          tableId: other.id,
          visibility: "table",
        }),
        201,
      );
      // Two live combats for one scenario make CoC7's startup index fail, as in rule-readiness.
      const broken = randomUUID();
      await col("coc7Combats").dropIndex("scenarioId_1");
      await col("coc7Combats").insertMany(
        [0, 1].map((index) => ({
          scenarioId: broken,
          status: "active",
          activeActorKeys: ["npc:" + index],
        })),
      );
      await start();
      assert.equal((await call("GET", otherPath + "/room", a.token)).statusCode, 503);
      const chatBefore = await col("coc7Messages").countDocuments({ scenarioId: other.id });
      const refused = await call("POST", "/dice/rolls", a.token, {
        expression: "1d6",
        tableId: other.id,
        visibility: "table",
      });
      assert.equal(refused.statusCode, 503, refused.body);
      assert.match(refused.json().error.message, /CoC7/);
      assert.equal((await call("GET", `/dice/rolls/${kept.id}`, a.token)).statusCode, 503);
      assert.equal(await col("coc7Messages").countDocuments({ scenarioId: other.id }), chatBefore);
      await col("coc7Combats").deleteMany({ scenarioId: broken });
      await start();
      data(await call("GET", `/dice/rolls/${kept.id}`, a.token));

      // A free roll whose request passed the access check before sealing is refused after it.
      const table = await ctx!.dice.findTable(s.id, a.user);
      assert.ok(table?.access.active);
      const admittedBeforeSeal = draft("封存前已接受", 3);
      const sealedMessage = {
        ...journalMessage,
        _id: randomUUID(),
        _diceRollIds: [admittedBeforeSeal._id],
      };
      await col("coc7Scenarios").updateOne(
        { _id: s.id },
        { $push: { _freeRolls: { roll: admittedBeforeSeal, message: sealedMessage } } },
      );
      data(await call("POST", path + "/end", gm.token));
      const late = await ctx!.dice.freeRoll(
        table!.module,
        {
          tableId: s.id,
          actorId: a.user.id,
          expression: "1d20",
          purpose: "封存之后",
          visibility: "table",
        },
        { user: a.user } as any,
      );
      assert.equal(late, null);
      assert.equal(await col("diceRolls").countDocuments({ purpose: "封存之后" }), 0);
      assert.equal(await col("coc7Messages").countDocuments({ content: /封存之后/ }), 0);
      failure(
        await call("POST", "/dice/rolls", a.token, {
          expression: "1d20",
          tableId: s.id,
          visibility: "table",
        }),
        409,
        "DICE_TABLE_NOT_ACTIVE",
      );
      // The roll admitted before sealing was finished first and sits before the seal notice.
      const seal = await col("coc7Messages").findOne({
        scenarioId: s.id,
        content: "本次调查已结束。记录封存。",
      });
      const finished = await col("coc7Messages").findOne({ _id: sealedMessage._id });
      assert.ok(finished.createdAt < seal.createdAt);
      assert.ok(await col("diceRolls").findOne({ _id: admittedBeforeSeal._id }));
      assert.equal((await col("coc7Scenarios").findOne({ _id: s.id }))._freeRolls.length, 0);

      // A Luck spend that charged Luck but could not record its adjustment is finished by the
      // same request after the investigation was sealed; a new spend after sealing is refused.
      const { path: luckPath } = await openScenario("燃运剧本");
      const luckCheck = async (key: string, purpose: string) => {
        const m = data(
          await call("POST", luckPath + "/rolls", a.token, { kind: "attribute", key, purpose }),
          201,
        );
        await col("coc7Messages").updateOne(
          { _id: m.id },
          { $set: { "roll.value": 50, "roll.level": "failure", "roll.success": false } },
        );
        return m;
      };
      const started = await luckCheck("STR", "封存前开始的燃运"),
        lateCheck = await luckCheck("DEX", "封存后的新燃运");
      const startedRecord = (await col("coc7Messages").findOne({ _id: started.id }))
        ._diceRollIds[0];
      await col("coc7Characters").updateOne(
        { _id: cards[0].id },
        { $set: { "resources.luck": 60 } },
      );
      await ctx!.db.command({
        collMod: "diceRolls",
        validator: { $expr: { $eq: [1, 0] } },
        validationAction: "error",
      });
      const startedSpend = { operationId: randomUUID(), amount: 5 };
      const luckUrl = luckPath + "/rolls/" + started.id + "/luck";
      assert.equal((await call("POST", luckUrl, a.token, startedSpend)).statusCode, 500);
      assert.equal((await col("coc7Characters").findOne({ _id: cards[0].id })).resources.luck, 55);
      // Writing still fails when CoC7 restarts; it starts anyway and the investigation is sealed.
      await start();
      ctx!.dice.stop(); // no background retry: the original request has to finish the spend
      assert.equal((await call("GET", luckPath + "/room", a.token)).statusCode, 200);
      const stuck = await col("coc7Messages").findOne({ _id: started.id });
      assert.equal(stuck.roll.value, 50);
      assert.ok(stuck._luckPending);
      data(await call("POST", luckPath + "/end", gm.token));
      await ctx!.db.command({ collMod: "diceRolls", validator: {} });
      const resumed = data(await call("POST", luckUrl, a.token, startedSpend));
      assert.equal(resumed.roll.value, 45);
      assert.equal((await col("coc7Characters").findOne({ _id: cards[0].id })).resources.luck, 55);
      assert.deepEqual(
        data(await call("GET", `/dice/rolls/${startedRecord}`, a.token)).adjustments.map(
          (x: any) => x.result,
        ),
        [{ from: 50, to: 45 }],
      );
      failure(
        await call("POST", luckPath + "/rolls/" + lateCheck.id + "/luck", a.token, {
          operationId: randomUUID(),
          amount: 5,
        }),
        409,
        "COC_ROOM_CLOSED",
      );

      // A free roll moving from the journal into the ledger between GET's two lookups still
      // reads back. (Background retries are stopped above, so the roll stays in the journal.)
      const { s: moving } = await openScenario("转存剧本");
      await ctx!.db.command({
        collMod: "diceRolls",
        validator: { $expr: { $eq: [1, 0] } },
        validationAction: "error",
      });
      const inTransit = data(
        await call("POST", "/dice/rolls", a.token, {
          expression: "1d12",
          tableId: moving.id,
          purpose: "转存中",
          visibility: "table",
        }),
        201,
      );
      await ctx!.db.command({ collMod: "diceRolls", validator: {} });
      assert.equal(await col("diceRolls").countDocuments({ _id: inTransit.id }), 0);
      const coc7 = (await ctx!.dice.findTable(moving.id, a.user))!.module;
      const journalLookup = coc7.admittedRoll!;
      coc7.admittedRoll = async (rollId) => {
        // The module finishes the roll right after GET missed it in the ledger.
        const entry = (await col("coc7Scenarios").findOne({ _id: moving.id }))._freeRolls.find(
          (e: any) => e.roll._id === rollId,
        );
        if (entry) {
          await col("diceRolls").insertOne(entry.roll);
          await col("coc7Scenarios").updateOne(
            { _id: moving.id },
            { $pull: { _freeRolls: { "roll._id": rollId } } },
          );
        }
        return journalLookup(rollId);
      };
      try {
        assert.deepEqual(
          data(await call("GET", `/dice/rolls/${inTransit.id}`, b.token)),
          inTransit,
        );
      } finally {
        coc7.admittedRoll = journalLookup;
      }
      assert.deepEqual(data(await call("GET", `/dice/rolls/${inTransit.id}`, b.token)), inTransit);
    } finally {
      await ctx?.db.dropDatabase();
      await ctx?.app.close();
    }
  },
);
