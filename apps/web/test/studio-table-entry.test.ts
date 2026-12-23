import assert from "node:assert/strict";
import test from "node:test";
import { createTable, prepareTableCreation } from "../src/platform/api";

const table = { module: "example", title: "牢房" };
const first = "18309ac1-7f89-44ef-a382-f913f39e2114";
const second = "4c152983-4017-426f-aeec-26207343e852";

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
