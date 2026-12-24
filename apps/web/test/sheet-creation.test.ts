import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Sheet, SheetField, SheetKind, SheetTemplate } from "../src/platform/types";
import {
  creationDraft,
  creationFields,
  creationValues,
} from "../src/platform/sheets/creation/model";
import { sheetFilter } from "../src/platform/sheets/creation/rules";
import { cardReply, reviewCard } from "../src/platform/sheets/creation/bridge";
import { SheetCreateDialog } from "../src/platform/sheets/creation/SheetCreateDialog";

const score: SheetField = {
  id: "score",
  type: "integer",
  label: { zh: "属性" },
  hint: null,
  computed: false,
  see: "table",
  edit: "both",
  min: 1,
  max: 20,
  maxLength: null,
  multiline: false,
  options: null,
  maxItems: null,
  item: null,
  default: 10,
};
const role: SheetField = {
  ...score,
  id: "role",
  type: "choice",
  label: { zh: "职业" },
  default: "a",
  options: [
    { value: "a", label: { zh: "卫士" } },
    { value: "b", label: { zh: "信使" } },
  ],
};
const modern: SheetKind = {
  id: "new",
  label: { zh: "旅人" },
  hint: null,
  seat: "required",
  ruleSet: "2024",
  limit: 2,
  groups: [
    {
      id: "base",
      label: { zh: "基础" },
      hint: null,
      fields: [score, role, { ...score, id: "boost" }],
    },
  ],
  actions: [],
  creation: {
    fields: ["role", "boost", "score"],
    presets: [
      { label: { zh: "快速一" }, values: { score: 15, boost: 2 } },
      { label: { zh: "快速二" }, values: { role: "b", boost: 1 } },
    ],
  },
};
const classic: SheetKind = {
  ...modern,
  id: "old",
  ruleSet: "2014",
  groups: [{ ...modern.groups[0], fields: [score, { ...score, id: "origin" }] }],
  creation: {
    fields: ["score", "origin"],
    presets: [{ label: { zh: "旧版" }, values: { origin: 5 } }],
  },
};
const template: SheetTemplate = { language: "en", format: 1, kinds: [modern, classic] };

function render(t: SheetTemplate, initialKind = t.kinds[0]) {
  return renderToStaticMarkup(
    createElement(SheetCreateDialog, {
      template: t,
      initialKind,
      moduleName: "示例",
      sheets: [],
      onClose: () => {},
      onCreate: async () => {},
    }),
  );
}

test("快速车卡按模块声明的字段顺序和中文标签预览，首套即为默认值", () => {
  const html = render(template);
  assert.match(html, /aria-pressed="true"[^>]*>2024 版/);
  assert.match(html, /快速预设.*快速一.*快速二/);
  assert.match(html, /职业<\/dt><dd>卫士.*属性<\/dt><dd>15/);
  assert.match(html, /详细调整/);
  assert.doesNotMatch(html, /旧版|new-sheet-kind/);
  assert.deepEqual(creationDraft(modern).draft, { role: "a", boost: 2, score: 15 });
});

test("切预设还原未覆盖的默认值，切版从新模板起草、提交时再过滤旧键", () => {
  const first = creationDraft(modern);
  first.draft.score = 19;
  const second = creationDraft(modern, 1);
  assert.deepEqual(second.draft, { role: "b", boost: 1, score: 10 });
  assert.equal(creationDraft(modern).draft.score, 15);
  const switched = creationDraft(classic);
  assert.deepEqual(switched.draft, { score: 10, origin: 5 });
  const result = creationValues(classic, { ...second.draft, ...switched.draft }, "zh");
  assert.deepEqual(result.values, { score: 10, origin: 5 });
  assert.doesNotMatch(render(template, classic), /快速一|快速二|卫士/);
});

test("详细调整复用模板校验，包括空值、范围、整数和枚举", () => {
  const draft = creationDraft(modern).draft;
  for (const invalid of [{ score: "" }, { score: 50 }, { score: 1.5 }, { role: "unknown" }]) {
    const result = creationValues(modern, { ...draft, ...invalid }, "zh");
    assert.ok(result.error);
    assert.equal(result.values, undefined);
  }
  assert.equal(creationValues(modern, { ...draft, score: "11" }, "zh").values?.score, 11);
});

test("忽略未知、计算、列表、只读、主持私密字段及未声明的可写字段", () => {
  const kind: SheetKind = {
    ...modern,
    groups: [
      {
        ...modern.groups[0],
        fields: [
          score,
          role,
          { ...score, computed: true, id: "total" },
          { ...score, type: "list", id: "list" },
          { ...score, edit: "host", id: "host" },
          { ...score, see: "hosts", id: "secret" },
          { ...score, type: "future", id: "unsupported" },
          { ...score, see: "owner", id: "private" },
        ],
      },
    ],
    creation: {
      fields: ["total", "list", "host", "missing", "secret", "private", "score", "unsupported"],
      presets: [],
    },
  };
  assert.deepEqual(creationFields(kind).fields, [score]);
  assert.deepEqual(
    creationValues(kind, { score: 12, total: 13, secret: 1, role: "b" }, "zh").values,
    { score: 12 },
  );
});

test("按入座链接预选该版玩家卡，分栏包含同版 NPC，忽略自填标记", () => {
  const npc: SheetKind = { ...classic, id: "npc", seat: "none", hostSeat: true };
  const t = { ...template, kinds: [modern, npc, classic] };
  const sheets = ["new", "npc", "old", "obsolete"].map(
    (kind) => ({ kind, values: { ruleSet: "2014" } }) as Sheet,
  );
  const selected = sheetFilter(t, sheets, "2014");
  assert.deepEqual(selected.rules, ["2024", "2014"]);
  assert.equal(selected.initialKind, classic);
  assert.deepEqual(
    selected.visible.map((s) => s.kind),
    ["npc", "old"],
  );
  assert.match(render(t, selected.initialKind), /aria-pressed="true"[^>]*>2014 版/);
  assert.match(render(t, selected.initialKind), /new-sheet-kind/);
  for (const invalid of [null, "2015"]) {
    const all = sheetFilter(t, sheets, invalid);
    assert.equal(all.initialKind, modern);
    assert.equal(all.visible, sheets);
  }
});

test("普通模板保留仅填写卡种和名称的入口，不上传 values", () => {
  const plain = { ...modern, ruleSet: undefined, creation: undefined };
  const html = render({ ...template, kinds: [plain] });
  assert.match(html, /new-sheet-kind.*new-sheet-name/);
  assert.doesNotMatch(html, /规则版本|详细调整|快速预设/);
  assert.equal(creationValues(plain, { score: 12 }, "zh").values, undefined);
});

test("同页建卡只接受当前同源编辑器对此次请求的回复", () => {
  const frame = {} as Window;
  const origin = "https://example.test";
  const data = { type: "agencyos:card-v1", request: "current", card: { name: "晨星" } };
  const event = { data, origin, source: frame };
  assert.equal(cardReply(event, origin, frame, "current")?.card, data.card);
  assert.equal(cardReply(event, origin, frame), undefined);
  assert.equal(cardReply(event, origin, frame, "stale"), undefined);
  assert.equal(cardReply(event, origin, {} as Window, "current"), undefined);
  assert.equal(cardReply(event, "https://other.test", frame, "current"), undefined);
  assert.equal(cardReply({ ...event, data: null }, origin, frame, "current"), undefined);
});

test("角色簿核对按版匹配玩家卡，拒绝未完成或错版草稿，忽略原卡私密资料", () => {
  const kinds = [modern, classic].map((kind) => ({
    ...kind,
    groups: [
      {
        ...kind.groups[0],
        fields: [
          { ...role, id: "classId" },
          { ...role, id: "skill_athletics" },
        ],
      },
    ],
  }));
  const t = { ...template, kinds: [{ ...kinds[0], seat: "none" as const, id: "npc" }, ...kinds] };
  for (const kind of kinds) {
    const edition = kind.ruleSet!;
    const card = {
      format: "agencyos-table-v1",
      name: " 晨星 ",
      level: 3,
      classes: ["A"],
      edition,
      abilities: { str: 16, dex: 10, con: 11, int: 12, wis: 13, cha: 14 },
      skills: { athletics: "trained" },
      notes: "秘密",
      values: { level: 19 },
    };
    const payload = reviewCard(card, t, edition);
    assert.equal(payload.kind, kind.id);
    assert.equal(payload.name, "晨星");
    assert.equal(payload.values.level, 3);
    assert.equal(payload.values.skill_athletics, "trained");
    assert.doesNotMatch(JSON.stringify(payload), /秘密/);
    const current = {
      ...template,
      kinds: [
        {
          ...kind,
          groups: [
            {
              ...kind.groups[0],
              fields: [
                ...kind.groups[0].fields,
                { ...score, id: "multiclass", type: "list", maxItems: 11 },
              ],
            },
          ],
        },
      ],
    };
    const multi = { ...card, classes: ["A", "信使"], classLevels: [2, 1] };
    const result = reviewCard(multi, current, edition);
    assert.equal(result.values.classId, "a");
    assert.equal(result.values.level, 3);
    assert.deepEqual(result.values.multiclass, [{ classId: "b", level: 1 }]);
    assert.throws(() => reviewCard(multi, t, edition), /版本/);
    for (const invalid of [
      { classes: ["a", "卫士"] },
      { classes: ["a", "x"] },
      { classLevels: undefined },
      { classLevels: [3, 1] },
      { classLevels: [1.5, 1.5] },
      { classLevels: [3, 0] },
    ])
      assert.throws(() => reviewCard({ ...multi, ...invalid }, current, edition));
    assert.throws(() => reviewCard(card, t, edition === "2014" ? "2024" : "2014"), /版本/);
    for (const invalid of [
      { level: 0 },
      { name: " " },
      { classes: ["a", "b"] },
      { skills: {} },
      { abilities: {} },
    ]) {
      assert.throws(() => reviewCard({ ...card, ...invalid }, t, edition));
    }
  }
});
