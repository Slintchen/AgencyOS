import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Actor, Combat, Weapon } from "../src/coc7/CombatPanel";
import { CounterManeuver, FirearmActions, Maneuver } from "../src/coc7/CombatAdvancedActions";
import { AmmoFields } from "../src/coc7/CombatAdvancedSetup";
import { CombatIntent, VolleyRuling } from "../src/coc7/CombatAdvancedVolley";
import {
  buildAdvice,
  deploymentAmmo,
  groupPlan,
  initialAmmo,
  rangeSegment,
  suggestedGroup,
  validVolley,
} from "../src/coc7/combatAdvanced";

const gun: Weapon = {
  slot: 1,
  name: "汤普森",
  skill: 55,
  damage: "1D10+2",
  firearm: true,
  capacities: [20, 30, 50],
  capacity: 50,
  rounds: 17,
  reserve: 12,
  malfunction: 96,
};
const actor: Actor = {
  key: "a",
  id: "one",
  kind: "investigator",
  ownerId: "player",
  name: "甲",
  side: "A",
  dex: 70,
  initiative: 120,
  hp: 11,
  hpMax: 11,
  build: 0,
  armor: 0,
  attacks: 1,
  condition: "normal",
  major: false,
  weapons: [gun],
  weapon: 1,
  skipAttack: false,
};
const target: Actor = { ...actor, key: "b", side: "B", build: 1, armor: 2, weapons: undefined };
const controls = { busy: false, command: async () => {} };
const pending: NonNullable<Combat["pending"]> = {
  phase: "luck",
  confirmed: [],
  attacker: "a",
  target: "b",
  weapon: 1,
  fireMode: "full_auto",
  shots: 12,
  groupSize: 5,
  groupIndex: 2,
  fired: 10,
  progressive: true,
  attackRoll: { value: 98, target: 55, level: "failure", malfunction: true },
};

test("多规格弹匣不推测规格、不补满，只有同规格历史才预填；旧端不发 capacity", () => {
  const blank = initialAmmo({ ...gun, capacity: 0, rounds: 0 }, true);
  assert.deepEqual(blank, { slot: 1, rounds: "", reserve: 12 });
  assert.deepEqual(initialAmmo(gun, true), { slot: 1, capacity: 50, rounds: 17, reserve: 12 });
  assert.deepEqual(initialAmmo(gun, false), { slot: 1, rounds: 17, reserve: 12 });
  const field = (advanced: boolean) =>
    renderToStaticMarkup(
      createElement(AmmoFields, {
        weapon: gun,
        ammo: blank,
        advanced,
        initial: true,
        update: () => {},
      }),
    );
  assert.match(field(true), /弹匣规格<select required/);
  assert.match(field(true), /当前弹数<input[^>]*disabled/);
  assert.doesNotMatch(field(false), /弹匣规格/);
});

test("备用多弹匣可跳过且不提交该槽；切为初始须明确规格和余弹，零发仍提交", () => {
  const blank = initialAmmo({ ...gun, capacity: 0, rounds: 0 }, true);
  const render = (initial: boolean) =>
    renderToStaticMarkup(
      createElement(AmmoFields, {
        weapon: gun,
        ammo: blank,
        advanced: true,
        initial,
        update: () => {},
      }),
    );
  assert.match(render(false), /本场不启用 · 交 KP 手裁/);
  assert.doesNotMatch(render(false), /<select required/);
  assert.match(render(true), /<select required/);
  assert.doesNotMatch(render(true), /本场不启用/);
  const active = { ...blank, slot: 0, capacity: 30, rounds: 0 };
  assert.deepEqual(deploymentAmmo([active, blank], true), [active]);
  assert.deepEqual(deploymentAmmo([active], false), [{ slot: 0, reserve: 12, rounds: 0 }]);
});

test("分段霰弹按射程选择原式，缺段不回落到近程", () => {
  const segments = ["4D6", "2D6", "1D6"];
  assert.deepEqual(
    ["base", "point_blank", "long", "extreme"].map((r) => rangeSegment(r, segments)),
    [0, 0, 1, 2],
  );
  assert.equal(rangeSegment("extreme", segments.slice(0, 2)), undefined);
  assert.equal(rangeSegment("long"), undefined);
  const html = renderToStaticMarkup(
    createElement(FirearmActions, {
      ...controls,
      actor,
      target,
      weapon: { ...gun, segments },
      bonus: 0,
      range: "long",
    }),
  );
  assert.match(html, /第 2 段 · 2D6/);
  assert.match(html, /单发射击/);
  assert.doesNotMatch(html, /checked=""/);
});

test("仅连射槽不显示单发，模式和战术建议保留，累进惩罚须主动勾选", () => {
  const html = renderToStaticMarkup(
    createElement(FirearmActions, {
      ...controls,
      actor,
      target,
      weapon: { ...gun, volleyOnly: true },
      bonus: 0,
      range: "base",
    }),
  );
  assert.doesNotMatch(html, /单发射击|checked=""/);
  for (const text of [
    "发起连射",
    "快速连射",
    "短点射",
    "全自动",
    "射入混战",
    "急装",
    "瞄准并结束行动",
    "累进惩罚",
  ])
    assert.ok(html.includes(text));
});

test("全自动 55% 计划 12 发拆为 5/5/2，限制余弹、100 发、20 组和整数输入", () => {
  assert.deepEqual(groupPlan(12, suggestedGroup("full_auto", 55), gun.rounds), [5, 5, 2]);
  assert.equal(suggestedGroup("full_auto", 10), 3);
  assert.equal(suggestedGroup("burst", 70), 3);
  assert.equal(suggestedGroup("rapid", 70), 1);
  assert.equal(groupPlan(100, 5, 100).length, 20);
  for (const [shots, size, rounds] of [
    [12, 5, 11],
    [21, 1, 30],
    [101, 10, 200],
    [1, 101, 5],
    [0, 1, 5],
    [2, 0, 5],
    [2.5, 1, 5],
    [2, 1.5, 5],
  ]) {
    assert.deepEqual(groupPlan(shots, size, rounds), []);
  }
});

test("逐组登记允许零发停火与部分命中，不接受穿刺超过命中或超发", () => {
  assert.ok(validVolley(5, 0, 0, 0));
  assert.ok(validVolley(5, 3, 2, 1));
  for (const [fired, hits, impales] of [
    [6, 0, 0],
    [2, 3, 1],
    [2, 1, 2],
    [1, 0, -1],
    [2.1, 1, 1],
  ]) {
    assert.equal(validVolley(5, fired, hits, impales), false);
  }
});

test("尾组限余下两发，故障强制停火，只有 KP 可以登记确认", () => {
  const render = (keeper: boolean) =>
    renderToStaticMarkup(
      createElement(VolleyRuling, {
        ...controls,
        pending,
        keeper,
        attacker: actor,
        defender: target,
      }),
    );
  assert.match(render(true), /第 3 组 · 本组计划 2 发/);
  assert.match(render(true), /护甲 2/);
  assert.match(render(true), /type="checkbox" disabled="" checked=""/);
  assert.match(render(true), /确认本组/);
  assert.doesNotMatch(render(false), /<form|<button|<input|确认本组/);
  assert.match(render(false), /已射 10 \/ 12 发/);
});

test("体格不可见不按零推算，体格差一二自动惩罚，差三或未知保留手裁", () => {
  assert.equal(buildAdvice(0, undefined).eligible, undefined);
  assert.match(buildAdvice(1, 0).text, /无体格惩罚/);
  for (const delta of [1, 2]) assert.ok(buildAdvice(0, delta).text.includes(`自动加 ${delta} 枚`));
  for (const build of [3, undefined]) {
    const html = renderToStaticMarkup(
      createElement(Maneuver, {
        ...controls,
        keeper: true,
        actor,
        target: { ...target, build },
        weapon: gun,
        bonus: 0,
      }),
    );
    assert.match(html, /<button disabled="">发起战技/);
    assert.match(html, /<button>记录战技 · 交 KP 手裁/);
  }
});

test("反制的体格差按防守者为发起者重算；战技摘要不把用户说明当作 HTML", () => {
  const html = renderToStaticMarkup(
    createElement(CounterManeuver, {
      ...controls,
      keeper: true,
      actor: target,
      target: actor,
      weapon: gun,
    }),
  );
  assert.match(html, /无体格惩罚/);
  assert.match(html, /<button>战技反制/);
  const note = renderToStaticMarkup(
    createElement(CombatIntent, {
      pending: {
        ...pending,
        fireMode: undefined,
        intent: "disarm",
        reason: "<手杖>",
        defense: "maneuver",
      },
    }),
  );
  assert.match(note, /缴械：&lt;手杖&gt;/);
  assert.match(note, /防守方选择战技反制/);
});
