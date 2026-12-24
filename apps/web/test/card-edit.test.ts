import test from "node:test";
import assert from "node:assert/strict";
import type { Sheet, SheetTemplate } from "../src/platform/types";
import { reviewCard } from "../src/platform/sheets/creation/bridge";
import {
  characterId,
  compareCard,
  editPatch,
  sheetSeed,
} from "../src/platform/sheets/creation/edit";

function fixture(edition: string) {
  const n = (id: string) => ({ id, type: "integer", label: { zh: id }, min: 1, max: 30 });
  const choice = (id: string, ...options: string[]) => ({
    id,
    type: "choice",
    label: { zh: id },
    options: options.map((value) => ({ value, label: { zh: value } })),
  });
  const career = choice("classId", "fighter", "artificer", "wizard");
  const fields = [
    career,
    n("level"),
    { id: "multiclass", type: "list", maxItems: 11, item: [career, n("level")] },
    ...["str", "dex", "con", "int", "wis", "cha"].map(n),
    choice("scoreMethod", "manual", "array"),
    choice("skill_arcana", "none", "trained", "expert"),
  ];
  const template = {
    language: "zh",
    format: 1,
    kinds: [{ id: edition, ruleSet: edition, seat: "required", groups: [{ fields }] }],
  } as unknown as SheetTemplate;
  const sheet = {
    kind: edition,
    name: "老卡",
    version: 17,
    access: { owner: true },
    editable: fields.map((f) => f.id),
    values: {
      classId: "fighter",
      level: 5,
      multiclass: [{ id: "row1", classId: "artificer", level: 2 }],
      str: 16,
      dex: 10,
      con: 14,
      int: 12,
      wis: 12,
      cha: 11,
      skill_arcana: "expert",
      scoreMethod: "array",
      journal: "私密",
      tempHp: 4,
      armor: "leather",
      shield: true,
    },
  } as unknown as Sheet;
  return { sheet, template };
}

for (const year of ["2014", "2024"]) {
  test(`${year} 版原稿只回填可交换字段，旧差异不默认写回`, () => {
    const { sheet, template } = fixture(year);
    const seed = sheetSeed(sheet, template);
    assert.deepEqual(seed.classLevels, [3, 2]);
    assert.deepEqual(seed.skills, { arcana: "expert" });
    assert.doesNotMatch(JSON.stringify(seed), /私密|armor|tempHp|row1/);
    const local = { ...seed, abilities: { ...seed.abilities, str: 17 } };
    const opened = reviewCard(local, template, year);
    const card = reviewCard(
      { ...local, name: "新名", skills: { arcana: "trained" } },
      template,
      year,
    );
    const changes = compareCard(sheet, template, opened, card);
    assert.deepEqual(
      changes.filter((c) => c.existing).map((c) => c.key),
      ["str"],
    );
    assert.deepEqual(
      editPatch(
        sheet,
        template,
        card,
        new Set(changes.filter((c) => !c.existing).map((c) => c.key)),
      ),
      { version: 17, name: "新名", values: { skill_arcana: "trained" } },
    );
    assert.equal(editPatch(sheet, template, card, new Set()), null);
    assert.deepEqual(editPatch(sheet, template, card, new Set(["str"])), {
      version: 17,
      values: { str: 17, scoreMethod: "manual" },
    });
  });
  test(`${year} 职业变更保留行标识，可添加和移除兼职，不触碰装备与已消耗资源`, () => {
    const { sheet, template } = fixture(year);
    const seed = sheetSeed(sheet, template);
    const card = reviewCard(
      { ...seed, classes: [...seed.classes, "wizard"], classLevels: [3, 3, 1], level: 7 },
      template,
      year,
    );
    const selected = new Set(["careers"]);
    assert.deepEqual(editPatch(sheet, template, card, selected), {
      version: 17,
      values: {
        level: 7,
        multiclass: [
          { id: "row1", classId: "artificer", level: 3 },
          { classId: "wizard", level: 1 },
        ],
      },
    });
    const single = reviewCard(
      { ...seed, classes: ["artificer"], classLevels: [5] },
      template,
      year,
    );
    assert.deepEqual(editPatch(sheet, template, single, selected), {
      version: 17,
      values: { classId: "artificer", multiclass: [] },
    });
    assert.throws(
      () => editPatch({ ...sheet, editable: ["level"] }, template, card, selected),
      /不可修改/,
    );
    assert.throws(
      () => sheetSeed({ ...sheet, access: { ...sheet.access, owner: false } }, template),
      /本人/,
    );
    assert.throws(
      () => editPatch(sheet, template, { ...single, kind: "other" }, selected),
      /不可编辑/,
    );
  });
}

test("只关联有效的本机角色标识，不用姓名猜测", () => {
  assert.equal(characterId({ localId: "abc" }), "abc");
  for (const invalid of [
    null,
    {},
    { name: "abc" },
    { localId: 123 },
    { localId: "" },
    { localId: "a".repeat(257) },
  ])
    assert.equal(characterId(invalid), undefined);
});
