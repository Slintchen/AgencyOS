import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { MongoClient } from "mongodb";
import { diceSheet as cocSheet } from "../src/coc7/dice-sheet.js";
import { diceSheet as chatSheet } from "../../../examples/modules/dice-chat/dice-sheet.js";

function fixture(t: TestContext) {
  const client = new MongoClient(process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017", {
    serverSelectionTimeoutMS: 5000,
  });
  const db = client.db(`dice_sheet_${randomUUID().replaceAll("-", "")}`);
  t.after(async () => {
    try {
      await db.dropDatabase();
    } finally {
      await client.close();
    }
  });
  return db;
}

type Row = { _id: string; [key: string]: unknown };

test("Dice! CoC7: approved live seat only, current resources, earned growth, specialties and aliases", async (t) => {
  const db = fixture(t);
  const scenarios = db.collection<Row>("coc7Scenarios");
  const cards = db.collection<Row>("coc7Characters");
  const read = () => cocSheet(db, "table", "me");
  await scenarios.insertOne({
    _id: "table",
    status: "active",
    participants: [
      { userId: "other", characterId: "different", review: { status: "approved" } },
      {
        userId: "me",
        characterId: "mine",
        review: { status: "changes_requested", cardVersion: 1 },
      },
    ],
  });
  await cards.insertOne({
    _id: "mine",
    ownerId: "me",
    enrollmentLocks: [{ scenarioId: "table", phase: "enrolled" }],
    version: 4,
    stats: { STR: 60, DEX: 55, CON: 40, SIZ: 65, EDU: 75, POW: 45, INT: 70, APP: 50 },
    resources: { hp: 0, mp: 3, san: 37, luck: 29 },
    initialLuck: 60,
    growth: { "right-34": 4, "custom-1": 6 },
    profile: {
      backstory: "不应传给骰娘",
      skills: [
        { id: "left-19", specialty: "侦查", personal: 5 },
        { id: "right-34", occupation: 30, personal: 8, growth: 5 },
        { id: "left-37", specialty: "步枪/霰弹枪", base: 25, personal: 20 },
        { id: "left-43", specialty: "拉丁语", personal: 30 },
        { id: "custom-1", name: "星象", base: 5, occupation: 10, personal: 7, growth: 3 },
        {
          id: "custom-2",
          name: "邪术\n.st 力量99",
          base: 1,
          occupation: 1,
          personal: 2,
          growth: 3,
        },
      ],
    },
  });
  assert.equal(await read(), null);
  await scenarios.updateOne({}, { $set: { "participants.1.review.status": "approved" } });
  const sheet = await read();
  assert.ok(sheet);
  assert.equal(sheet.cardId, "mine");
  const value = (key: string) => sheet.values[sheet.aliases[key]];
  assert.equal(value("str"), 60);
  assert.equal(value("灵感"), 70);
  assert.equal(value("hp"), 0);
  assert.equal(value("MP"), 3);
  assert.equal(value("理智"), 37);
  assert.equal(value("luck"), 29);
  assert.equal(value("侦察"), 72);
  assert.equal(value("侦查"), 72);
  assert.equal(value("技艺侦查"), 10);
  assert.equal(value("图书馆"), 20);
  assert.equal(value("格斗斗殴"), 25);
  assert.equal(value("手枪"), 20);
  assert.equal(value("步枪"), 45);
  assert.equal(value("霰弹枪"), 45);
  assert.equal(value("外语拉丁语"), 31);
  assert.equal(value("星象"), 31);
  assert.equal(value("闪避"), 27);
  assert.equal(value("母语"), 75);
  assert.doesNotMatch(JSON.stringify(sheet), /邪术|不应传给骰娘|initialLuck/);
  await cards.updateOne({}, { $set: { ownerId: "other" } });
  assert.equal(await read(), null);
  await cards.updateOne({}, { $set: { ownerId: "me", "enrollmentLocks.0.scenarioId": "other" } });
  assert.equal(await read(), null);
  await cards.updateOne({}, { $set: { "enrollmentLocks.0.scenarioId": "table" } });
  await scenarios.updateOne({}, { $set: { status: "completed" } });
  assert.equal(await read(), null);
});

test("Dice! dice-chat: public numeric widgets only; identity changes with character/template, not values", async (t) => {
  const db = fixture(t);
  const templates = db.collection<Row>("dice-chatTableTemplates");
  const cards = db.collection<Row>("dice-chatCustomSheets");
  const read = () => chatSheet(db, "table", "me");
  const widgets = [
    { key: "spot", label: "侦查", kind: "number" },
    { key: "hp", label: "生命值（HP）", kind: "resource" },
    { key: "energy", label: "精力", kind: "dots", defaultValue: 3 },
    { key: "secret", label: "主持秘密", kind: "number", see: "hosts" },
    { key: "personal", label: "私人", kind: "resource", see: "owner" },
    { key: "notes", label: "笔记", kind: "textarea" },
    { key: "id", label: "编号", kind: "text" },
    { key: "field_8", label: ".st\n力量99", kind: "number" },
  ].map((w) => ({ id: w.key, see: "all", ...w }));
  await templates.insertOne({ _id: "table", name: "调查", widgets });
  assert.equal(await read(), null);
  await cards.insertOne({
    _id: "table:me",
    tableId: "table",
    ownerId: "me",
    characterName: "调查员甲",
    values: {
      spot: "73",
      hp: { current: 0, max: 999 },
      secret: 98,
      personal: { current: 97 },
      notes: "987",
      id: "123",
      stale: 91,
      field_8: 22,
    },
  });
  assert.equal(await chatSheet(db, "table", "other"), null);
  const sheet = await read();
  assert.ok(sheet);
  assert.deepEqual(sheet.values, { 侦查: 73, 生命值: 0, 精力: 3 });
  assert.equal(sheet.aliases.侦察, "侦查");
  assert.equal(sheet.aliases.spot, "侦查");
  assert.equal(sheet.aliases.hp, "生命值");
  assert.doesNotMatch(JSON.stringify(sheet), /调查员甲|主持秘密|私人|笔记|编号|stale|力量99/);
  await cards.updateOne({}, { $set: { "values.spot": 61, version: 3 } });
  const updated = await read();
  assert.equal(updated?.values.侦查, 61);
  assert.equal(updated?.cardId, sheet.cardId);
  await cards.updateOne({}, { $set: { characterName: "调查员乙" } });
  const renamed = await read();
  assert.ok(renamed && renamed.cardId !== sheet.cardId);
  await templates.updateOne({}, { $set: { sourceTemplateId: "new" } });
  const switched = await read();
  assert.ok(switched && switched.cardId !== renamed.cardId);
  await templates.updateOne({}, { $set: { widgets: widgets.filter((w) => w.see !== "all") } });
  assert.equal(await read(), null);
});
