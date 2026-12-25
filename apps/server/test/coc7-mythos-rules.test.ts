import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { Card, Scenario } from "../src/coc7/api.js";
import { cleanMythosEntry, mythosSheet, settleMythos } from "../src/coc7/mythos-rules.js";
import {
  mythosResponses,
  type CastCommand,
  type MythosEntry,
  type MythosProgress,
  type StudyCommand,
} from "../src/coc7/mythos-schema.js";
import { profileSchema } from "../src/coc7/rules.js";
import { newDay, type SanityState } from "../src/coc7/sanity-rules.js";
import { rollExpression, type DiceBatch, type DiceRollDoc } from "../src/platform/dice/index.js";

const tableId = randomUUID();
const keeper = randomUUID();
const scenario = { _id: tableId, keeperId: keeper, status: "active" } as Scenario;
const spell: MythosEntry = {
  id: randomUUID(),
  kind: "spell",
  name: "退散祝词",
  mpSpend: 6,
  sanCost: "1D6",
};
const tome: MythosEntry = {
  id: randomUUID(),
  kind: "tome",
  name: "研读笔记",
  cmiInitial: 5,
  mythosRating: 15,
};

function investigator(): Card {
  const mythos = [spell, tome];
  return {
    _id: randomUUID(),
    ownerId: randomUUID(),
    ownerName: "读者",
    version: 2,
    method: "random",
    provenance: "server_random",
    initialLuck: 50,
    profile: profileSchema.parse({ name: "调查员", age: 22, occupationId: "occ-2" }),
    stats: { STR: 50, DEX: 50, SIZ: 50, CON: 50, POW: 50, EDU: 50, INT: 50, APP: 50 },
    resources: { hp: 9, mp: 3, san: 62, luck: 50 },
    createdAt: new Date(),
    updatedAt: new Date(),
    mythos,
    _mythos: {
      [tableId]: mythos.map(({ id }) => ({
        entryId: id,
        verified: true,
        attempts: 0,
        mastered: false,
        initialReads: 0,
        fullStudies: 0,
      })),
    },
  };
}

function dice(...faces: number[]): DiceBatch {
  const drafts: DiceRollDoc[] = [];
  return {
    drafts,
    roll(request) {
      const outcome = rollExpression(request.expression, () => {
        const face = faces.shift();
        assert.ok(face, "不应再掷骰");
        return face;
      });
      const doc: DiceRollDoc = {
        ...outcome,
        ...request,
        purpose: request.purpose ?? "",
        _id: randomUUID(),
        kind: "roll",
        module: "coc7",
        createdAt: new Date(),
      };
      drafts.push(doc);
      return doc;
    },
  };
}

function cast(c: Card, options: Partial<CastCommand> = {}): CastCommand {
  return {
    characterId: c._id,
    version: c.version,
    entryId: spell.id,
    operationId: randomUUID(),
    hpCost: 0,
    mpSpend: 0,
    powCost: 0,
    sanCost: "0",
    ...options,
  };
}

function study(c: Card, options: Partial<StudyCommand> = {}): StudyCommand {
  return {
    characterId: c._id,
    version: c.version,
    entryId: tome.id,
    operationId: randomUUID(),
    stage: "initial_read",
    gain: 5,
    sanCost: "1D8",
    ...options,
  };
}

// Feed the next attempt the write set, not the returned sheet.
function commit(c: Card, { set, card }: ReturnType<typeof settleMythos>) {
  assert.equal(card.version, c.version + 1);
  for (const key of ["version", "_pendingMessages", "_pendingDice", "_mythosReceipts"])
    assert.equal(Object.hasOwn(set, key), false);
  c.version++;
  c._mythos![tableId] = set[`_mythos.${tableId}`] as MythosProgress[];
  c._sanity = { [tableId]: set[`_sanity.${tableId}`] as SanityState };
  for (const key of ["hp", "mp", "san"] as const) {
    const n = set[`resources.${key}`];
    if (typeof n === "number") c.resources[key] = n;
  }
  if (typeof set["stats.POW"] === "number") c.stats.POW = set["stats.POW"];
  if (typeof set._creationPow === "number") c._creationPow = set._creationPow;
  if (typeof set["growth.left-26"] === "number")
    c.growth = { ...c.growth, "left-26": set["growth.left-26"] };
  assert.deepEqual(mythosSheet(c, tableId), card);
}

test("S08：MP 透支、首次困难 POW、初读和当日日损只记入本桌，骰面私有", () => {
  const c = investigator();
  c._mythos![tableId][0].requested = "cast";
  const before = structuredClone(c);
  const batch = dice(5, 2, 4, 8);
  const paid = settleMythos(
    c,
    scenario,
    cast(c, { mpSpend: 6, sanCost: "1D6", confirmOverflow: true }),
    batch,
    keeper,
  );
  assert.deepEqual(c, before);
  assert.deepEqual(
    [paid.result.roll, paid.result.passed, paid.result.mpPaid, paid.result.hpPaid],
    [25, true, 3, 3],
  );
  assert.deepEqual([paid.card.mp, paid.card.hp, paid.card.san], [0, 6, 58]);
  assert.equal(paid.card.progress[0].requested, undefined);
  assert.equal(paid.card.progress[0].mastered, true);
  commit(c, paid);
  const read = settleMythos(c, scenario, study(c), batch, keeper);
  assert.deepEqual([read.card.san, read.card.mythos, read.card.sanMax], [50, 5, 94]);
  assert.deepEqual([read.result.dayLoss, read.result.threshold, read.result.capLoss], [12, 12, 0]);
  assert.equal(read.card.progress[1].initialReads, 1);
  commit(c, read);
  assert.equal(c._sanity![tableId].mode, "lucid");
  assert.deepEqual(
    batch.drafts.map((d) => d.expression),
    ["1d10+1d10", "1d6", "1d8"],
  );
  for (const d of batch.drafts) {
    assert.deepEqual([d.actorId, d.tableId, d.visibility], [keeper, tableId, "private"]);
    assert.ok(!d.purpose.includes(spell.name) && !d.purpose.includes(tome.name));
  }
});

test("透支、HP 归零、永久 POW 确认不可互代；费用须付足且 POW 至少保留 1", () => {
  const c = investigator();
  const all = {
    mpSpend: 9,
    hpCost: 3,
    powCost: 49,
    confirmOverflow: true,
    confirmZero: true,
    confirmPow: true,
  };
  for (const change of [
    { confirmOverflow: false },
    { confirmZero: false },
    { confirmPow: false },
    { hpCost: 4 },
    { powCost: 50 },
  ]) {
    assert.throws(() => settleMythos(c, scenario, cast(c, { ...all, ...change }), dice(), keeper), {
      status: 400,
      code: "COC_MYTHOS_INPUT",
    });
  }
  const outcome = settleMythos(c, scenario, cast(c, all), dice(5, 2), keeper);
  assert.deepEqual(
    [outcome.card.hp, outcome.card.pow, outcome.result.hpPaid, outcome.result.passed],
    [0, 1, 9, true],
  );
  commit(c, outcome);
});

test("献祭后按新 POW 钳制 MP；额外上限损失不冒充法术实际支付", () => {
  const c = investigator();
  c.resources.mp = 10;
  const outcome = settleMythos(
    c,
    scenario,
    cast(c, { mpSpend: 1, powCost: 11, confirmPow: true, decision: "success" }),
    dice(),
    keeper,
  );
  assert.deepEqual(
    [outcome.card.mp, outcome.card.pow, outcome.result.mpPaid, outcome.result.powPaid],
    [7, 39, 1, 11],
  );
  commit(c, outcome);
});

test("首次献祭保留建卡 POW，后续献祭不覆盖原值，非献祭不写该字段", () => {
  const c = investigator();
  const pay = (powCost: number) =>
    settleMythos(
      c,
      scenario,
      cast(c, { powCost, confirmPow: true, decision: "success" }),
      dice(),
      keeper,
    );
  assert.equal(Object.hasOwn(pay(0).set, "_creationPow"), false);
  for (const pow of [45, 40]) {
    const next = pay(5);
    assert.equal(next.set._creationPow, 50);
    assert.equal(Object.hasOwn(next.card, "_creationPow"), false);
    commit(c, next);
    assert.deepEqual([c._creationPow, c.stats.POW], [50, pow]);
  }
});

test("首次失败已付费，孤注按余额重做确认；失败仍生效且严重，不记掌握，不能连推", () => {
  const c = investigator();
  const fee = { mpSpend: 3, sanCost: "1" };
  const push = () => cast(c, { ...fee, push: true, confirmOverflow: true });
  assert.throws(() => settleMythos(c, scenario, push(), dice(), keeper), { status: 409 });
  const first = settleMythos(c, scenario, cast(c, fee), dice(6, 2), keeper);
  assert.deepEqual(
    [first.result.roll, first.result.passed, first.result.effective, first.card.mp, first.card.san],
    [26, false, false, 0, 61],
  );
  commit(c, first);
  assert.throws(() => settleMythos(c, scenario, cast(c, { ...fee, push: true }), dice(), keeper), {
    status: 400,
  });
  const second = settleMythos(c, scenario, push(), dice(10, 10), keeper);
  assert.deepEqual(
    [
      second.result.action,
      second.result.roll,
      second.result.passed,
      second.result.effective,
      second.result.severe,
    ],
    ["push", 100, false, true, true],
  );
  assert.deepEqual(
    [
      second.card.progress[0].attempts,
      second.card.progress[0].mastered,
      second.card.hp,
      second.card.san,
    ],
    [2, false, 6, 60],
  );
  commit(c, second);
  assert.throws(() => settleMythos(c, scenario, push(), dice(), keeper), { status: 409 });
  assert.equal(settleMythos(c, scenario, cast(c), dice(1, 1), keeper).result.roll, 11);
});

test("KP 手裁、孤注成功后掌握免重复检定；手裁失败不抹除掌握", () => {
  const c = investigator();
  commit(c, settleMythos(c, scenario, cast(c, { decision: "failure" }), dice(), keeper));
  const push = settleMythos(c, scenario, cast(c, { push: true }), dice(3, 1), keeper);
  assert.equal(push.card.progress[0].mastered, true);
  commit(c, push);
  const next = settleMythos(
    c,
    scenario,
    cast(c, { decision: "roll", sanCost: "2D6+1" }),
    dice(3, 4),
    keeper,
  );
  assert.deepEqual(
    [next.result.roll, next.result.effective, next.result.sanLoss],
    [undefined, true, 8],
  );
  commit(c, next);
  const manual = settleMythos(c, scenario, cast(c, { decision: "failure" }), dice(), keeper);
  assert.equal(manual.result.effective, false);
  assert.equal(manual.card.progress[0].mastered, true);
  commit(c, manual);
  assert.throws(() => settleMythos(c, scenario, cast(c, { push: true }), dice(), keeper), {
    status: 409,
  });
});

test("通读可重复；导入神话值和成长相加，SAN 费用与上限钳制分列，旧日损和状态保留", () => {
  const c = investigator();
  c.profile.skills.push({
    id: "left-26",
    base: 8,
    specialty: "",
    growth: 1,
    occupation: 0,
    personal: 0,
  });
  c.growth = { "left-26": 2 };
  c.resources.san = 88;
  c._sanity = {
    [tableId]: {
      ...newDay(undefined, 1, 90),
      dayLoss: 2,
      mode: "temporary_latent",
      sourceLosses: { prior: 2 },
    },
  };
  const read = settleMythos(
    c,
    scenario,
    study(c, { stage: "full_study", gain: 10, sanCost: "3" }),
    dice(),
    keeper,
  );
  assert.deepEqual(
    [
      read.card.san,
      read.card.sanMax,
      read.card.mythos,
      read.result.sanLoss,
      read.result.capLoss,
      read.result.dayLoss,
    ],
    [78, 78, 21, 3, 7, 5],
  );
  commit(c, read);
  assert.equal(c.growth["left-26"], 12);
  assert.equal(c._sanity[tableId].mode, "temporary_latent");
  assert.deepEqual(c._sanity[tableId].sourceLosses, { prior: 2 });
  assert.throws(() => settleMythos(c, scenario, study(c, { gain: 79 }), dice(), keeper), {
    status: 400,
  });
  const repeat = settleMythos(
    c,
    scenario,
    study(c, { stage: "full_study", gain: 78, sanCost: "999" }),
    dice(),
    keeper,
  );
  assert.deepEqual(
    [
      repeat.card.mythos,
      repeat.card.sanMax,
      repeat.result.sanLoss,
      repeat.result.capLoss,
      repeat.result.dayLoss,
    ],
    [99, 0, 78, 0, 83],
  );
  assert.deepEqual(
    [repeat.card.progress[1].fullStudies, repeat.card.progress[1].initialReads],
    [2, 0],
  );
  commit(c, repeat);
});

test("只投影本人已知字段、本桌进度和最近结果；旧卡及局外不带本桌核验状态", () => {
  const c = investigator();
  commit(c, settleMythos(c, scenario, cast(c, { decision: "failure" }), dice(), keeper));
  const expected = mythosSheet(c, tableId);
  const dirty = { ...spell, trueName: "密名", hiddenCost: "代价" };
  c.mythos![0] = dirty;
  const progress = c._mythos![tableId][0];
  Object.assign(progress, { notes: "暗注" });
  Object.assign(progress.last!, { backlash: "反噬" });
  const other = randomUUID();
  c._mythos![other] = [{ ...progress, attempts: 7 }];
  assert.deepEqual(cleanMythosEntry(dirty), spell);
  const view = mythosSheet(c, tableId);
  assert.deepEqual(view, expected);
  mythosResponses["GET /coc7/characters/{id}/mythos"].parse({ data: view });
  assert.deepEqual(mythosSheet(c).progress, []);
  assert.deepEqual(mythosSheet(c, randomUUID()).progress, []);
  assert.deepEqual(mythosSheet({ ...c, mythos: undefined, _mythos: undefined }).entries, []);
});

test("未核实、错误类型、过期版本、切日中和跨桌结算都在掷骰前拒绝", () => {
  const c = investigator();
  c._mythosVerified = [spell.id];
  const run = (s: Scenario, b: CastCommand | StudyCommand) => () =>
    settleMythos(c, s, b, dice(), keeper);
  assert.throws(run(scenario, cast(c, { entryId: randomUUID() })), { status: 404 });
  assert.throws(run(scenario, cast(c, { entryId: tome.id })), { status: 400 });
  assert.throws(run(scenario, study(c, { entryId: spell.id })), { status: 400 });
  assert.throws(run(scenario, cast(c, { version: 0 })), { status: 409 });
  assert.throws(run({ ...scenario, _id: randomUUID() }, cast(c)), { status: 409 });
  assert.throws(
    run({ ...scenario, _dayTransition: { operationId: randomUUID(), day: 2 } }, cast(c)),
    { status: 409 },
  );
  c._sanity = { [tableId]: newDay(undefined, 1, 62) };
  assert.throws(run({ ...scenario, _gameDay: 2 }, study(c)), { status: 409 });
  c._mythos![tableId][0].verified = false;
  assert.throws(run(scenario, cast(c)), { status: 409 });
});
