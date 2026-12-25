import assert from "node:assert/strict";
import test from "node:test";
import type { ChaseOption } from "../src/coc7/chase";
import {
  adjustment,
  blankUnit,
  changeKind,
  prepareUnits,
  readRoute,
  reviewEffect,
} from "../src/coc7/chaseSetupModel";

const weapon = { slot: 0, name: "短枪", capacity: 6, rounds: 4, reserve: 12, jammed: false };
const driver: ChaseOption = { key: "investigator:d", name: "甲", version: 2, mov: 7, weapons: [] };
const gunner: ChaseOption = { key: "npc:g", name: "乙", version: 8, hp: 9, weapons: [weapon] };
const rival: ChaseOption = { key: "npc:r", name: "丙", version: 1, weapons: [] };
const people = [driver, gunner, rival];
const car = {
  ...changeKind(blankUnit("escape"), "vehicle"),
  label: " 轿车 ",
  driver: driver.key,
  passengers: [gunner.key],
  mov: "10",
  position: "2",
};

function form(values: Record<string, string | string[]>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) {
    for (const item of [value].flat()) data.append(key, item);
  }
  return data;
}

test("部署不默认公开角色，司机与乘客只计一个单元，不提交 HP 或弹药", () => {
  const draft = blankUnit("pursue");
  assert.equal(draft.driver, "");
  assert.throws(() => prepareUnits([draft], people, 10));
  const truck = { ...changeKind(draft, "vehicle"), driver: rival.key, mov: "11", actions: "0" };
  const [a, b] = prepareUnits([car, truck], people, 10);
  assert.deepEqual(a, {
    id: car.id,
    kind: "vehicle",
    side: "escape",
    label: "轿车",
    driver: driver.key,
    passengers: [gunner.key],
    mov: 10,
    dex: 50,
    skill: "drive",
    position: 2,
  });
  assert.equal(b.label, rival.name);
  assert.equal(b.actions, 0);
  assert.notEqual(a.id, b.id);
});

test("骑乘默认骑乘检定，改回徒步清除乘客并恢复司机 MOV", () => {
  const mount = changeKind(car, "mount");
  assert.equal(mount.skill, "ride");
  const foot = changeKind(mount, "foot", driver);
  assert.equal(foot.mov, "7");
  assert.equal(foot.skill, "con");
  assert.deepEqual(foot.passengers, []);
});

test("拒绝重复、离场或跨越终点的部署", () => {
  assert.throws(
    () => prepareUnits([car, { ...blankUnit("pursue"), driver: gunner.key }], people, 10),
    /重复/,
  );
  assert.throws(() => prepareUnits([car], [driver], 10), /离桌/);
  assert.throws(() => prepareUnits([car], people, 1));
  assert.throws(() => prepareUnits([{ ...car, speed: "1.5" }], people, 10));
});

test("进入第 4 格触发急弯，节点排序但不允许重复、空名或缩至在场单元之前", () => {
  const data = form({
    finish: "10",
    at: ["7", "4"],
    nodeKind: ["barrier", "hazard"],
    nodeLabel: ["围栏", " 湿滑急弯 "],
  });
  assert.deepEqual(readRoute(data), {
    finish: 10,
    nodes: [
      { at: 4, kind: "hazard", label: "湿滑急弯" },
      { at: 7, kind: "barrier", label: "围栏" },
    ],
  });
  assert.throws(() => readRoute(data, 11), /终点/);
  assert.throws(
    () => readRoute(form({ finish: "2", at: ["1", "1"], nodeLabel: ["甲", "乙"] })),
    /每格/,
  );
  assert.throws(() => readRoute(form({ finish: "2", at: "2", nodeLabel: " " })), /名称/);
});

test("手调保留显式零值，单调速度不覆盖联动点数", () => {
  const base = { action: "adjust", unitId: car.id };
  assert.deepEqual(adjustment(car.id, form({ position: "0", actions: "0", dex: "0" }), 5), {
    ...base,
    position: 0,
    actions: 0,
    dex: 0,
  });
  assert.deepEqual(adjustment(car.id, form({ speed: "10", actions: "" }), 5), {
    ...base,
    speed: 10,
  });
  assert.throws(() => adjustment(car.id, form({ speed: "" }), 5));
  assert.throws(() => adjustment(car.id, form({ position: "6" }), 5));
});

test("联合扣账预览绑定单一角色版本，支持槽 0，HP 最低显示 0，不改变资料", () => {
  const preview = reviewEffect(gunner, form({ damage: "15", slot: "0", shots: "3" }));
  assert.deepEqual(preview.body, {
    action: "effect",
    actor: gunner.key,
    actorVersion: 8,
    damage: 15,
    slot: 0,
    shots: 3,
  });
  assert.match(preview.summary, /乙 · HP 9 → 0 .*余弹 4 → 1/);
  assert.equal(gunner.hp, 9);
  assert.equal(gunner.weapons[0].rounds, 4);
});

test("可单独扣血或耗弹，缺 HP 只能耗弹", () => {
  assert.deepEqual(reviewEffect(gunner, form({ damage: "1", slot: "" })).body, {
    action: "effect",
    actor: gunner.key,
    actorVersion: 8,
    damage: 1,
  });
  const unknown = { ...gunner, hp: undefined };
  assert.equal(reviewEffect(unknown, form({ slot: "0", shots: "4" })).body.damage, 0);
  assert.throws(() => reviewEffect(unknown, form({ damage: "2" })), /HP/);
});

test("无后果、卡壳、余弹不足或武器不存在都不能确认", () => {
  assert.throws(() => reviewEffect(gunner, form({ damage: "0" })));
  assert.throws(() =>
    reviewEffect(
      { ...gunner, weapons: [{ ...weapon, jammed: true }] },
      form({ slot: "0", shots: "1" }),
    ),
  );
  assert.throws(() => reviewEffect(gunner, form({ slot: "0", shots: "5" })));
  assert.throws(() => reviewEffect(gunner, form({ slot: "1", shots: "1" })));
});
