import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { Npc } from "../src/coc7/npc-api.js";
import { npcInput } from "../src/coc7/npc.js";
import { studioActionResponses } from "../src/coc7/studio-action-schema.js";
import type { StudioEnv } from "../src/coc7/studio-action-types.js";
import { planClue, studioResources } from "../src/coc7/studio-clues.js";
import { planNarration } from "../src/coc7/studio-narrate.js";
import { planNpc } from "../src/coc7/studio-npcs.js";

const person = "$guard.1";
const source = "key.$1";
const base = () => ({ operationId: randomUUID(), version: 1, confirm: true as const });
const create = () => ({ ...base(), mode: "create" as const, resourceId: person, name: "巡夜人" });
const handout = () => ({ ...base(), audience: "table" as const, resourceId: source });
const resources = studioActionResponses["GET /coc7/scenarios/{id}/studio/resources"];

function fixture() {
  const npcs: Npc[] = [];
  const storage = {
    collection(name: string) {
      assert.equal(name, "coc7Npcs");
      return {
        async findOne(filter: Pick<Npc, "_id" | "scenarioId" | "keeperId">) {
          return (
            npcs.find(
              (n) =>
                n._id === filter._id &&
                n.scenarioId === filter.scenarioId &&
                n.keeperId === filter.keeperId,
            ) ?? null
          );
        },
      };
    },
  } as unknown as StudioEnv["storage"];
  const cursor = { releaseId: randomUUID(), chapterId: randomUUID(), version: 1 };
  const seat = (name: string) => ({
    userId: randomUUID(),
    characterId: randomUUID(),
    displayName: name,
    characterName: name,
  });
  const a = seat("甲"),
    b = seat("乙");
  const s: StudioEnv["s"] = {
    _id: randomUUID(),
    _studio: cursor,
    createdBy: randomUUID(),
    keeperId: randomUUID(),
    keeperName: "接任主持",
    title: "雾港",
    summary: "",
    keeperNotes: "秘密笔记",
    era: "",
    scheduledAt: "",
    capacity: 4,
    pointBuy: false,
    pointCap: null,
    recommendation: "",
    status: "active",
    participants: [a, b],
    version: 8,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const current: StudioEnv["current"] = {
    ...cursor,
    text: "  铁门紧闭\n\n前往海边  ",
    resources: [
      { id: person, kind: "人物", name: "私稿姓名", detail: "私稿身份" },
      { id: source, kind: "线索", name: "铜钥匙", detail: "刻着船锚" },
      { id: "map", kind: "地图", name: "私稿地图", detail: "私稿路线" },
    ],
  };
  return { env: { storage, s, current }, s, current, a, b, npcs };
}

test("NPC creation uses only confirmed fields and normal sheet defaults; pending links are hidden", async () => {
  const { env, s, a } = fixture();
  const input = create();
  const plan = await planNpc(env, input);
  assert.ok(plan.kind === "npc" && plan.create);
  const { binding, create: npc } = plan;
  assert.deepEqual(binding, { resourceId: person, npcId: npc._id });
  assert.notEqual(npc._id, input.operationId);
  assert.deepEqual(npc, {
    ...npcInput.parse({ name: input.name }),
    _id: binding.npcId,
    scenarioId: s._id,
    keeperId: s.keeperId,
    version: 0,
    createdAt: npc.createdAt,
    updatedAt: npc.createdAt,
  });
  assert.equal(s._studioNpcs, undefined);
  const other = { resourceId: "another", npcId: randomUUID() };
  s._studioNpcs = [other, binding];
  s._studioPending = { operationId: input.operationId, kind: "npc", create: npc };
  assert.deepEqual(studioResources(s, s.keeperId), { clues: [], npcs: [other] });
  assert.deepEqual(studioResources(s, a.userId), { clues: [] });
  delete s._studioPending;
  assert.deepEqual(studioResources(s, s.keeperId), { clues: [], npcs: [other, binding] });
});

test("linking and revisiting a character never replace a wounded NPC or revive a missing one", async () => {
  const { env, s, current, npcs } = fixture();
  const plan = await planNpc(env, { ...create(), description: "手填说明" });
  assert.ok(plan.kind === "npc" && plan.create);
  assert.equal(plan.create.description, "手填说明");
  const { binding } = plan;
  npcs.push(Object.freeze({ ...plan.create, hp: 1, version: 5 }));
  const link = { ...base(), ...binding, mode: "link" as const };
  const expected = { kind: "npc", binding };
  assert.deepEqual(await planNpc(env, link), expected);
  s._studioNpcs = [binding];
  current.chapterId = s._studio!.chapterId = randomUUID();
  assert.deepEqual(await planNpc(env, create()), expected);
  assert.deepEqual(await planNpc(env, link), expected);
  await assert.rejects(planNpc(env, { ...link, npcId: randomUUID() }), {
    status: 409,
    code: "COC_STUDIO_NPC_BOUND",
  });
  const missing = { status: 404, code: "COC_NPC" };
  s.keeperId = randomUUID();
  await assert.rejects(planNpc(env, link), missing);
  s.keeperId = plan.create.keeperId;
  s._id = randomUUID();
  await assert.rejects(planNpc(env, create()), missing);
  delete s._studioNpcs;
  await assert.rejects(planNpc(env, link), missing);
  const fresh = await planNpc(env, create());
  assert.ok(fresh.kind === "npc" && fresh.create && fresh.create._id !== binding.npcId);
});

test("only resources of the requested kind in the current chapter can be used", async () => {
  const { env, s } = fixture();
  const missing = { status: 404, code: "STUDIO_NOT_FOUND" };
  s._studioNpcs = [{ resourceId: "other-chapter", npcId: randomUUID() }];
  for (const resourceId of ["map", "other-chapter", source])
    await assert.rejects(planNpc(env, { ...create(), resourceId }), missing);
  for (const resourceId of ["map", "other-chapter", person])
    await assert.rejects(planClue(env, { ...handout(), resourceId }), missing);
});

test("a bad private recipient rejects the entire handout, even with a valid first seat", async () => {
  const { env, s, a } = fixture();
  const former = randomUUID();
  s.playedBy = [former];
  for (const id of [former, s.keeperId, randomUUID()]) {
    await assert.rejects(
      planClue(env, { ...handout(), audience: "private", recipientIds: [a.userId, id] }),
      {
        status: 400,
        code: "COC_STUDIO_RECIPIENTS",
      },
    );
  }
  assert.equal(s._studioClues, undefined);
});

test("handouts freeze content and exact seats across chapters; projections whitelist each role", async () => {
  const { env, s, a, b, current } = fixture();
  const input = handout();
  const one = await planClue(env, { ...input, audience: "private", recipientIds: [a.userId] });
  const both = await planClue(env, {
    ...handout(),
    audience: "private",
    recipientIds: [a.userId, b.userId],
  });
  const all = await planClue(env, handout());
  assert.ok(one.kind === "clue" && both.kind === "clue" && all.kind === "clue");
  assert.equal(
    new Set([one.clue.id, both.clue.id, all.clue.id, input.operationId, source]).size,
    5,
  );
  assert.equal(s._studioClues, undefined);
  s._studioClues = [one.clue, both.clue, all.clue];
  const seats = [a, b].map(({ userId, characterId }) => ({ userId, characterId }));
  assert.deepEqual(one.clue.recipients, [seats[0]]);
  assert.deepEqual(both.clue.recipients, seats);
  assert.deepEqual(all.clue.recipients, seats);
  current.resources[1].detail = "其他章节内容";
  current.resources[1].name = "不同名称";
  s._studio!.chapterId = randomUUID();
  const visible = s._studioClues.map(({ id, audience, createdAt }) => ({
    id,
    audience,
    createdAt: createdAt.toISOString(),
    name: "铜钥匙",
    detail: "刻着船锚",
  }));
  const kp = studioResources(s, s.keeperId);
  assert.deepEqual(kp, {
    clues: [
      { ...visible[0], resourceId: source, recipientIds: [a.userId] },
      { ...visible[1], resourceId: source, recipientIds: [a.userId, b.userId] },
      { ...visible[2], resourceId: source },
    ],
    npcs: [],
  });
  assert.deepEqual(studioResources(s, a.userId), { clues: visible });
  assert.deepEqual(studioResources(s, b.userId), { clues: visible.slice(1) });
  resources.parse({ data: kp });
  resources.parse({ data: studioResources(s, a.userId) });

  // A crossed pair matches a user and a card independently, but not the same recipient.
  [a.characterId, b.characterId] = [b.characterId, a.characterId];
  assert.deepEqual(studioResources(s, a.userId), { clues: [] });
  assert.deepEqual(studioResources(s, b.userId), { clues: [] });
  b.userId = randomUUID();
  assert.deepEqual(studioResources(s, b.userId), { clues: [] });
});

test("on transfer and completion only the current keeper sees recipients and source IDs", async () => {
  const { env, s, a, b } = fixture();
  const oldKeeper = s.keeperId;
  const plan = await planClue(env, { ...handout(), audience: "private", recipientIds: [a.userId] });
  assert.equal(plan.kind, "clue");
  s._studioClues = [plan.clue];
  const keeperView = studioResources(s, oldKeeper);
  const playerView = studioResources(s, a.userId);
  assert.equal(playerView.clues.length, 1);
  s.keeperId = randomUUID();
  s.status = "completed";
  s.startOperationId = randomUUID();
  assert.throws(() => studioResources(s, oldKeeper), { status: 403, code: "STUDIO_ACCESS" });
  assert.deepEqual(studioResources(s, s.keeperId), keeperView);
  assert.deepEqual(studioResources(s, a.userId), playerView);
  assert.deepEqual(studioResources(s, b.userId), { clues: [] });
});

test("observation, past enrollment and cancelled recruitment never grant access", () => {
  const { s, a } = fixture();
  const forbidden = { status: 403, code: "STUDIO_ACCESS" };
  assert.throws(() => studioResources(s, s.createdBy!), forbidden);
  s.status = "recruiting";
  assert.throws(() => studioResources(s, a.userId), forbidden);
  s.status = "completed";
  assert.throws(() => studioResources(s, a.userId), forbidden);
  s.startOperationId = randomUUID();
  assert.deepEqual(studioResources(s, a.userId), { clues: [] });
  s.playedBy = [a.userId];
  s.participants = [];
  assert.throws(() => studioResources(s, a.userId), forbidden);
  delete s.createdBy;
  assert.throws(() => studioResources(s, s.keeperId), { status: 404, code: "STUDIO_NOT_FOUND" });
});

test("narration publishes only the exact public text, never truncates or falls back to secrets", async () => {
  const { env, s, current } = fixture();
  for (const text of [current.text, " " + "字".repeat(5999)]) {
    current.text = text;
    const input = base();
    const plan = await planNarration(env, input);
    assert.equal(plan.kind, "narrate");
    assert.notEqual(plan.message._id, input.operationId);
    assert.ok(plan.message.createdAt instanceof Date);
    assert.deepEqual(plan.message, {
      _id: plan.message._id,
      scenarioId: s._id,
      userId: s.keeperId,
      author: "守密人",
      authorRole: "gm",
      kind: "text",
      presentation: "narration",
      visibility: "table",
      content: text,
      createdAt: plan.message.createdAt,
    });
  }
  for (const text of ["", "  \n\t　", "字".repeat(6000) + " "]) {
    current.text = text;
    await assert.rejects(planNarration(env, base()), { status: 409, code: "COC_STUDIO_NARRATION" });
  }
});
