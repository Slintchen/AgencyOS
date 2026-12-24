import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTable, prepareTableCreation } from "../src/platform/api";
import { ReleaseField } from "../src/platform/ReleasePicker";

const table = { module: "example", title: "牢房" };
const first = "18309ac1-7f89-44ef-a382-f913f39e2114";
const second = "4c152983-4017-426f-aeec-26207343e852";

const draft = { module: table.module, draftId: "e3bbcd28-1f26-49af-926e-f5254f731868" };
const catalog = {
  items: [
    { ...draft, id: second, title: "新版", revision: 2, firstChapterTitle: "门外" },
    { ...draft, id: first, title: "旧版", revision: 1, firstChapterTitle: "牢房" },
  ],
  loading: false,
  error: false,
  loadMore: () => {},
};

test("开桌按发布时的标题、修订和首章呈现同稿多版，默认不绑定，仍能加载更早版本", () => {
  const html = renderToStaticMarkup(
    createElement(ReleaseField, {
      choice: { mode: "none", id: "" },
      choose: () => {},
      disabled: false,
      catalog: { ...catalog, nextBefore: first },
    }),
  );
  assert.match(html, /私有剧本（选填）/);
  assert.match(html, /<option[^>]*selected[^>]*>不绑定剧本/);
  assert.match(html, new RegExp(`value="${second}"[^>]*>新版 · r2 · 首章：门外`));
  assert.match(html, new RegExp(`value="${first}"[^>]*>旧版 · r1 · 首章：牢房`));
  assert.match(html, /手填发布号/);
  assert.match(html, /<button type="button"[^>]*>加载更早版本/);
  assert.doesNotMatch(html, new RegExp(draft.draftId));
});

test("工作室预选的旧版不在第一页或读取失败时仍展示该发布号，不误选新版本或普通桌", () => {
  const html = renderToStaticMarkup(
    createElement(ReleaseField, {
      choice: { mode: "selected", id: first },
      choose: () => {},
      disabled: false,
      catalog: { ...catalog, items: [catalog.items[0]], error: true },
    }),
  );
  assert.match(html, new RegExp(`<option value="${first}"[^>]*selected[^>]*>工作室所选版本`));
  assert.match(html, new RegExp(`发布号：${first}`));
  assert.match(html, /重试读取/);
  assert.doesNotMatch(html, /selected[^>]*>不绑定剧本|selected[^>]*>新版/);
});

test("工作室转交失效时不显示已选普通桌，要求重新选择或明确改开普通桌", () => {
  const html = renderToStaticMarkup(
    createElement(ReleaseField, {
      choice: { mode: "expired", id: "" },
      choose: () => {},
      disabled: false,
      catalog,
    }),
  );
  assert.match(html, /role="alert"[^>]*>工作室选版已失效/);
  assert.match(html, /<option[^>]*selected[^>]*>请重新选择/);
  assert.doesNotMatch(html, /selected[^>]*>不绑定剧本/);
  assert.match(html, /<button type="button"[^>]*>改开普通桌/);
});

test("不支持版本目录时保留可留空的发布号输入，工作室有效预填仍可核对", () => {
  const html = renderToStaticMarkup(
    createElement(ReleaseField, {
      choice: { mode: "selected", id: first },
      choose: () => {},
      disabled: false,
    }),
  );
  assert.match(html, /私有剧本发布号（选填）/);
  assert.match(html, new RegExp(`<input[^>]*value="${first}"`));
  assert.match(html, /留空不绑定/);
  assert.doesNotMatch(html, /<select|<input[^>]*required|加载更早版本/);
});

test("已选择手填发布号时必须填入版本，留空需明确切回不绑定剧本", () => {
  const html = renderToStaticMarkup(
    createElement(ReleaseField, {
      choice: { mode: "manual", id: "" },
      choose: () => {},
      disabled: false,
      catalog,
    }),
  );
  assert.match(html, /selected[^>]*>手填发布号/);
  assert.match(html, /<input[^>]*required/);
  assert.match(html, /开普通桌请选择「不绑定剧本」/);
});

test("粘贴发布号会去掉首尾空白；重试同一请求复用操作号，换版、清空、重新开桌都用新号", () => {
  const bound = { ...table, scenarioReleaseId: first };
  const { operation, request } = prepareTableCreation(
    { ...table, scenarioReleaseId: `  ${first.toUpperCase()}\n` },
    null,
    100,
  );
  assert.equal(request.scenarioReleaseId, first);
  assert.equal(request.operationId, operation.id);
  assert.equal(prepareTableCreation(bound, operation, 100).request.operationId, operation.id);
  for (const changed of [
    { ...bound, scenarioReleaseId: second },
    { ...bound, scenarioReleaseId: "  " },
    { ...bound, password: "demo" },
    { ...bound, diceBotId: second },
  ]) {
    assert.notEqual(
      prepareTableCreation(changed, operation, 100).request.operationId,
      operation.id,
    );
  }
  assert.notEqual(prepareTableCreation(bound, operation, 20).request.operationId, operation.id);
  assert.notEqual(prepareTableCreation(bound, null, 100).request.operationId, operation.id);
});

test("非空输入必须是完整发布号，不截短或静默改成普通开桌", () => {
  for (const scenarioReleaseId of [
    "草稿 1",
    first.slice(1),
    `${first}x`,
    first + second,
    `?id=${first}`,
  ]) {
    assert.throws(() => prepareTableCreation({ ...table, scenarioReleaseId }, null), /发布号/);
  }
});

test("开桌仅在绑定时发送发布号；密码、骰娘与操作号保留，不发送本地重试键或默认骰面", async (t) => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => null },
  });
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, "sessionStorage", storage);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  const calls: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push([url, init.method, JSON.parse(String(init.body))]);
    return Response.json({ data: { id: "test-table" } });
  });

  const ordinary = prepareTableCreation({ ...table, scenarioReleaseId: "  " }, null, 100);
  await createTable(ordinary.request);
  const input = { ...table, scenarioReleaseId: first, password: "demo", diceBotId: second };
  const bound = prepareTableCreation(input, null);
  await createTable(bound.request);
  assert.deepEqual(calls, [
    ["/api/v1/tables", "POST", { ...table, operationId: ordinary.operation.id }],
    ["/api/v1/tables", "POST", { ...input, operationId: bound.operation.id }],
  ]);
});
