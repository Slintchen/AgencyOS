import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError, setToken } from "../src/api";
import { noRelease, type ReleaseChoice } from "../src/platform/ReleasePicker";
import { launchUrl } from "../src/platform/versions";
import {
  investigationPrefill,
  launchFailure,
  prepareInvestigation,
  StudioLaunch,
} from "../src/coc7/StudioLaunch";

const fields = {
  title: "公开招募",
  summary: "介绍",
  keeperNotes: "私密备注",
  password: "test-password",
  capacity: 5,
};
const selected = { mode: "selected", id: crypto.randomUUID() } as const;
const expired = { mode: "expired", id: "" } as const;

function render(choice: ReleaseChoice, supported = true, catalog = true) {
  return renderToStaticMarkup(
    createElement(StudioLaunch, {
      choice,
      supported,
      catalog,
      busy: false,
      loading: false,
      refresh: () => {},
      choose: () => {},
    }),
  );
}

test("不绑定时无需工作室；普通表单默认收起，不请求历史也不改动旧客户端请求", () => {
  assert.deepEqual(investigationPrefill(null), noRelease);
  assert.equal(render(noRelease, false), "");
  const plain = render(noRelease);
  assert.match(plain, /工作室剧本（选填）/);
  assert.doesNotMatch(plain, /new-table-edition|发布号|<select|<input|<details[^>]* open/);
  const { operation } = prepareInvestigation(fields, selected, true, true);
  for (const supported of [false, true]) {
    assert.deepEqual(prepareInvestigation(fields, noRelease, supported, true, operation), {
      body: fields,
      operation: undefined,
    });
    assert.throws(
      () => prepareInvestigation(fields, noRelease, supported, false, operation),
      /权限/,
    );
  }
});

test("工作室交接仅消费一次；超时、换账号、无效交接要求用户重新选版", (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
  t.after(() => {
    setToken(null);
    if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  setToken("kp-a");
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const start = () =>
    new URL(launchUrl("coc7", selected.id, "module"), "https://studio.test").searchParams.get(
      "handoff",
    );
  const first = start();
  assert.deepEqual(investigationPrefill(first), selected);
  assert.deepEqual(investigationPrefill(first), expired);
  const stale = start();
  now += 5 * 60_000;
  assert.deepEqual(investigationPrefill(stale), expired);
  const former = start();
  setToken("kp-b");
  for (const value of [former, "", "bad", crypto.randomUUID()])
    assert.deepEqual(investigationPrefill(value), expired);
});

test("交接或手填失效、能力缺失时拒绝降级；未加载到旧版时保留最初的发布号", () => {
  const prefilled = render(selected);
  assert.match(prefilled, /<details[^>]* open/);
  assert.ok(prefilled.includes(selected.id));
  assert.doesNotMatch(prefilled, /公开招募|私密备注|test-password/);
  const unsupported = render(selected, false);
  assert.match(unsupported, /不支持工作室选版/);
  assert.match(unsupported, /改开普通桌/);
  assert.match(unsupported, /重试读取/);
  assert.ok(!unsupported.includes(selected.id));
  for (const catalog of [true, false]) {
    assert.match(render(expired, true, catalog), /工作室选版已失效/);
    assert.match(render(expired, true, catalog), /改开普通桌/);
  }
  assert.throws(() => prepareInvestigation(fields, selected, false, true), /不可用/);
  assert.throws(() => prepareInvestigation(fields, expired, true, true), /不可用/);
  for (const id of ["", " ", "bad", selected.id + "0"])
    assert.throws(
      () => prepareInvestigation(fields, { mode: "manual", id }, true, true),
      /完整的发布号/,
    );
});

test("仅原请求可在最后一项授权消耗后恢复；换版、改招募或改密码必须发起新操作", () => {
  const first = prepareInvestigation(fields, selected, true, true);
  const operation = first.operation!;
  assert.match(operation.id, /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/);
  assert.deepEqual(first.body, {
    ...fields,
    scenarioReleaseId: selected.id,
    operationId: operation.id,
  });
  const manual: ReleaseChoice = { mode: "manual", id: `  ${selected.id.toUpperCase()} ` };
  for (const choice of [manual, selected]) {
    assert.deepEqual(prepareInvestigation({ ...fields }, choice, true, false, operation), first);
    assert.throws(() => prepareInvestigation(fields, choice, true, false), /权限/);
  }
  for (const [request, choice] of [
    [fields, { ...selected, id: crypto.randomUUID() }],
    [{ ...fields, password: "changed" }, selected],
    [{ ...fields, capacity: 4 }, selected],
    [{ ...fields, keeperNotes: "changed" }, selected],
    [{ ...fields, title: "另一桌" }, selected],
  ] as const) {
    assert.notEqual(
      prepareInvestigation(request, choice, true, true, operation).operation?.id,
      operation.id,
    );
    assert.throws(() => prepareInvestigation(request, choice, true, false, operation), /权限/);
  }
  assert.notEqual(prepareInvestigation(fields, selected, true, true).operation?.id, operation.id);
});

test("未收到响应或并发处理中引导原样重试，不把操作冲突或版本拒绝当作成功", () => {
  for (const error of [
    new ApiError("connection", 0),
    new ApiError("network", 502),
    new ApiError("busy", 409, "COC_BUSY"),
  ])
    assert.match(launchFailure(error), /保持表单不变/);
  assert.match(launchFailure(new ApiError("conflict", 409, "COC_OPERATION_CONFLICT")), /先核对/);
  assert.match(launchFailure(new ApiError("missing", 404, "STUDIO_NOT_FOUND")), /重新选择/);
  assert.equal(launchFailure(new ApiError("无开桌权限", 403, "COC_KEEPER")), "无开桌权限");
});
