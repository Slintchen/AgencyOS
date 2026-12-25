import assert from "node:assert/strict";
import test from "node:test";
import { weaponRules, type WeaponSource } from "../src/coc7/advanced-weapons.js";
import catalog from "../src/coc7/weapons.json" with { type: "json" };

// Pin expectations by source row, independently of the names, skills and expressions
// being classified. The unarmed slot precedes rows 3–106 in the original catalog.
const magazines = new Map([
  [77, [20, 30, 32]],
  [78, [15, 30]],
  [81, [20, 30, 50]],
  [86, [30, 100]],
  [87, [27, 97]],
  [89, [30, 200]],
]);
const projectiles = [3, 11, 20, 21, 23, 29];
const volleys = [83, 85, 87, 88, 89, 90];
const special = [6, 17, 18, 27, 28, 76];

for (const db of ["-2", "0", "+1D4", "+1D6"]) {
  test(`CoC7：105 项目录逐槽分类，DB ${db}`, () => {
    assert.equal(catalog.length, 105);
    for (const [i, w] of catalog.entries()) {
      const row = i + 2;
      const label = `${w.id} ${w.type}`;
      assert.equal(w.id, i === 0 ? "unarmed" : `weapon-${row}`, label);
      const slot = { ...w, success: 55, name: "已改名", customized: false };
      const rules = weaponRules(slot, db);
      const firearm = (row >= 31 && row <= 90) || row === 28 || row === 92;
      const projectile = projectiles.includes(row);
      const manual = projectile || special.includes(row) || row >= 91;
      const shotgun = row >= 59 && row <= 67;
      assert.equal(rules.firearm, firearm, label);
      assert.equal(rules.manualOnly, manual, label);
      assert.equal(!!rules.manualReason, manual, label);
      assert.equal(!!rules.projectile, projectile, label);
      assert.equal(!!rules.volleyOnly, volleys.includes(row), label);
      assert.deepEqual(rules.capacities, magazines.get(row), label);
      assert.equal(rules.capacity, firearm && !magazines.has(row) ? Number(w.ammo) : 0, label);
      assert.equal(rules.rate, firearm ? w.attacks : undefined, label);
      assert.equal(rules.ranges, firearm || projectile ? w.range : undefined, label);
      assert.deepEqual(rules.segments, shotgun ? w.damage.split("/") : undefined, label);
      if (shotgun) assert.equal(rules.segments?.length, row === 64 ? 2 : 3, label);
      for (const capacity of magazines.get(row) ?? []) {
        assert.deepEqual(weaponRules(slot, db, capacity), { ...rules, capacity }, label);
      }
    }
  });
}

const gun: WeaponSource = {
  name: "冲锋枪",
  skill: "射击",
  success: 55,
  ammo: "20/30/50",
  damage: "1D10+2",
  attacks: "1or全自动",
};

test("CoC7：多规格弹匣不默认选最大值，不吞无效项或接受目录外的规格", () => {
  const preview = weaponRules(gun, "0");
  assert.equal(preview.capacity, 0);
  assert.equal(preview.manualOnly, false);
  assert.deepEqual(preview.capacities, [20, 30, 50]);
  for (const n of [0, 15, 30.5, NaN, 9999]) {
    const rules = weaponRules(gun, "0", n);
    assert.equal(rules.manualOnly, true);
    assert.equal(rules.capacity, 0);
    assert.deepEqual(rules.capacities, preview.capacities);
  }
  for (const ammo of [
    "",
    "0",
    "05",
    "-1",
    "20/",
    "/20",
    "1//2",
    "30/0",
    "1/2.5",
    "1/ 3",
    "3发",
    "1/10000",
    "2e3",
    "1/2x",
  ]) {
    const rules = weaponRules({ ...gun, ammo }, "0");
    assert.equal(rules.manualOnly, true, ammo);
    assert.equal(rules.capacity, 0, ammo);
    assert.equal(rules.capacities, undefined, ammo);
  }
  assert.equal(weaponRules({ ...gun, ammo: "9999" }, "0").capacity, 9999);
});

test("CoC7：分段须是霰弹的完整有界骰式，不能将爆炸半径、常数或特殊效果当作一档", () => {
  const shotgun = { ...gun, name: "霰弹枪", ammo: "5", attacks: "1" };
  for (const damage of [
    "4D10/3码",
    "4D10/3米",
    "4D10/3步",
    "4D10/3",
    "4D6/2D6/",
    "D6//D6",
    "4D6/2D6/1D6/1D3",
    "4D6/2D6+燃烧",
    "4D6/21D6",
    "4D6/1D101",
    "4D6/1D1",
  ]) {
    const rules = weaponRules({ ...shotgun, damage }, "0");
    assert.equal(rules.manualOnly, true, damage);
    assert.equal(rules.segments, undefined, damage);
  }
  assert.equal(weaponRules({ ...gun, damage: "4D6/1D6" }, "0").manualOnly, true);
  const valid = weaponRules({ ...shotgun, damage: "4D6/2D6/1D6", range: "10/20/50" }, "0");
  assert.deepEqual(valid.segments, ["4D6", "2D6", "1D6"]);
  assert.equal(valid.ranges, "10/20/50");
  assert.equal(valid.manualOnly, false);
});

test("CoC7：机关枪需有明确射速，连发专用不冒充单发，兼容全角声明", () => {
  const mg = { ...gun, name: "Minigun", ammo: "200" };
  for (const attacks of [undefined, "不详", "1(or全自动"]) {
    assert.equal(weaponRules({ ...mg, attacks }, "0").manualOnly, true);
  }
  for (const attacks of ["全自动", "full auto", "burst", "连发"]) {
    const rules = weaponRules({ ...mg, attacks }, "0");
    assert.equal(rules.volleyOnly, true);
    assert.equal(rules.manualOnly, false);
  }
  for (const attacks of ["1（2）or全自动", "单发", "semi-auto"]) {
    const rules = weaponRules({ ...mg, attacks }, "0");
    assert.equal(rules.volleyOnly, undefined);
    assert.equal(rules.manualOnly, false);
    assert.equal(rules.rate, attacks);
  }
});

test("CoC7：特效、缺失技能和损坏的 DB 仅限制本槽，弓箭仅展示原式", () => {
  const bow = { ...gun, name: "长弓", skill: "弓术", damage: "1D6+半DB" };
  const normal = { ...gun, name: "肉搏", skill: "斗殴", damage: "1D3+DB" };
  const slots = [
    { ...gun, damage: "2D6+燃烧" },
    { ...normal, success: null },
    { ...bow, damage: "" },
    bow,
    normal,
  ].map((w) => weaponRules(w, "+1D4"));
  assert.deepEqual(
    slots.map((w) => w.manualOnly),
    [true, true, true, true, false],
  );
  assert.equal(slots[2].projectile, undefined);
  assert.equal(slots[3].projectile, true);
  assert.equal(slots[3].firearm, false);
  assert.equal(bow.damage, "1D6+半DB");
  assert.equal(weaponRules(normal, "损坏").manualOnly, true);
  assert.equal(weaponRules(gun, "损坏", 50).manualOnly, false);
});
