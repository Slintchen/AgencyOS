import test from "node:test";
import assert from "node:assert/strict";
import {
  applyOccupationDefaults,
  occupationTemplates,
  occupationTemplate,
  validateOccupation,
  occupationTemplateVersion,
} from "../src/coc7/occupation.js";
import { profileSchema, validateAllocation, cocCatalog } from "../src/coc7/rules.js";
import { applyTemplate, selectionFits, toggleOccupation } from "../../web/src/coc7/occupation.js";

const profile = (occupationId = "occ-2") =>
  profileSchema.parse({ name: "职业测试", age: 25, occupationId });
const stats = {
  STR: 50,
  CON: 50,
  SIZ: 50,
  DEX: 50,
  APP: 50,
  INT: 50,
  POW: 50,
  EDU: 50,
};
test("CoC7：114份职业模板无未知技能，固定、组选项与自由名额合计八项", () => {
  const core = occupationTemplates.filter((t) => Number(t.occupationId.slice(4)) <= 115);
  assert.equal(core.length, 114);
  for (const t of core) {
    assert.equal(
      t.fixed.length + t.choices.reduce((n, g) => n + g.count, 0) + t.free,
      8,
      t.occupationId,
    );
    assert.equal(new Set(t.fixed.map((r) => r.id)).size, t.fixed.length);
    assert.match(t.source, /^COC.XLSX.职业及经历包.G\d+$/);
    for (const r of [...t.fixed, ...t.choices.flatMap((g) => g.options)])
      assert.ok(
        cocCatalog.skills.some((s) => s.id === r.id),
        t.occupationId + ":" + r.label,
      );
  }
});
test("CoC7：扩展职业按序号编号，标明出处，模板至多八项且可直接建卡", () => {
  const extended = cocCatalog.occupations.filter((o) => Number(o.id.slice(4)) > 115);
  assert.equal(extended.length, 252);
  assert.deepEqual(
    extended.map((o) => Number(o.id.slice(4))),
    Array.from({ length: 252 }, (_, i) => 116 + i),
  );
  for (const o of extended) {
    assert.ok("book" in o && o.book, o.id);
    const t = occupationTemplate(o.id);
    assert.match(t.source, /^COC\.XLSX\.(18111|LUO10)\.职业列表\.G\d+$/);
    assert.ok(t.fixed.length + t.choices.reduce((n, g) => n + g.count, 0) + t.free <= 8, o.id);
    assert.equal(new Set(t.fixed.map((r) => r.id)).size, t.fixed.length, o.id);
    for (const g of t.choices) assert.ok(g.count <= g.options.length, o.id + ":" + g.label);
    for (const r of [...t.fixed, ...t.choices.flatMap((g) => g.options)])
      assert.ok(
        cocCatalog.skills.some((s) => s.id === r.id),
        o.id + ":" + r.label,
      );
    const p = applyOccupationDefaults(profile(o.id));
    assert.doesNotThrow(() => validateAllocation(p, stats), o.id);
  }
  const priestess = cocCatalog.occupations.find((o) => o.id === "occ-160")!;
  assert.deepEqual(
    [
      priestess.name,
      priestess.credit,
      priestess.formula,
      "book" in priestess && priestess.book,
      "kpConsent" in priestess && priestess.kpConsent,
    ],
    ["神职人员(神官,巫女)", "20-60", "教育×4", "《日本秘史》", true],
  );
  assert.deepEqual(
    occupationTemplate("occ-160").fixed.map((r) => r.label),
    ["技艺（书法）", "技艺（任一）", "图书馆使用", "神秘学", "学问（神道教）", "心理学"],
  );
  const luo = cocCatalog.occupations.find((o) => o.id === "occ-231")!;
  assert.deepEqual(
    [luo.name, "book" in luo && luo.book, "kpConsent" in luo],
    ["AI伦理审计师", "洛版 v10 扩展职业", false],
  );
});
test("CoC7：会计师自动固定六项且仅能额外选择两项，不能替换固定本职", () => {
  const p = applyOccupationDefaults(profile());
  assert.equal(p.occupationTemplateVersion, occupationTemplateVersion);
  assert.deepEqual(p.occupationSkills, [
    "left-15",
    "right-15",
    "right-16",
    "right-17",
    "right-25",
    "right-34",
  ]);
  p.occupationSkills.push("left-39", "left-33");
  assert.doesNotThrow(() => validateAllocation(p, stats));
  p.occupationSkills.push("left-28");
  assert.throws(() => validateAllocation(p, stats), /分组选项或额外任选/);
  p.occupationSkills = p.occupationSkills.filter((id) => id !== "left-15");
  assert.throws(() => validateOccupation(p), /固定技能/);
});
test("CoC7：精神病医生固定两门科学和外语槽，专长不可伪造或用第九项替代", () => {
  const p = applyOccupationDefaults(profile("occ-7"));
  assert.equal(p.occupationSkills.length, 8);
  assert.ok(p.occupationSkills.includes("left-43"));
  assert.equal(p.skills.find((s) => s.id === "right-30")?.specialty, "生物学");
  assert.equal(p.skills.find((s) => s.id === "right-31")?.specialty, "化学");
  assert.doesNotThrow(() => validateAllocation(p, stats));
  p.skills.find((s) => s.id === "right-30")!.specialty = "物理学";
  assert.throws(() => validateOccupation(p), /固定技能/);
});
test("CoC7：社交选择数、二选一、任二技艺和科学多专长独立处理", () => {
  const actor = applyOccupationDefaults(profile("occ-4"));
  actor.occupationSkills.push("left-22", "left-32", "left-28");
  assert.doesNotThrow(() => validateOccupation(actor));
  actor.occupationSkills[actor.occupationSkills.indexOf("left-32")] = "left-39";
  assert.throws(() => validateOccupation(actor), /分组选项或额外任选/);
  const archaeologist = applyOccupationDefaults(profile("occ-11"));
  archaeologist.occupationSkills.push("right-22");
  assert.doesNotThrow(() => validateOccupation(archaeologist));
  archaeologist.occupationSkills.push("right-30");
  assert.throws(() => validateOccupation(archaeologist), /分组选项/);
  const artisan = applyOccupationDefaults(profile("occ-27"));
  assert.ok(artisan.occupationSkills.includes("left-19"));
  assert.ok(artisan.occupationSkills.includes("left-20"));
  const lab = applyOccupationDefaults(profile("occ-68"));
  assert.equal(lab.skills.find((s) => s.id === "right-30")?.specialty, "化学");
  assert.ok(lab.occupationSkills.includes("right-31"));
  assert.ok(lab.occupationSkills.includes("right-32"));
  lab.skills.find((s) => s.id === "right-31")!.specialty = "化学";
  assert.throws(() => validateOccupation(lab), /多个专长必须不同/);
});
test("CoC7：旧卡不自动重写或导致读取失败，导入分配保持自报来源", () => {
  const legacy = profile();
  legacy.occupationSkills = ["left-39"];
  legacy.skills = [{ id: "left-39", specialty: "", occupation: 10, personal: 0, growth: 0 }];
  assert.doesNotThrow(() => validateAllocation(legacy, stats));
  assert.equal(legacy.occupationTemplateVersion, undefined);
  assert.deepEqual(legacy.occupationSkills, ["left-39"]);
  const imported = applyOccupationDefaults(profile());
  imported.occupationSkills = [];
  assert.doesNotThrow(() => validateAllocation(imported, stats, true));
  assert.deepEqual(
    occupationTemplate("occ-104").choices.map((g) => g.count),
    [1, 2],
  );
});
test("CoC7：前端本职勾选与后端配额一致，更换职业只重置职业点", () => {
  const t = occupationTemplate("occ-2");
  let p = applyTemplate(profile(), t);
  p = toggleOccupation(p, "left-39", true, t);
  p = toggleOccupation(p, "left-33", true, t);
  assert.equal(selectionFits([...p.occupationSkills, "left-28"], t), false);
  assert.doesNotThrow(() => validateOccupation(p));
  p.skills.push({
    id: "left-39",
    specialty: "",
    occupation: 10,
    personal: 5,
    growth: 0,
  });
  const doctor = applyTemplate({ ...p, occupationId: "occ-7" }, occupationTemplate("occ-7"), true);
  assert.equal(doctor.skills.find((s) => s.id === "left-39")?.occupation, 0);
  assert.equal(doctor.skills.find((s) => s.id === "left-39")?.personal, 5);
  assert.doesNotThrow(() => validateOccupation(doctor));
});
