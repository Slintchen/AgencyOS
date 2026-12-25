import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { GridFSBucket, MongoClient } from "mongodb";
import type { ModuleStorage } from "../src/sdk/index.js";
import type { Scenario } from "../src/coc7/api.js";
import { applyEffect, chaseOptions, prepareEffect } from "../src/coc7/chase-roster.js";
import { chaseResponses } from "../src/coc7/chase-schema.js";
import { npcInput } from "../src/coc7/npc.js";
import { profileSchema } from "../src/coc7/rules.js";

test("CoC7 追逐：名单按桌筛选，扣血和扣弹共用一条可恢复回执", async (t) => {
  const client = new MongoClient(process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017", {
    serverSelectionTimeoutMS: 5000,
  });
  const raw = client.db("triangle_chase_roster_" + randomUUID().replaceAll("-", ""));
  const db: ModuleStorage = {
    databaseName: raw.databaseName,
    collection: (name) => raw.collection(name),
    bucket: (bucketName) => new GridFSBucket(raw, { bucketName }),
  };
  t.after(async () => {
    try {
      await raw.dropDatabase();
    } finally {
      await client.close();
    }
  });
  const ownerId = randomUUID(),
    cardId = randomUUID(),
    npcId = randomUUID();
  const s: Scenario = {
    _id: randomUUID(),
    keeperId: randomUUID(),
    keeperName: "KP",
    title: "追逐",
    summary: "",
    keeperNotes: "",
    era: "1920s",
    scheduledAt: "",
    capacity: 2,
    pointBuy: false,
    pointCap: null,
    recommendation: "",
    status: "active",
    version: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    participants: [
      { characterId: cardId, characterName: "司机", userId: ownerId, displayName: "甲" },
    ],
  };
  const other = { ...s, _id: randomUUID() };
  const tables = db.collection<Scenario>("coc7Scenarios");
  await tables.insertMany([s, other]);
  const cards = db.collection<{ _id: string; [key: string]: unknown }>("coc7Characters");
  const npcs = db.collection<{ _id: string; [key: string]: unknown }>("coc7Npcs");
  const profile = profileSchema.parse({ name: "司机", age: 26, occupationId: "occ-2" });
  profile.backpack.weapons[2] = { typeId: "weapon-62", name: "霰弹枪" };
  const untouched = { key: "legacy", rounds: 1, reserve: 2, jammed: true };
  await cards.insertOne({
    _id: cardId,
    ownerId,
    version: 0,
    profile,
    growth: { "left-29": 7 },
    stats: { STR: 60, DEX: 60, CON: 55, SIZ: 50, EDU: 70, INT: 50, POW: 50, APP: 50 },
    resources: { hp: 9, san: 51 },
    ammunition: { 4: untouched },
  });
  const gun = { name: "手枪", skill: "手枪", damage: "1D10", value: 60, ammo: "5/8" };
  const npc = {
    ...npcInput.parse({
      name: "追兵",
      notes: "不应公开",
      move: "10",
      skills: [{ name: "骑乘", value: 44 }],
      weapons: [gun, { ...gun, damage: "手动裁定", ammo: "3" }],
    }),
    _id: npcId,
    scenarioId: s._id,
    keeperId: s.keeperId,
    version: 0,
  };
  await npcs.insertMany([
    npc,
    { ...npc, _id: randomUUID(), scenarioId: other._id },
    { ...npc, _id: randomUUID(), keeperId: randomUUID() },
  ]);
  const actor = `investigator:${cardId}`;
  const body = () => ({
    action: "effect" as const,
    operationId: randomUUID(),
    chaseId: randomUUID(),
    version: 0,
    actor,
    actorVersion: 0,
    damage: 1,
  });
  const key = (name: string, skill: string, damage: string, capacity: number) =>
    createHash("sha256").update(JSON.stringify({ name, skill, damage, capacity })).digest("hex");

  await t.test("名单只给已核实的座位和本桌 NPC；未选规格、手动槽和密注不输出", async () => {
    const options = await chaseOptions(db, s);
    chaseResponses["GET /coc7/scenarios/{id}/chase/options"].parse({ data: { options } });
    assert.equal(options.length, 2);
    assert.equal(options[0].drive, 27);
    assert.equal(options[0].mov, 9);
    assert.deepEqual(options[0].weapons, [
      { slot: 2, name: "霰弹枪", capacity: 5, rounds: 5, reserve: 0, jammed: false },
    ]);
    assert.equal(options[1].ride, 44);
    assert.deepEqual(options[1].weapons, []);
    const wrongOwner = { ...s, participants: [{ ...s.participants[0], userId: randomUUID() }] };
    assert.equal((await chaseOptions(db, wrongOwner)).length, 1);
    await assert.rejects(prepareEffect(db, wrongOwner, body()), { code: "COC_CHASE_NOT_FOUND" });
    assert.deepEqual(await chaseOptions(db, { ...s, status: "completed" }), []);
  });

  await t.test(
    "跨桌旧草稿失效；预约、活动战斗与未结算效果都阻止写入，释放后迟到写仍无效",
    async () => {
      const battles = db.collection<{ _id: string; [key: string]: unknown }>("coc7Combats");
      const reserved = await prepareEffect(db, s, body());
      await tables.updateOne(
        { _id: other._id },
        { $set: { "_combat.draft.activeActorKeys": [actor] } },
      );
      assert.equal(await applyEffect(db, s, reserved), false);
      assert.equal((await tables.findOne({ _id: other._id }))?._recoveryEpoch, 1);
      await tables.updateOne({ _id: other._id }, { $unset: { _combat: "" } });
      assert.equal(await applyEffect(db, s, reserved), false);
      for (const battle of [
        { status: "active", activeActorKeys: [actor] },
        { status: "ended", effects: [{ actorId: cardId }] },
      ]) {
        const _id = randomUUID();
        await battles.insertOne({ _id, ...battle });
        const effect = await prepareEffect(db, s, body());
        assert.equal(await applyEffect(db, s, effect), false);
        await battles.deleteOne({ _id });
        assert.equal(await applyEffect(db, s, effect), false);
      }
      assert.equal((await cards.findOne({ _id: cardId }))?.version, 0);
    },
  );

  await t.test(
    "HP 最低为零，指定槽扣弹与版本一起更新；并发恢复、后续改卡和新版本冲突",
    async () => {
      const stale = await prepareEffect(db, s, body());
      const command = { ...body(), damage: 99, slot: 2, shots: 2 };
      const effect = await prepareEffect(db, s, command);
      assert.equal(await applyEffect(db, other, effect), false);
      assert.deepEqual(
        await Promise.all([applyEffect(db, s, effect), applyEffect(db, s, effect)]),
        [true, true],
      );
      assert.equal(await applyEffect(db, s, stale), false);
      const card = await cards.findOne({ _id: cardId });
      assert.equal(card?.version, 1);
      assert.deepEqual(card?.resources, { hp: 0, san: 51 });
      assert.deepEqual(card?.ammunition, {
        4: untouched,
        2: {
          key: key("霰弹枪", "步枪/霰弹枪", "4D6/2D6/1D6", 5),
          rounds: 3,
          reserve: 0,
          jammed: false,
        },
      });
      await assert.rejects(prepareEffect(db, s, body()), { code: "COC_CHASE_CONFLICT" });
      await assert.rejects(prepareEffect(db, s, { ...command, damage: 1 }), {
        code: "COC_OPERATION_CONFLICT",
      });
      await cards.updateOne({ _id: cardId }, { $set: { "resources.hp": 7, version: 2 } });
      assert.equal(await applyEffect(db, s, effect), true);
      const damage = await prepareEffect(db, s, { ...body(), actorVersion: 2 });
      assert.equal(await applyEffect(db, s, damage), true);
      const after = await cards.findOne({ _id: cardId });
      assert.deepEqual(after?.resources, { hp: 6, san: 51 });
      assert.deepEqual(after?.ammunition, card?.ammunition);
    },
  );

  await t.test("NPC 以已有指纹匹配弹匣：未填 HP 可只扣弹，卡壳、余弹不足、缺参数拒绝", async () => {
    const cmd = { ...body(), actor: `npc:${npcId}`, damage: 0, slot: 0, shots: 2 };
    const magazine = { key: key("手枪", "手枪", "1D10", 8), rounds: 3, reserve: 9, jammed: true };
    const invalid = { code: "COC_CHASE_INPUT" };
    await assert.rejects(prepareEffect(db, s, cmd), invalid);
    await npcs.updateOne({ _id: npcId }, { $set: { ammunition: { 0: magazine } } });
    await assert.rejects(prepareEffect(db, s, cmd), invalid);
    await npcs.updateOne({ _id: npcId }, { $set: { "ammunition.0.jammed": false } });
    await assert.rejects(prepareEffect(db, s, { ...cmd, damage: 1 }), invalid);
    await assert.rejects(prepareEffect(db, s, { ...cmd, shots: 4 }), invalid);
    await assert.rejects(prepareEffect(db, s, { ...cmd, slot: undefined }), invalid);
    const effect = await prepareEffect(db, s, cmd);
    assert.equal(await applyEffect(db, s, effect), true);
    assert.equal(await applyEffect(db, s, effect), true);
    const saved = await npcs.findOne({ _id: npcId });
    assert.equal(saved?.version, 1);
    assert.equal(saved?.hp, undefined);
    assert.deepEqual(saved?.ammunition, { 0: { ...magazine, jammed: false, rounds: 1 } });
  });
});
