import assert from "node:assert/strict";
import test from "node:test";
import {
  entryCommand,
  knownEntry,
  mythosRequest,
  retryMythos,
  secretEntry,
  selectedSecret,
} from "../src/coc7/mythos";

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [field, value] of Object.entries(values)) data.set(field, value);
  return data;
}

const mixed = form({
  name: " 退散祝词 ",
  category: " 防护 ",
  time: "三轮",
  mpSpend: "6",
  hpCost: "0",
  powCost: "",
  sanCost: "1D6",
  cmiInitial: "5",
  cmiFull: "0",
  mythosRating: "15",
  trueName: "伊波恩之缚",
  hiddenCost: "代价",
  backlash: "后果",
  notes: "暗注",
  characterId: "别人的卡",
  entryId: "旧条目",
  verified: "true",
  mastered: "true",
  operationId: "旧操作",
});

test("法术仅含卡主已知信息、保留零代价，不接受机密、研读字段或伪造的核验进度", () => {
  assert.deepEqual(knownEntry(mixed, "spell", "原编号"), {
    id: "原编号",
    kind: "spell",
    name: "退散祝词",
    category: "防护",
    time: "三轮",
    mpSpend: 6,
    hpCost: 0,
    sanCost: "1D6",
  });
});

test("典籍分开初读、通读和评级，不带额外施法费用", () => {
  const data = form({
    name: "无名祭祀书",
    sanCost: "1D8",
    cmiInitial: "5",
    cmiFull: "0",
    mythosRating: "15",
    mpSpend: "6",
    summary: " ",
  });
  assert.deepEqual(knownEntry(data, "tome", "book"), {
    id: "book",
    kind: "tome",
    name: "无名祭祀书",
    sanCost: "1D8",
    cmiInitial: 5,
    cmiFull: 0,
    mythosRating: 15,
  });
});

test("机密仅带当前卡和条目编号，不复用人物卡表单或操作号，支持清空", () => {
  assert.deepEqual(secretEntry(mixed, "本卡", "本条目"), {
    characterId: "本卡",
    entryId: "本条目",
    trueName: "伊波恩之缚",
    hiddenCost: "代价",
    backlash: "后果",
    notes: "暗注",
  });
  assert.deepEqual(secretEntry(form({ trueName: " " }), "A", "B"), {
    characterId: "A",
    entryId: "B",
  });
});

test("授予或核验绑定当前卡与版本，局外自填不带桌内卡号，保留条目原编号", () => {
  const entry = knownEntry(mixed, "spell", "原编号");
  const fields = { entry, entryId: entry.id, version: 7 };
  assert.deepEqual(entryCommand(entry, 7, "A"), { ...fields, characterId: "A", action: "grant" });
  assert.deepEqual(entryCommand(entry, 7), { ...fields, action: "save" });
});

test("本桌机密同时匹配卡与条目，未找到时不借用同号条目的秘密", () => {
  const secrets = [secretEntry(mixed, "A", "X"), secretEntry(mixed, "B", "Y")];
  assert.equal(selectedSecret(secrets, "B", "Y").trueName, "伊波恩之缚");
  assert.deepEqual(selectedSecret(secrets, "B", "X"), { characterId: "B", entryId: "X" });
});

test("拒绝空名、非法骰式、负代价、非整数和过大的永久献祭", () => {
  for (const fields of [
    { name: " " },
    { sanCost: "1D1" },
    { hpCost: "-1" },
    { mpSpend: "1.5" },
    { powCost: "100" },
  ]) {
    const data = form({ name: "法术" });
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    assert.throws(() => knownEntry(data, "spell", "A"));
  }
  assert.equal(
    knownEntry(form({ name: "法术", sanCost: "10d100+99" }), "spell", "A").sanCost,
    "10d100+99",
  );
});

test("同次重试保留序列化内容与操作编号，下一次结算另用新号", () => {
  const path = "/coc7/scenarios/table/mythos/entries";
  const command = { version: 7, entry: knownEntry(mixed, "spell", "A"), operationId: "旧操作" };
  const request = mythosRequest(path, command);
  command.version++;
  command.entry.mpSpend = 12;
  const frozen = JSON.parse(request.body);
  assert.equal(request.path, path);
  assert.equal(frozen.version, 7);
  assert.equal(frozen.entry.mpSpend, 6);
  assert.match(frozen.operationId, /^[0-9a-f-]{36}$/);
  assert.notEqual(frozen.operationId, JSON.parse(mythosRequest(path, command).body).operationId);
  assert.ok([0, 408, 429, 500, 503].every(retryMythos));
  assert.ok(![400, 401, 403, 404, 409].some(retryMythos));
});
