import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { MongoClient } from "mongodb";
import type { Scenario } from "../src/coc7/api.js";
import type { CombatState } from "../src/coc7/combat-rules.js";
import { createScenarioCombat } from "../src/coc7/scenario-combat.js";

test("CoC7：剧本封存与开战共享状态保护，重试和重启可恢复", async (t) => {
  const client = new MongoClient(process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017", {
    serverSelectionTimeoutMS: 5000,
  });
  const db = client.db("triangle_combat_lifecycle_" + randomUUID().replaceAll("-", ""));
  t.after(async () => {
    try {
      await db.dropDatabase();
    } finally {
      await client.close();
    }
  });
  const scenarios = db.collection<Scenario>("coc7Scenarios");
  const combats = db.collection<CombatState>("coc7Combats");
  const matchActive = { unique: true, partialFilterExpression: { status: "active" } };
  await combats.createIndex({ scenarioId: 1 }, matchActive);
  await combats.createIndex({ activeActorKeys: 1 }, matchActive);
  const lifecycle = createScenarioCombat(db);
  const keeperId = randomUUID();

  async function scenario(status: Scenario["status"] = "active") {
    const id = randomUUID();
    await scenarios.insertOne({
      _id: id,
      status,
      keeperId,
      keeperName: "守密人",
      title: "生命周期测试",
      summary: "",
      keeperNotes: "",
      era: "1920s",
      scheduledAt: "",
      capacity: 1,
      pointBuy: false,
      pointCap: null,
      recommendation: "",
      participants: [],
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return id;
  }
  const hash = "original-start";
  function draft(scenarioId: string, actor = randomUUID()): CombatState {
    const id = randomUUID();
    return {
      _id: id,
      combatId: id,
      keeperId,
      scenarioId,
      activeActorKeys: [actor],
      actors: [],
      version: 0,
      status: "active",
      mode: "manual",
      round: 1,
      index: 0,
      order: [],
      effects: [],
      outbox: [],
      operations: { [id]: { hash } },
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  }
  const start = (battle: CombatState) =>
    lifecycle.start(battle.scenarioId, battle._id, hash, async () => battle);

  await t.test("先封存时，已经通过前置检查的开战请求无法落库", async () => {
    const id = await scenario();
    const battle = draft(id);
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const pending = lifecycle.start(id, battle._id, hash, async () => {
      entered.resolve();
      await resume.promise;
      return battle;
    });
    await entered.promise;
    try {
      assert.equal((await lifecycle.close(id)).kind, "closed");
    } finally {
      resume.resolve();
    }
    assert.deepEqual(await pending, { kind: "closed" });
    assert.equal(await combats.findOne({ _id: battle._id }), null);
  });

  await t.test("跨桌追逐扣款在部署期间收尾，只有选中该角色的旧草稿失效", async () => {
    const id = await scenario(),
      other = await scenario(),
      characterId = randomUUID();
    const actor = `investigator:${characterId}`;
    await scenesForTest();
    async function scenesForTest() {
      await db
        .collection<{ _id: string }>("coc7Scenarios")
        .updateOne({ _id: id }, { $set: { participants: [{ characterId }], _recoveryEpoch: 1 } });
      await db
        .collection<{ _id: string }>("coc7Scenarios")
        .updateOne({ _id: other }, { $set: { "_chaseEffect.effect.actor": actor } });
    }
    const battle = draft(id, actor);
    const result = await lifecycle.start(id, battle._id, hash, async () => {
      await scenarios.updateOne({ _id: other }, { $unset: { _chaseEffect: "" } });
      return battle;
    });
    assert.equal(result.kind, "busy");
    assert.equal(await combats.findOne({ _id: battle._id }), null);
    await scenesForTest();
    assert.equal((await start(draft(id))).kind, "started");
    await scenarios.updateOne({ _id: other }, { $unset: { _chaseEffect: "" } });
  });

  await t.test("先取得开战占位时，重启能续建战斗，封存须等结束记录送达", async () => {
    const id = await scenario();
    const battle = draft(id);
    await scenarios.updateOne(
      { _id: id },
      { $set: { _combat: { combatId: battle._id, attempt: randomUUID(), draft: battle } } },
    );
    assert.equal((await lifecycle.close(id)).kind, "busy");
    const restarted = createScenarioCombat(db);
    await restarted.recover();
    await restarted.recover();
    const persisted = await combats.findOne({ _id: battle._id });
    assert.equal(persisted?.status, "active");
    assert.deepEqual((await scenarios.findOne({ _id: id }))?._combat, { combatId: battle._id });
    assert.equal((await lifecycle.close(id)).kind, "busy");
    assert.equal((await start(battle)).kind, "started");
    assert.equal(
      (await lifecycle.start(id, battle._id, "different-start", async () => battle)).kind,
      "operationChanged",
    );

    const ended = { ...battle, status: "ended" as const, outbox: [{ _id: "result" }] };
    await combats.replaceOne({ _id: battle._id }, ended);
    await restarted.releaseFinished(ended);
    assert.equal((await lifecycle.close(id)).kind, "busy");
    await combats.updateOne({ _id: battle._id }, { $set: { outbox: [] } });
    await createScenarioCombat(db).recover();
    assert.equal((await lifecycle.close(id)).kind, "closed");
  });

  await t.test("参战者冲突不会留下占位，同一操作可在冲突解除后重试", async () => {
    const actor = randomUUID();
    const first = draft(await scenario(), actor);
    assert.equal((await start(first)).kind, "started");
    const next = draft(await scenario(), actor);
    const attempts = await Promise.all([start(next), start(next)]);
    assert.deepEqual(
      attempts.map((result) => result.kind),
      ["busy", "busy"],
    );
    assert.equal((await scenarios.findOne({ _id: next.scenarioId }))?._combat, undefined);
    assert.equal(
      await combats.countDocuments({ scenarioId: next.scenarioId, status: "active" }),
      0,
    );

    await combats.updateOne({ _id: first._id }, { $set: { status: "ended" } });
    await lifecycle.releaseFinished({ ...first, status: "ended" });
    assert.equal((await start(next)).kind, "started");
    assert.equal(await combats.countDocuments({ _id: next._id, status: "active" }), 1);
  });

  await t.test("重启接管旧版活动战斗，并收束已封存剧本留下的战斗", async () => {
    const active = draft(await scenario());
    const orphan = draft(await scenario("completed"));
    await combats.insertMany([active, { ...orphan, outbox: [{ _id: "retained" }] }]);
    await createScenarioCombat(db).recover();
    assert.equal((await lifecycle.close(active.scenarioId)).kind, "busy");
    const repaired = await combats.findOne({ _id: orphan._id });
    assert.equal(repaired?.status, "ended");
    assert.deepEqual(repaired?.outbox, [{ _id: "retained" }]);
  });
});
