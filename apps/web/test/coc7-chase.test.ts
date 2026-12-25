import assert from "node:assert/strict";
import test from "node:test";
import type { ChaseAction, ChasePerson, ChaseUnit, ChaseView } from "../src/coc7/chase";
import { chaseControls, chaseRequest, stations } from "../src/coc7/chaseSession";

const base = "/coc7/scenarios/one/chase";
function person(name: string, mine = false): ChasePerson {
  return { name, mine, key: `investigator:${crypto.randomUUID()}`, used: false };
}

function pursuit() {
  const car: ChaseUnit = {
    id: crypto.randomUUID(),
    side: "escape",
    kind: "vehicle",
    label: "调查员轿车",
    driver: person("司机", true),
    passengers: [person("后座枪手")],
    mov: 9,
    speed: 10,
    position: 2,
    dex: 70,
    skill: "drive",
    actions: 1,
    max: 1,
  };
  const truck: ChaseUnit = {
    ...car,
    id: crypto.randomUUID(),
    side: "pursue",
    label: "黑帮卡车",
    driver: person("卡车司机"),
    passengers: [],
    speed: 11,
    dex: 60,
    position: 0,
    actions: 2,
    max: 2,
  };
  const chase: ChaseView = {
    id: crypto.randomUUID(),
    version: 0,
    status: "active",
    mode: "guided",
    finish: 12,
    nodes: [{ at: 4, kind: "hazard", label: "湿滑急弯" }],
    units: [car, truck],
    round: 1,
    order: [car.id, truck.id],
    current: car.id,
    log: [],
    pending: [],
  };
  return { chase, car, truck };
}

test("追逐：未轮到本人仍能做一次速度检定，不能移动、提议或跳过他人", () => {
  const { chase, car, truck } = pursuit();
  chase.current = truck.id;
  assert.deepEqual(chaseControls(chase, car, false), {
    speed: true,
    next: false,
    move: false,
    actors: [],
  });
  car.roll = 15;
  assert.equal(chaseControls(chase, car, false).speed, false);
  assert.deepEqual(chaseControls(chase, truck, false), {
    speed: false,
    next: false,
    move: false,
    actors: [],
  });
  assert.equal(chaseControls(chase, truck, true).next, true);
});

test("追逐：乘客用自己的动作领航或射击，不花司机点数也不代驾", () => {
  const { chase, car } = pursuit();
  const passenger = car.passengers[0];
  assert.deepEqual(chaseControls(chase, car, false).actors, [car.driver]);
  assert.equal(chaseControls(chase, car, false).move, true);
  car.actions = 0;
  assert.equal(chaseControls(chase, car, false).next, true);
  assert.deepEqual(chaseControls(chase, car, true).actors, [passenger]);
  car.driver.mine = false;
  passenger.mine = true;
  assert.deepEqual(chaseControls(chase, car, false), {
    speed: false,
    move: false,
    next: false,
    actors: [passenger],
  });
  passenger.used = true;
  assert.deepEqual(chaseControls(chase, car, false).actors, []);
});

test("追逐：口述放宽顺序、次数和行动点，不放宽角色和交棒权限", () => {
  const { chase, car, truck } = pursuit();
  chase.mode = "narrative";
  chase.current = truck.id;
  car.actions = 0;
  car.passengers[0].used = true;
  assert.deepEqual(chaseControls(chase, car, false), {
    speed: true,
    move: true,
    next: false,
    actors: [car.driver],
  });
  assert.deepEqual(chaseControls(chase, car, true).actors, [car.driver, ...car.passengers]);
  assert.deepEqual(chaseControls(chase, truck, false).actors, []);
  car.position = chase.finish;
  assert.equal(chaseControls(chase, car, false).move, false);
});

test("追逐：节点按数字排序，起终点和险情常驻，同格相遇只提示", () => {
  const { chase, car, truck } = pursuit();
  assert.deepEqual(
    stations(chase).map((item) => item.position),
    [0, 2, 4, 12],
  );
  car.position = truck.position = 4;
  const at = stations(chase)[1];
  assert.equal(at.node?.label, "湿滑急弯");
  assert.deepEqual(at.units, [car, truck]);
  assert.equal(at.contact, true);
  assert.equal(chase.status, "active");
  truck.side = "escape";
  assert.equal(stations(chase)[1].contact, false);
});

test("追逐：启动快照保留起始路线，命令绑定追逐号和版本零", () => {
  const { chase, car } = pursuit();
  const { id, side, label, kind, position, mov, dex, skill } = car;
  const start = chaseRequest(base, {
    mode: "guided",
    finish: 12,
    nodes: chase.nodes,
    units: [
      {
        id,
        side,
        label,
        kind,
        position,
        mov,
        dex,
        skill,
        driver: car.driver.key,
        passengers: car.passengers.map((p) => p.key),
      },
    ],
  });
  chase.nodes.length = 0;
  assert.equal(start.path, base + "/start");
  assert.equal(JSON.parse(start.body).nodes[0].label, "湿滑急弯");
  assert.equal("version" in JSON.parse(start.body), false);
  const move = chaseRequest(
    base,
    { action: "move", unitId: car.id, steps: 1, bypass: true },
    chase,
  );
  assert.equal(move.path, base + "/commands");
  const { operationId, ...command } = JSON.parse(move.body);
  assert.match(operationId, /^[a-f\d-]{36}$/);
  assert.deepEqual(command, {
    action: "move",
    unitId: car.id,
    steps: 1,
    bypass: true,
    chaseId: chase.id,
    version: 0,
  });
});

test("追逐：建议裁定不夹带扣账；后果重试冻结原操作号、角色与追逐两份版本", () => {
  const { chase, car } = pursuit();
  const decision = chaseRequest(
    base,
    { action: "resolve", pendingId: crypto.randomUUID(), accept: true },
    chase,
  );
  assert.equal("damage" in JSON.parse(decision.body), false);
  const effect: ChaseAction = {
    action: "effect",
    actor: car.passengers[0].key,
    actorVersion: 5,
    damage: 1,
    slot: 0,
    shots: 2,
  };
  const retry = chaseRequest(base, effect, chase);
  const original = JSON.parse(retry.body);
  chase.version++;
  effect.actorVersion++;
  effect.shots = 3;
  assert.deepEqual(JSON.parse(retry.body), original);
  assert.equal(original.version, 0);
  assert.equal(original.actorVersion, 5);
  assert.equal(original.shots, 2);
  assert.notEqual(
    original.operationId,
    JSON.parse(chaseRequest(base, effect, chase).body).operationId,
  );
});

test("追逐：结束或转战后取消操作入口，不组装迟到命令", () => {
  const { chase, car } = pursuit();
  for (const state of ["combat", "ended"] as const) {
    chase.status = state;
    assert.deepEqual(chaseControls(chase, car, true), {
      speed: false,
      next: false,
      move: false,
      actors: [],
    });
    assert.throws(() => chaseRequest(base, { action: "round" }, chase), /已结束/);
  }
});
