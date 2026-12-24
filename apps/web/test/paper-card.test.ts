import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Sheet, SheetAction, SheetField, SheetTemplate } from "../src/platform/types";
import { visibleSheetGroups } from "../src/platform/sheets/SheetNavigation";
import { buildSheetPatch, reconcileIncomingSheet } from "../src/platform/sheets/helpers";
import { paperModel, paperPages } from "../src/platform/sheets/paper/model";
import { PaperCard } from "../src/platform/sheets/paper";

register(
  "data:text/javascript," +
    encodeURIComponent(`export function load(url, context, next) {
  return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context);
}`),
);
const { SheetRenderer } = await import("../src/platform/sheets/SheetRenderer");

const field = (id: string, options: Partial<SheetField> = {}): SheetField => ({
  id,
  label: { zh: id },
  type: "integer",
  hint: null,
  computed: false,
  see: "table",
  edit: "both",
  min: null,
  max: null,
  maxLength: null,
  multiline: false,
  options: null,
  maxItems: null,
  item: null,
  default: null,
  ...options,
});
const career = field("classId", {
  type: "choice",
  options: [
    { value: "fighter", label: { zh: "战士" } },
    { value: "mage", label: { zh: "法师" } },
  ],
});
const level = field("level");
const multi = field("multiclass", { type: "list", item: [career, level] });
const act: SheetAction = {
  id: "train",
  label: { zh: "训练副职" },
  hint: null,
  group: null,
  list: "multiclass",
  activeOnly: true,
  run: "both",
  params: [],
};
const template: SheetTemplate = {
  format: 1,
  language: "zh-CN",
  kinds: [
    {
      id: "adventurer",
      ruleSet: "2024",
      label: { zh: "冒险者" },
      seat: "required",
      limit: 1,
      hint: null,
      groups: [
        { id: "career", label: { zh: "职业成长" }, hint: null, fields: [career, level, multi] },
        {
          id: "skills",
          label: { zh: "技能" },
          hint: null,
          fields: [field("skillTotals", { type: "text", computed: true })],
        },
        {
          id: "journal",
          label: { zh: "秘密日志" },
          hint: null,
          fields: [field("dmNotes", { type: "text", see: "hosts" })],
        },
        { id: "future", label: { zh: "未来的动作" }, hint: null, fields: [] },
      ],
      actions: [act, { ...act, id: "new", group: "future", list: null, label: { zh: "未来动作" } }],
    },
  ],
};
const kind = template.kinds[0];
const sheet: Sheet = {
  id: "s",
  module: "sample",
  kind: kind.id,
  name: "白松",
  version: 3,
  createdAt: "",
  updatedAt: "",
  owner: { id: "p", displayName: "player" },
  access: { owner: true, host: false, secrets: false },
  values: {
    classId: "fighter",
    level: 7,
    multiclass: [{ id: "row1", classId: "mage", level: 2 }],
    skillTotals: "运动+6 · 巧手-1",
  },
  editable: ["classId", "level", "multiclass"],
  tables: [{ id: "t", status: "active", title: "冒险", actions: ["new", "train"] }],
};
const groups = visibleSheetGroups(kind.groups, sheet.values, kind.actions, template.language);
const render = (paperCard?: boolean, current = sheet) =>
  renderToStaticMarkup(
    createElement(SheetRenderer, { sheet: current, template, paperCard, onSheetUpdated: () => {} }),
  );

test("独立详情默认只读纸面，保留已授权分组和列表动作；桌内仍为原控件", () => {
  const html = render(true);
  assert.match(html, /主要 · 纸面卡/);
  assert.match(html, /编辑模式 · 清晰操作/);
  assert.match(html, /战士 Lv\.5 \/ 法师 Lv\.2/);
  assert.match(html, /未来动作/);
  assert.match(html, /训练副职/);
  assert.doesNotMatch(html, /秘密日志|dmNotes|<input|保存修改|新增一行/);
  const regular = render();
  assert.match(regular, /新增一行/);
  assert.doesNotMatch(regular, /纸面卡|清晰操作/);
});

test("只读快照、只读旁观者没有编辑入口，撤销桌授权后不再显示动作", () => {
  for (const current of [
    { ...sheet, snapshot: { tableId: "t", takenAt: "" }, tables: [] },
    { ...sheet, editable: [], access: { owner: false, host: false, secrets: false }, tables: [] },
  ]) {
    const html = render(true, current);
    assert.match(html, /纸面卡/);
    assert.doesNotMatch(html, /编辑模式|保存修改|训练副职|未来动作|秘密日志/);
  }
});

test("授权字段投影之外不读取草稿、隐藏分组与默认值；属性加值只采用服务端已给出的数值", () => {
  const model = paperModel(groups, { ...sheet.values, dmNotes: "保密", hp: 99 }, template.language);
  assert.equal(model.text("hp"), "—");
  assert.equal(model.text("dmNotes"), "—");
  assert.equal(model.skills.get("运动"), "+6");
  assert.equal(model.skills.get("巧手"), "-1");
  assert.equal(model.saves.size, 0);
  assert.equal(
    paperModel(groups, { ...sheet.values, level: "" }, template.language).career,
    "战士 / 法师 Lv.2",
  );
  assert.deepEqual(
    paperPages(groups, { skillTotals: "重查" }).map((p) => [p.title, p.invalid]),
    [
      ["主要", false],
      ["特性", true],
    ],
  );
});

test("跨页编辑与纸面预览复用同一草稿，冲突后仅保留仍有权限的副职行并按版本提交", () => {
  const values = {
    ...sheet.values,
    level: 8,
    multiclass: [{ id: "row1", classId: "mage", level: 3 }],
  };
  const incoming = {
    ...sheet,
    version: 4,
    editable: ["multiclass"],
    values: { ...sheet.values, level: 9 },
  };
  const result = reconcileIncomingSheet(
    sheet,
    incoming,
    kind,
    sheet.name,
    values,
    template.language,
  );
  assert.equal(result.action, "conflict");
  if (result.action !== "conflict") return;
  const props = {
    name: sheet.name,
    edition: "2014",
    language: template.language,
    values: result.draftValues,
    groups,
    actions: kind.actions,
    dirty: true,
    errors: {},
    locked: false,
    runningAction: null,
    onAction: () => {},
    renderField: (f: SheetField) => createElement("input", { key: f.id, name: f.id }),
    topId: "test",
  };
  const html = (editing: boolean) =>
    renderToStaticMarkup(createElement(PaperCard, { ...props, editing }));
  assert.match(html(true), /name="multiclass"/);
  assert.match(html(false), /战士 Lv\.6 \/ 法师 Lv\.3/);
  assert.match(html(false), /2014/);
  assert.match(html(false), /未保存的草稿/);
  assert.deepEqual(
    buildSheetPatch(result.base, kind, result.draftName, result.draftValues, template.language)
      .payload,
    { version: 3, values: { multiclass: values.multiclass } },
  );
});
