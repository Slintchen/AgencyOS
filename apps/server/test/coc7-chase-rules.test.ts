import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { startChase, stepChase } from "../src/coc7/chase-rules.js";
import {
  chaseRequests,
  chaseResponses,
  type ChaseCommand,
  type ChaseInput,
  type ChaseOption,
  type ChaseStart,
  type ChaseView,
} from "../src/coc7/chase-schema.js";

const roster: ChaseOption[] = ["司机", "后座枪手", "卡车司机", "领航员", "未公开的证人"].map(
  (name, i) => ({
    key: `${i >= 2 ? "npc" : "investigator"}:${randomUUID()}`,
    name,
    version: 20,
    hp: 13,
    con: 55,
    drive: 63,
    ride: 34,
    pilot: 0,
    weapons: [
      { slot: 1, name: "未公开的武器", capacity: 9, rounds: 8, reserve: 17, jammed: false },
    ],
  }),
);
const [driver, gunner, enemy, navigator, witness] = roster.map((p) => p.key);
const car: ChaseInput = {
  id: randomUUID(),
  side: "escape",
  label: "轿车",
  kind: "vehicle",
  driver,
  passengers: [gunner, navigator],
  position: 2,
  mov: 10,
  dex: 65,
  skill: "drive",
};
const truck: ChaseInput = {
  ...car,
  id: randomUUID(),
  side: "pursue",
  label: "卡车",
  driver: enemy,
  passengers: [],
  position: 0,
  mov: 11,
  dex: 60,
};
const proposal = {
  action: "propose",
  unitId: car.id,
  actor: gunner,
  kind: "shoot",
  target: truck.id,
} as const;
const move = { action: "move", unitId: car.id, steps: 50 } as const;
const effect = {
  action: "effect",
  actor: gunner,
  actorVersion: 20,
  damage: 8,
  shots: 3,
  slot: 1,
} as const;
const invalid = { status: 400, code: "COC_CHASE_INPUT" };
const forbidden = { status: 403, code: "COC_CHASE_FORBIDDEN" };
const missing = { status: 404, code: "COC_CHASE_NOT_FOUND" };
const conflict = { status: 409, code: "COC_CHASE_CONFLICT" };

function check(c: ChaseView) {
  chaseResponses["GET /coc7/scenarios/{id}/chase"].parse({ data: { chase: c } });
  return c;
}
function start(overrides: Partial<ChaseStart> = {}) {
  const input = chaseRequests["POST /coc7/scenarios/{id}/chase/start"].parse({
    operationId: randomUUID(),
    mode: "guided",
    finish: 10,
    units: [car, truck],
    nodes: [{ at: 4, kind: "hazard", label: "湿滑急弯" }],
    ...overrides,
  });
  return check(startChase(input, roster));
}
type Action<T = ChaseCommand> = T extends ChaseCommand
  ? Omit<T, "operationId" | "version" | "chaseId">
  : never;
function step(
  c: ChaseView,
  action: Action,
  allowed: string[] | null = null,
  roll: Parameters<typeof stepChase>[4] = () => assert.fail("不应掷骰"),
) {
  const b = chaseRequests["POST /coc7/scenarios/{id}/chase/commands"].parse({
    ...action,
    operationId: randomUUID(),
    version: c.version,
    chaseId: c.id,
  });
  const old = structuredClone(c);
  const result = stepChase(
    c,
    b,
    b.action === "add" || b.action === "speed" ? roster : [],
    allowed,
    roll,
  );
  assert.deepEqual(c, old);
  assert.equal(result.version, old.version + 1);
  return check(result);
}

test("S07：10/11 速对应 1/2 点，乘客各行动一次，建议与实际扣款分开", () => {
  const c = start();
  assert.deepEqual([c.version, c.round, c.current], [0, 1, car.id]);
  assert.deepEqual(
    c.units.map((u) => u.actions),
    [1, 2],
  );
  assert.deepEqual(c.units[0].driver, { key: driver, name: "司机", mine: false, used: false });
  assert.doesNotMatch(JSON.stringify(c), /未公开|weapons|hp|reserve|drive":63/);
  const moved = step(c, move, [driver]);
  assert.deepEqual([moved.units[0].position, moved.units[0].actions], [3, 0]);
  assert.throws(() => step(moved, move, [driver]), conflict);
  assert.throws(() => step(moved, { ...proposal, actor: driver }), conflict);
  const shot = step(moved, proposal, [gunner]);
  assert.throws(() => step(shot, proposal), conflict);
  const nav = step(shot, { ...proposal, actor: navigator, kind: "navigate", target: car.id }, [
    navigator,
  ]);
  assert.equal(nav.pending.length, 2);
  assert.match(nav.log.at(-1)!, /奖励骰/);
  const accepted = step(nav, {
    action: "resolve",
    pendingId: nav.pending[0].id,
    accept: true,
    note: "待核对",
  });
  assert.match(accepted.log.at(-1)!, /确认.*待核对/);
  assert.deepEqual(accepted.units, nav.units);
  const rejected = step(accepted, {
    action: "resolve",
    pendingId: nav.pending[1].id,
    accept: false,
  });
  assert.equal(rejected.pending.length, 0);
  const confirmed = step(rejected, effect);
  assert.doesNotMatch(confirmed.log.at(-1)!, /\d|HP|弹药/);
  assert.throws(() => step(rejected, { ...effect, actor: witness }), missing);
  assert.throws(
    () => step(rejected, { action: "resolve", pendingId: nav.pending[0].id, accept: false }),
    missing,
  );
});

test("节点按进入位置拦截；跨越只放行首个，停下不白扣，终点与追上都不自动转战", () => {
  const c = start({
    units: [
      { ...car, actions: 10 },
      { ...truck, position: 10 },
    ],
    nodes: [
      { at: 5, kind: "barrier", label: "围栏" },
      { at: 4, kind: "hazard", label: "急弯" },
    ],
  });
  const before = step(c, move);
  assert.match(before.log.at(-1)!, /急弯/);
  const blocked = step(before, move);
  assert.deepEqual([blocked.units[0].position, blocked.units[0].actions], [3, 9]);
  const across = step(blocked, { ...move, bypass: true });
  assert.match(across.log.at(-1)!, /围栏/);
  assert.deepEqual([across.units[0].position, across.units[0].actions], [4, 8]);
  const final = step(across, { ...move, bypass: true });
  assert.deepEqual(
    [final.units[0].position, final.units[0].actions, final.status],
    [10, 2, "active"],
  );
  assert.match(final.log.at(-1)!, /终点.*同格/);
});

test("速度按司机部署技能只掷一次，六档基于原 MOV 修正且保底 1，不返还已花行动", () => {
  for (const [level, expected] of Object.entries({
    critical: 11,
    extreme: 11,
    hard: 10,
    regular: 10,
    failure: 9,
    fumble: 9,
  })) {
    const c = start({ units: [{ ...car, speed: 7 }, truck] });
    const b = { action: "speed", unitId: car.id } as const;
    const next = step(c, b, [driver], (target) => {
      assert.equal(target, 63);
      return { value: 12, level };
    });
    assert.equal(next.units[0].speed, expected);
    assert.throws(() => step(next, b), conflict);
  }
  const slow = start({ units: [{ ...car, mov: 1, skill: "pilot" }, truck] });
  const min = step(slow, { action: "speed", unitId: car.id }, null, (target) => {
    assert.equal(target, 0);
    return { value: 100, level: "fumble" };
  });
  assert.equal(min.units[0].speed, 1);
  const spent = step(start(), move);
  const faster = step(spent, { action: "speed", unitId: truck.id }, [enemy], () => ({
    value: 1,
    level: "critical",
  }));
  assert.deepEqual(
    faster.units.map((u) => u.actions),
    [0, 3],
  );
  const adjusted = step(faster, {
    action: "adjust",
    unitId: car.id,
    speed: 15,
    actions: 0,
    dex: 0,
    position: 0,
  });
  assert.deepEqual(
    adjusted.units.map((u) => [u.actions, u.max]),
    [
      [0, 4],
      [1, 1],
    ],
  );
  assert.deepEqual(adjusted.order, [truck.id, car.id]);
});

test("同敏按部署顺序轮转，末位换轮刷新司机与乘客，未决动作不阻塞", () => {
  const foot: ChaseInput = {
    ...truck,
    id: randomUUID(),
    kind: "foot",
    driver: witness,
    skill: "con",
  };
  const c = start({ units: [truck, car, foot] });
  assert.deepEqual(c.order, [car.id, truck.id, foot.id]);
  assert.throws(() => step(c, { ...move, unitId: truck.id }, [enemy]), conflict);
  const shot = step(c, proposal);
  const ram = step(shot, { ...proposal, actor: driver, kind: "ram" }, [driver]);
  assert.equal(ram.units[1].actions, 0);
  const second = step(ram, { action: "next" }, [driver]);
  assert.equal(second.current, truck.id);
  assert.throws(() => step(second, proposal, [gunner]), conflict);
  const third = step(second, { action: "next" });
  assert.equal(third.current, foot.id);
  const next = step(third, { action: "next" }, [witness]);
  assert.deepEqual([next.round, next.current, next.pending.length], [2, car.id, 2]);
  assert.equal(next.units[1].passengers[0].used, false);
  assert.equal(next.units[1].actions, 1);
  assert.equal(step(next, { action: "round" }).round, 3);
});

test("口述跳过行动点、节点和顺序，不跳过角色权限或守密人权限", () => {
  const c = step(start({ units: [{ ...car, actions: 0 }, truck] }), {
    action: "mode",
    mode: "narrative",
  });
  const other = step(c, { action: "next" });
  const free = step(other, move, [driver]);
  assert.deepEqual([free.units[0].position, free.units[0].actions], [10, 0]);
  const shot = step(step(free, proposal, [gunner]), proposal, [gunner]);
  assert.equal(shot.pending.length, 2);
  assert.throws(() => step(shot, proposal, [driver]), forbidden);
  assert.throws(() => step(shot, move, [gunner]), forbidden);
  assert.throws(() => step(shot, { action: "speed", unitId: car.id }, [gunner]), forbidden);
  assert.throws(() => step(shot, { action: "next" }, [driver]), forbidden);
  const keeperOnly: Action[] = [
    effect,
    { action: "mode", mode: "guided" },
    { action: "end" },
    { action: "round" },
    { action: "route", finish: 12, nodes: [] },
    { action: "adjust", unitId: car.id, actions: 99 },
    { action: "add", unit: car },
    { action: "remove", unitId: car.id },
    { action: "resolve", pendingId: shot.pending[0].id, accept: true },
  ];
  for (const b of keeperOnly) assert.throws(() => step(shot, b, [gunner, driver]), forbidden);
});

test("部署与重绘校验角色、位置和节点，较慢单元后加入不覆盖初始手填值", () => {
  const c = start({ units: [{ ...truck, actions: 0 }, car] });
  assert.equal(c.units[0].actions, 0);
  assert.throws(() => start({ units: [car, { ...truck, driver: gunner }] }), invalid);
  assert.throws(() => start({ units: [{ ...car, kind: "foot" }] }), invalid);
  assert.throws(() => start({ units: [{ ...car, passengers: [driver] }] }), invalid);
  assert.throws(() => start({ units: [car, { ...truck, id: car.id }] }), invalid);
  assert.throws(() => start({ units: [{ ...car, position: 11 }] }), invalid);
  assert.throws(() => start({ units: [{ ...car, driver: `npc:${randomUUID()}` }] }), missing);
  assert.throws(() => step(c, { action: "add", unit: { ...truck, id: randomUUID() } }), invalid);
  assert.throws(() => step(c, { action: "adjust", unitId: car.id, position: 11 }), invalid);
  assert.throws(() => step(c, { action: "route", finish: 1, nodes: [] }), invalid);
  assert.throws(() => step(c, { action: "route", finish: 3, nodes: c.nodes }), invalid);
  assert.throws(
    () => step(c, { action: "route", finish: 6, nodes: [...c.nodes, ...c.nodes] }),
    invalid,
  );
  assert.throws(() => step(c, { ...proposal, target: randomUUID() }), missing);
  assert.throws(() => step(c, { ...proposal, actor: enemy }), missing);
  assert.equal(step(c, { action: "route", finish: 3, nodes: [] }).finish, 3);
});

test("移除来源或目标清理建议，当前退出交给下一位或换轮，空场可再部署", () => {
  const c = step(start(), proposal);
  const removedTarget = step(c, { action: "remove", unitId: truck.id });
  assert.equal(removedTarget.pending.length, 0);
  const removedSource = step(c, { action: "remove", unitId: car.id });
  assert.deepEqual([removedSource.pending.length, removedSource.current], [0, truck.id]);
  const last = step(step(c, { action: "next" }), { action: "remove", unitId: truck.id });
  assert.deepEqual([last.round, last.current], [2, car.id]);
  const empty = step(last, { action: "remove", unitId: car.id });
  assert.deepEqual([empty.current, empty.order], [undefined, []]);
  assert.throws(() => step(empty, { action: "round" }), conflict);
  const back = step(empty, { action: "add", unit: car });
  assert.deepEqual([back.current, back.units[0].actions], [car.id, 1]);
});

test("100 条建议只拦新提议，仍可裁定或无条件结束，日志保留最近 40 条", () => {
  let c = start({ mode: "narrative" });
  for (let i = 0; i < 100; i++) c = step(c, proposal);
  assert.equal(c.log.length, 40);
  assert.throws(() => step(c, proposal), conflict);
  const reopened = step(c, { action: "resolve", pendingId: c.pending[0].id, accept: false });
  assert.equal(step(reopened, proposal).pending.length, 100);
  const end = step(c, { action: "end" });
  assert.deepEqual([end.status, end.current, end.pending], ["ended", undefined, []]);
});
