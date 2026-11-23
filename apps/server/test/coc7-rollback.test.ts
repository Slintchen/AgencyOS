import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";
import { prepareLegacyCombatData } from "../../../scripts/release/deploy.mjs";

test("CoC7 旧版回滚只清理开战内部状态，保留已写入的战斗、效果和消息", async (t) => {
  const databaseName = "triangle_legacy_rollback_" + randomUUID().replaceAll("-", "");
  const endpoint = new URL(process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017");
  endpoint.pathname = "/" + databaseName;
  const uri = endpoint.toString();
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  const db = client.db(databaseName);
  t.after(async () => {
    try {
      await db.dropDatabase();
    } finally {
      await client.close();
    }
  });

  const scenarios = db.collection<{ _id: string }>("coc7Scenarios");
  const combats = db.collection<{ _id: string }>("coc7Combats");
  const messages = db.collection<{ _id: string }>("coc7Messages");
  const scenario = { _id: "active", status: "active", version: 4 };
  const pendingScenario = { _id: "pending", status: "active", version: 3 };
  const endedScenario = { _id: "ended", status: "completed", version: 8 };
  const battle = {
    _id: "written",
    scenarioId: scenario._id,
    status: "active",
    actors: [],
    operations: { written: { hash: "confirmed" } },
    effects: [{ id: "effect" }],
    outbox: [{ _id: "pending-message" }],
  };
  const ended = {
    _id: "previous-battle",
    scenarioId: endedScenario._id,
    status: "ended",
    effects: [],
    outbox: [],
  };
  const rejected = { _id: "rejected", scenarioId: pendingScenario._id, status: "start_rejected" };
  const posted = { _id: "posted-message", scenarioId: scenario._id, content: "已写入的测试消息" };
  await scenarios.insertMany([
    { ...scenario, _combat: { combatId: battle._id, draft: battle } },
    { ...pendingScenario, _combat: { combatId: rejected._id, draft: { actors: [] } } },
    { ...endedScenario, _combat: { combatId: ended._id } },
  ]);
  await combats.insertMany([battle, ended, rejected]);
  await messages.insertOne(posted);

  await assert.rejects(
    prepareLegacyCombatData(root, uri, databaseName + "_unexpected"),
    /Unexpected database/,
  );
  assert.equal(await scenarios.countDocuments({ _combat: { $exists: true } }), 3);
  assert.deepEqual(await combats.findOne({ _id: rejected._id }), rejected);

  await prepareLegacyCombatData(root, uri, databaseName);
  await prepareLegacyCombatData(root, uri, databaseName);
  assert.deepEqual(await scenarios.findOne({ _id: scenario._id }), scenario);
  assert.deepEqual(await scenarios.findOne({ _id: pendingScenario._id }), pendingScenario);
  assert.deepEqual(await scenarios.findOne({ _id: endedScenario._id }), endedScenario);
  assert.deepEqual(await combats.findOne({ _id: battle._id }), battle);
  assert.deepEqual(await combats.findOne({ _id: ended._id }), ended);
  assert.equal(await combats.findOne({ _id: rejected._id }), null);
  assert.deepEqual(await messages.findOne({ _id: posted._id }), posted);
});
