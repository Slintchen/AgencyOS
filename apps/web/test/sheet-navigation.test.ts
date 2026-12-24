import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Sheet, SheetField, SheetTemplate } from "../src/platform/types";
import { SheetNavigation } from "../src/platform/sheets/SheetNavigation";

// Node's test runner has no Vite CSS loader. Render the real sheet, ignoring styles only.
register(
  "data:text/javascript," +
    encodeURIComponent(`export function load(url, context, next) {
      return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context);
    }`),
);
const { SheetRenderer } = await import("../src/platform/sheets/SheetRenderer");

const field = (id: string): SheetField => ({
  id,
  label: { en: id },
  type: "integer",
  hint: null,
  computed: false,
  see: "table",
  edit: "owner",
  min: null,
  max: null,
  maxLength: null,
  multiline: false,
  options: null,
  maxItems: null,
  item: null,
  default: 0,
});
const groups = Array.from({ length: 15 }, (_, i) => ({
  id: `g${i}`,
  label: { en: `group ${i}`, zh: `分组${i}` },
  hint: null,
  fields: Array.from({ length: 10 }, (_, j) => field(`f${i}_${j}`)),
}));
const template: SheetTemplate = {
  language: "en",
  format: 1,
  kinds: [
    {
      id: "any",
      label: { en: "Character" },
      hint: null,
      seat: "optional",
      limit: 1,
      groups,
      actions: [
        {
          id: "act",
          label: { en: "Act" },
          group: "g14",
          list: null,
          activeOnly: true,
          hint: null,
          run: "owner",
          params: [],
        },
      ],
    },
  ],
};

function render(visibleCount: number, overrides: Partial<Sheet> = {}, model = template) {
  const values = Object.fromEntries(
    groups.slice(0, visibleCount).flatMap((g) => g.fields.map((f) => [f.id, 0])),
  );
  const sheet: Sheet = {
    id: "test",
    module: "other",
    kind: "any",
    name: "Example",
    version: 1,
    createdAt: "",
    updatedAt: "",
    owner: { id: "player", displayName: "Player" },
    access: { owner: true, host: false, secrets: false },
    values,
    editable: [],
    tables: [],
    ...overrides,
  };
  return renderToStaticMarkup(
    createElement(SheetRenderer, { sheet, template: model, onSheetUpdated: () => {} }),
  );
}

test("长卡目录按卡面顺序列出本地化分组，每项都能定位到可获焦的标题", () => {
  const html = render(15);
  const entries = Array.from(html.matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g));
  assert.equal(entries.length, 15);
  assert.equal(html.match(/type="number"/g)?.length, 150);
  entries.forEach(([, id, text], i) => {
    assert.equal(text, `${i + 1}. 分组${i}`);
    assert.ok(html.includes(`<h3 id="${id}" tabindex="-1">分组${i}</h3>`));
  });
  assert.match(html, /返回目录/);
  assert.match(html, /回顶/);
});

test("权限收窄后不列出隐藏字段或分组；仅有当前桌允许动作的分组仍能定位", () => {
  const html = render(9, {
    tables: [{ id: "a", title: "Table", status: "active", actions: ["act"] }],
  });
  assert.match(html, /10\. 分组14/);
  assert.doesNotMatch(html, /分组9|分组1[0-3]|f14_/);
  const reduced = render(9);
  assert.doesNotMatch(reduced, /目录|分组14|回顶|p-sheet-long|tabindex="-1"/);
  assert.match(reduced, /<h3>分组8<\/h3>/);
});

test("只读快照保留目录和回顶，不显示保存入口", () => {
  const html = render(10, { snapshot: { tableId: "a", takenAt: "2026-01-01" } });
  assert.match(html, /只读/);
  assert.match(html, /角色卡目录/);
  assert.match(html, /回顶/);
  assert.doesNotMatch(html, /保存|角色卡名称|看结果/);
});

test("长卡的只读计算文本保留完整多行提示，隐藏的计算字段不输出，短卡仍用原控件", () => {
  const model = structuredClone(template);
  const fields = model.kinds[0].groups[0].fields;
  for (const f of fields.slice(0, 2)) {
    f.type = "text";
    f.computed = true;
  }
  const note = "说明".repeat(250) + "\n下一步";
  const values = Object.fromEntries(groups.map((g) => [g.fields[0].id, 0]));
  const view = { values: { ...values, f0_0: note } };
  const html = render(15, view, model);
  assert.ok(html.includes(`<div class="p-input p-sheet-computed">${note}</div>`));
  assert.doesNotMatch(html, /f0_1/);
  const short = render(1, { values: { f0_0: note } }, model);
  assert.match(short, /<input type="text"/);
  assert.doesNotMatch(short, /p-sheet-computed/);
});

test("快捷返回优先指向待保存的草稿，否则可回看本次结果", () => {
  const nav = (canSave: boolean) =>
    renderToStaticMarkup(
      createElement(SheetNavigation, {
        prefix: "card",
        groups: [{ id: "a", label: "A" }],
        canSave,
        hasResult: true,
      }),
    );
  assert.match(nav(true), /去保存/);
  assert.match(nav(false), /看结果/);
  assert.doesNotMatch(nav(false), /去保存/);
});
