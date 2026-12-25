import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { intermissionRequests } from "../src/coc7/intermission-schema.js";

test("CoC7 幕间：不可上传新日基线、来源或在续办时换技能，只有成长允许跳过冲突卡", () => {
  const growth = intermissionRequests["POST /coc7/scenarios/{id}/intermission/growth"],
    day = intermissionRequests["POST /coc7/scenarios/{id}/sanity/new-day"],
    operationId = randomUUID(),
    card = { characterId: randomUUID(), version: 0 },
    skill = { ...card, skillIds: ["left-1"] },
    resume = { operationId, resumeOf: randomUUID() };
  assert.ok(day.safeParse({ operationId, gameDay: 1, cards: [card] }).success);
  assert.ok(
    !day.safeParse({ operationId, gameDay: 1, cards: [{ ...card, dayStartSan: 90 }] }).success,
  );
  assert.ok(growth.safeParse({ operationId, cards: [skill] }).success);
  assert.ok(!growth.safeParse({ operationId, cards: [{ ...skill, sourceIds: [] }] }).success);
  assert.ok(!growth.safeParse({ ...resume, cards: [skill] }).success);
  const skip = { ...resume, cards: [{ ...card, skip: true }] };
  assert.ok(growth.safeParse(skip).success);
  assert.ok(!day.safeParse(skip).success);
  assert.ok(day.safeParse({ ...resume, cards: [] }).success);
});
