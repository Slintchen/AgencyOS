import assert from "node:assert/strict";
import test from "node:test";
import type { Sheet, SheetField, SheetTemplate } from "../src/platform/types";
import { reviewCard } from "../src/platform/sheets/creation/bridge";
import { compareCard, editPatch, sheetSeed } from "../src/platform/sheets/creation/edit";
import { applySync, projectSync, syncChanges } from "../src/platform/sheets/creation/sync";

function fixture(edition: string) {
  function field(id: string, type = "integer", extra: Partial<SheetField> = {}) {
    return { id, type, label: { zh: id }, see: "table", edit: "both", ...extra } as SheetField;
  }
  const choice = (id: string, ...options: string[]) =>
    field(id, "choice", {
      options: options.map((value) => ({ value, label: { zh: value } })),
    });
  const name = field("name", "text", { maxLength: 20 });
  const fields = [
    choice("classId", "fighter", "monk"),
    field("multiclass", "list", { item: [] }),
    field("level"),
    choice("skill_arcana", "none", "expert"),
    ...["str", "dex", "con", "int", "wis", "cha"].map((id) => field(id)),
    choice("species", "human", "elf"),
    field("shield", "boolean"),
    field("damage"),
    field("gp", "integer", { min: 0 }),
    field("slotUsed2"),
    ...["classSpent", "secondarySpent", "thirdSpent", "fourthSpent"].map((id) =>
      field(id, "integer", { min: 0, max: 100 }),
    ),
    field("inspiration", "boolean"),
    field("features", "list", {
      maxItems: 3,
      item: [name, field("pool", "resource"), field("effect", "text")],
    }),
    field("inventory", "list", {
      maxItems: 3,
      item: [name, field("quantity"), field("attuned", "boolean"), field("note", "text")],
    }),
    field("spells", "list", {
      maxItems: 3,
      item: [name, field("prepared", "boolean"), field("level"), field("notes", "text")],
    }),
    field("weapons", "list", {
      maxItems: 3,
      item: [name, choice("weapon", "club", "custom"), field("hitBonus")],
    }),
    field("languages", "text", { see: "owner" }),
    field("subclass", "text", { edit: "none" }),
    field("initiativeAdjustment", "integer", { computed: true }),
    field("journal", "text"),
  ];
  const template = {
    format: 1,
    language: "zh",
    kinds: [{ id: edition, ruleSet: edition, seat: "required", groups: [{ fields }] }],
  } as unknown as SheetTemplate;
  const sheet = {
    kind: edition,
    version: 12,
    access: { owner: true },
    name: "苏叶",
    editable: fields.map((f) => f.id),
    values: {
      classId: "fighter",
      multiclass: [],
      level: 1,
      skill_arcana: "none",
      str: 16,
      dex: 12,
      con: 12,
      int: 11,
      wis: 12,
      cha: 10,
      species: "human",
      shield: true,
      damage: 4,
      gp: 3,
      slotUsed2: 2,
      classSpent: 1,
      secondarySpent: 1,
      thirdSpent: 0,
      fourthSpent: 0,
      inspiration: true,
      inventory: [
        { id: "row1", name: "药剂", quantity: 0, attuned: true, note: "手写" },
        { id: "row2", name: "药剂", quantity: 3, attuned: false, note: "赠品" },
        { id: "row3", name: "未匹配", quantity: 1, attuned: false, note: "保留" },
      ],
      spells: [{ id: "row4", name: "施法", level: 3, prepared: true, notes: "手填" }],
      features: [{ id: "row5", name: "效果", pool: { current: 0, max: 2 }, effect: "规则全文" }],
      weapons: [{ id: "row6", name: "", weapon: "club", hitBonus: 0 }],
      journal: "笔记",
      languages: "私有",
      subclass: "只读",
      initiativeAdjustment: 88,
    },
  } as unknown as Sheet;
  const seed = sheetSeed(sheet, template, true);
  const review = (sync: unknown) => reviewCard({ ...seed, sync }, template, edition, true);
  return { sheet, template, kind: template.kinds[0], seed, review };
}

for (const edition of ["2014", "2024"]) {
  test(`${edition} 四个职业消耗位都需手动确认，不能跨主职套用`, () => {
    const { sheet, template, seed, review } = fixture(edition);
    const counters = { classSpent: 0, secondarySpent: 0, thirdSpent: 1, fourthSpent: 1 };
    const changes = compareCard(sheet, template, review(seed.sync), review(counters));
    assert.deepEqual(
      changes.filter((c) => c.protected && !c.existing).map((c) => c.key),
      Object.keys(counters),
    );
    assert.deepEqual(editPatch(sheet, template, review(counters), new Set(Object.keys(counters))), {
      version: 12,
      values: counters,
    });
    const monk = reviewCard(
      { ...seed, classes: ["monk"], sync: { classSpent: 2 } },
      template,
      edition,
      true,
    );
    assert.throws(() => editPatch(sheet, template, monk, new Set(["classSpent"])), /主职不符/);
    assert.deepEqual(editPatch(sheet, template, monk, new Set(["classSpent", "careers"])), {
      version: 12,
      values: { classId: "monk", classSpent: 2 },
    });
    assert.deepEqual(review({ classSpent: 101, secondarySpent: -1, thirdSpent: 1.5 }).sync, {});
  });

  test(`${edition} 只在声明同步能力后回填公开字段，忽略私有和不支持的内容`, () => {
    const { sheet, template, seed, review } = fixture(edition);
    assert.equal(sheetSeed(sheet, template).sync, undefined);
    assert.equal(reviewCard(seed, template, edition).sync, undefined);
    assert.doesNotMatch(
      JSON.stringify(seed),
      /row\d|note|effect|规则全文|笔记|私有|只读|initiativeAdjustment/,
    );
    assert.equal(seed.sync?.slotUsed2, 2);
    assert.deepEqual(seed.sync?.features, [{ name: "效果", pool: { current: 0, max: 2 } }]);
    const opened = review(seed.sync);
    assert.deepEqual(compareCard(sheet, template, opened, opened), []);
    const locked = { ...sheet, editable: ["species"] };
    assert.deepEqual(sheetSeed(locked, template, true).sync, { species: "human" });
    assert.deepEqual(editPatch(locked, template, review({ damage: 0 }), new Set(["damage"])), null);
  });

  test(`${edition} 旧差异即使再次改动也需确认；消耗、同名行和物品数不默认写回`, () => {
    const { sheet, seed, template, review } = fixture(edition);
    const opened = review({ ...seed.sync, gp: 200, species: "elf" });
    const next = review({
      ...seed.sync,
      gp: 150,
      species: "elf",
      shield: false,
      damage: 0,
      slotUsed2: 0,
      inspiration: false,
      inventory: [
        { name: "药剂", quantity: 3, attuned: false, id: "伪造" },
        { name: "药剂", quantity: 2 },
      ],
      spells: [{ name: "施法", prepared: false, notes: "伪造" }],
      features: [{ name: "效果", pool: { current: 2, max: 2 }, effect: "覆盖" }],
    });
    const changes = compareCard(sheet, template, opened, next);
    assert.deepEqual(
      changes.filter((c) => c.existing).map((c) => c.key),
      ["species", "gp"],
    );
    const selected = new Set(changes.filter((c) => !c.existing && !c.protected).map((c) => c.key));
    assert.deepEqual(editPatch(sheet, template, next, selected), {
      version: 12,
      values: {
        shield: false,
        spells: [{ id: "row4", name: "施法", level: 3, prepared: false, notes: "手填" }],
      },
    });
    assert.deepEqual(
      editPatch(sheet, template, next, new Set(["inventory:1:quantity", "features:0:pool", "gp"])),
      {
        version: 12,
        values: {
          gp: 150,
          inventory: [
            { id: "row1", name: "药剂", quantity: 0, attuned: true, note: "手写" },
            { id: "row2", name: "药剂", quantity: 2, attuned: false, note: "赠品" },
            { id: "row3", name: "未匹配", quantity: 1, attuned: false, note: "保留" },
          ],
          features: [
            { id: "row5", name: "效果", pool: { current: 2, max: 2 }, effect: "规则全文" },
          ],
        },
      },
    );
  });
}

test("新卡逐项选择，使用模板默认值，伪造的 id、嵌套说明及私有列不能写入", () => {
  const { kind, review } = fixture("2024");
  const { sync } = review({
    gp: 20,
    damage: 1,
    journal: "私人",
    spells: [{ id: "伪造", name: "新法术", level: 1, notes: "规则全文" }],
    weapons: [{ name: "", weapon: "club", hitBonus: 3 }],
    features: [{ name: "效果", pool: { current: 0, max: 2, note: "私有" } }],
  });
  assert.ok(sync);
  assert.deepEqual(
    syncChanges(kind, "zh", sync).map((c) => c.key),
    ["damage", "gp", "features:0", "spells:0", "weapons:0"],
  );
  assert.deepEqual(
    applySync(kind, "zh", sync, new Set(["gp", "spells:0", "features:0", "journal"])),
    {
      gp: 20,
      spells: [{ name: "新法术", level: 1, prepared: false, notes: "" }],
      features: [{ name: "效果", pool: { current: 0, max: 2 }, effect: "" }],
    },
  );
});

test("无别名的预设武器按武器标识匹配，重复项目和新资源都需手动确认", () => {
  const { sheet, seed, template, review } = fixture("2024");
  const opened = review(seed.sync);
  const next = review({
    weapons: [{ weapon: "club", hitBonus: 3 }],
    spells: [
      { name: "施法", prepared: false },
      { name: "施法", prepared: true },
    ],
    features: [{ name: "另一项", pool: { max: 3, current: 2 } }],
  });
  const changes = compareCard(sheet, template, opened, next);
  assert.deepEqual(
    changes.filter((c) => c.protected).map((c) => c.key),
    ["features:0", "spells:0:prepared", "spells:1"],
  );
  assert.deepEqual(editPatch(sheet, template, next, new Set(["weapons:0:hitBonus"])), {
    version: 12,
    values: { weapons: [{ id: "row6", name: "", weapon: "club", hitBonus: 3 }] },
  });
});

test("越界及畸形字段不遮蔽正常字段；合并超限必须阻止保存", () => {
  const { kind, sheet, template, review } = fixture("2014");
  const bad = projectSync(
    {
      gp: "42",
      damage: NaN,
      shield: "true",
      species: "unknown",
      inspiration: false,
      features: [{ name: "第一个", pool: { current: 3, max: 2 } }],
      inventory: [{ name: "药剂" }, null],
      spells: Array(4).fill({ name: "法术" }),
    },
    kind,
    "zh",
  );
  assert.equal(bad.warnings.length, 7);
  assert.deepEqual(bad.values, { inspiration: false });
  assert.throws(
    () =>
      editPatch(
        sheet,
        template,
        review({ inventory: [{ name: "新物品" }] }),
        new Set(["inventory:0"]),
      ),
    /最多包含 3 行/,
  );
});
