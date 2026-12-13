import assert from "node:assert/strict";
import test from "node:test";
import { decideCocTurn, endReason, enemyOf } from "../src/coc7/auto-combat.js";
import type { CombatActor, CombatState } from "../src/coc7/combat-rules.js";

function actor(key: string, side: string, kind: "investigator" | "npc" = "npc"): CombatActor {
  return {
    key,
    side,
    kind,
    condition: "normal",
    hp: 10,
    hpMax: 10,
    used: 0,
    tie: 0,
    aid: 0,
    weapon: 0,
    weapons: [{ slot: 0 }],
  } as CombatActor;
}
function encounter(...actors: CombatActor[]) {
  return {
    status: "active",
    mode: "auto",
    round: 1,
    index: 0,
    order: actors.map((a) => a.key),
    actors,
  } as CombatState;
}

test("CoC7 自律：三阵营轮换、同阵营不攻击、跳过倒地者，突袭尊重 KP 指定对象", () => {
  const a = actor("A", "A", "investigator"),
    b = actor("B", "B"),
    c = actor("C", "C"),
    friend = actor("同伴", "B");
  a.hp = 1;
  friend.hp = 1;
  const s = encounter(a, b, c, friend);
  assert.equal(enemyOf(s, b), c);
  assert.equal(enemyOf(s, c), a);
  b.used = 1;
  assert.equal(enemyOf(s, b), a);
  b.used = 0;
  s.round = 2;
  assert.equal(enemyOf(s, b), a);
  assert.equal(enemyOf(s, c), friend);
  s.opening = { attacker: b.key, target: c.key, awareness: "aware", advantage: "bonus" };
  assert.equal(enemyOf(s, b), c);
  s.openingDone = true;
  c.hp = 0;
  assert.equal(enemyOf(s, b), a);
});
test("CoC7：仅在有参战调查员且全员失能时提前结束自律，纯 NPC、手操和待确认攻击除外", () => {
  const a = actor("A", "A", "investigator"),
    b = actor("B", "B"),
    c = actor("C", "C"),
    d = actor("D", "A", "investigator");
  const s = encounter(b, c, a, d);
  a.hp = 0;
  assert.equal(endReason(s), undefined);
  d.condition = "unconscious";
  assert.equal(endReason(s), "investigators");
  assert.equal(decideCocTurn(s)?.action, "finish");
  assert.equal(endReason({ ...s, mode: "manual" }), undefined);
  const pending = { phase: "response" } as NonNullable<CombatState["pending"]>;
  assert.equal(decideCocTurn({ ...s, pending }), null);
  const npcOnly = encounter(b, c);
  assert.equal(endReason(npcOnly), undefined);
  assert.deepEqual(decideCocTurn(npcOnly), { action: "attack", target: "C", slot: 0 });
  b.condition = "dying";
  assert.equal(endReason(npcOnly), "sides");
});
