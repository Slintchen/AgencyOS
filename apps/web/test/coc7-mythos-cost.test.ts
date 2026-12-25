import assert from "node:assert/strict";
import test from "node:test";
import {
  mythosRequest,
  retryMythos,
  type MythosProgress,
  type MythosResult,
} from "../src/coc7/mythos";
import {
  canPush,
  castPreview,
  confirmed,
  knownCosts,
  resultSummary,
  sanPreview,
  studyPreview,
} from "../src/coc7/mythosCost";

const sheet = { hp: 9, mp: 3, pow: 50, san: 62, mythos: 0 };
const spell = knownCosts({ id: "a", name: "祝词", kind: "spell", mpSpend: 6, sanCost: "1D6" });
const failure: MythosResult = {
  operationId: "op",
  entryId: "a",
  action: "cast",
  roll: 86,
  passed: false,
  effective: false,
  mpPaid: 3,
  hpPaid: 3,
  powPaid: 0,
  sanLoss: 2,
  capLoss: 0,
  gain: 0,
};
const progress: MythosProgress = {
  entryId: "a",
  verified: true,
  attempts: 1,
  mastered: false,
  initialReads: 0,
  fullStudies: 0,
  last: failure,
};

test("S08: overflow consumes only the MP shortfall; SAN preview never rolls", () => {
  const quote = castPreview(sheet, spell);
  assert.ok(quote);
  assert.equal(quote.mp, 0);
  assert.equal(quote.overflow, 3);
  assert.equal(quote.hp, 6);
  assert.equal(quote.san, "SAN 62 → 56–61（代价 1D6）");
  assert.equal(confirmed(quote, {}), false);
  assert.equal(confirmed(quote, { confirmOverflow: true }), true);
});

test("overflow, reaching zero and permanent POW require independent approvals", () => {
  const quote = castPreview(sheet, { ...spell, hpCost: 6, powCost: 5 });
  const all = { confirmOverflow: true, confirmZero: true, confirmPow: true };
  assert.ok(confirmed(quote, all));
  for (const key of Object.keys(all)) assert.ok(!confirmed(quote, { ...all, [key]: false }));
  assert.ok(!confirmed(castPreview(sheet, { ...spell, hpCost: 7 }), all));
  assert.ok(!confirmed(castPreview(sheet, { ...spell, powCost: 50 }), all));
  assert.equal(castPreview({ ...sheet, mp: 10 }, { ...knownCosts(), powCost: 6 })?.mp, 8);
});

test("NPC needs no POW and no zero confirmation for an unchanged zero balance", () => {
  const npc = { mp: 0, hp: 0, san: 20 };
  assert.ok(confirmed(castPreview(npc, knownCosts()), {}));
  assert.ok(!confirmed(castPreview(npc, spell), { confirmZero: true, confirmOverflow: true }));
});

test("a failed push takes another full payment, remains effective and cannot be pushed twice", () => {
  const push = {
    ...failure,
    action: "push" as const,
    effective: true,
    severe: true,
    mpPaid: 0,
    hpPaid: 6,
  };
  assert.ok(canPush(progress));
  assert.ok(!canPush({ ...progress, mastered: true }));
  assert.ok(!canPush({ ...progress, last: push }));
  assert.match(resultSummary(failure), /失败，法术未生效/);
  assert.match(resultSummary(push), /骰面 86 失败，法术生效。严重后果待 KP 裁定。已付 MP 0、HP 6/);
  const quote = castPreview({ ...sheet, hp: 6, mp: 0 }, spell);
  assert.ok(!confirmed(quote, { confirmOverflow: true }));
  assert.ok(confirmed(quote, { confirmOverflow: true, confirmZero: true }));
});

test("reading distinguishes actual loss from clamping at the new SAN cap", () => {
  assert.deepEqual(studyPreview(sheet, 5, "1D8"), {
    mythos: 5,
    sanMax: 94,
    san: "SAN 62 → 54–61（代价 1D8）",
  });
  assert.equal(studyPreview({ ...sheet, san: 99 }, 5, "1D8")?.san, "SAN 99 → 91–94（代价 1D8）");
  assert.equal(studyPreview({ ...sheet, mythos: 95 }, 5, "1D8"), undefined);
  assert.equal(studyPreview(sheet, 99, "0")?.sanMax, 0);
  assert.match(
    resultSummary({ ...failure, action: "full_study", gain: 5, capLoss: 3 }),
    /通读：神话 \+5，SAN 实损 2，上限调整另减 3/,
  );
});

test("invalid and blank costs cannot turn into free casts", () => {
  for (const n of [-1, 0.5, NaN, 1000])
    assert.equal(castPreview(sheet, { ...spell, mpSpend: n }), undefined);
  for (const bad of ["", "   ", "1D1", "11d6", "1D101", "1D6+100", "-1", "0d6"])
    assert.equal(sanPreview(62, bad), undefined);
  assert.equal(sanPreview(5, " 2d10+1 "), "SAN 5 → 0–2（代价 2d10+1）");
});

test("NPC retry preserves the serialized operation, cost, version and target", () => {
  const fields = {
    npcId: "one",
    version: 7,
    mpSpend: 4,
    hpCost: 0,
    sanCost: "1D8",
    confirmOverflow: true,
  };
  const first = mythosRequest("/npc-cast", fields);
  fields.npcId = "two";
  fields.version++;
  fields.mpSpend = 2;
  const retry = JSON.parse(first.body);
  assert.equal(retry.npcId, "one");
  assert.equal(retry.version, 7);
  assert.equal(retry.mpSpend, 4);
  assert.notEqual(
    retry.operationId,
    JSON.parse(mythosRequest(first.path, fields).body).operationId,
  );
  for (const status of [0, 408, 429, 503]) assert.ok(retryMythos(status));
  for (const status of [400, 403, 409]) assert.ok(!retryMythos(status));
});
