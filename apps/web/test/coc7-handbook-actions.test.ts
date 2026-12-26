import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { sessionGeneration, setToken } from "../src/api";
import {
  HandbookActions,
  narrationProblem,
  npcFields,
  readHandbookNpcs,
} from "../src/coc7/HandbookActions";
import type { HandbookActionsProps } from "../src/coc7/handbookView";
import { createHandbookWriter } from "../src/coc7/handbookWrites";

function keeper(t: TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
  });
  setToken("handbook-keeper");
  t.after(() => {
    setToken(null);
    if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  return {
    tableId: crypto.randomUUID(),
    chapterId: "cell",
    session: sessionGeneration(),
    version: 5,
    store,
  };
}

test("朗读只提交版本、确认和操作号；双击和提交中清除均不能重复发送", async (t) => {
  const scope = keeper(t);
  const messageId = crypto.randomUUID();
  const fetch = t.mock.method(globalThis, "fetch", async (_url: string, _init: RequestInit) =>
    Response.json({ data: { messageId } }),
  );
  const writer = createHandbookWriter(scope, "narrate", () => {});
  const success = t.mock.fn();
  const send = () =>
    writer.send({ text: "不可替换原文", chapterId: "other" }, success, assert.fail);
  const first = send();
  writer.discard();
  await Promise.all([first, send(), writer.send(undefined, success, assert.fail)]);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(success.mock.callCount(), 1);
  assert.deepEqual(success.mock.calls[0].arguments, [{ messageId }]);
  const [path, init] = fetch.mock.calls[0].arguments;
  assert.equal(path, `/api/v1/coc7/scenarios/${scope.tableId}/studio/narrate`);
  assert.ok(init);
  assert.equal(init.method, "POST");
  const body = JSON.parse(String(init.body));
  assert.match(body.operationId, /^[a-f\d-]{36}$/i);
  assert.deepEqual(body, { version: 5, confirm: true, operationId: body.operationId });
  await send();
  assert.notEqual(
    JSON.parse(String(fetch.mock.calls[1].arguments[1]?.body)).operationId,
    body.operationId,
  );
});

test("断线、外送未完成与回执缺失只能手动原样重试；不能换人或篡改版本", async (t) => {
  const scope = keeper(t);
  const clueId = crypto.randomUUID();
  const fields = { resourceId: "$.key", audience: "private", recipientIds: [crypto.randomUUID()] };
  const recipient = fields.recipientIds[0];
  const attempts: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    attempts.push(String(init.body));
    if (attempts.length === 1) throw Error("network");
    if (attempts.length === 2)
      return Response.json({ error: { code: "COC_BUSY", message: "busy" } }, { status: 409 });
    if (attempts.length === 3) return Response.json({ data: { npcId: "wrong-receipt" } });
    return Response.json({ data: { clueId } });
  });
  const changes: boolean[] = [];
  const writer = createHandbookWriter(scope, "clues", (s) => changes.push(s.pending));
  const ok = t.mock.fn();
  await writer.send(fields, ok, assert.fail);
  fields.recipientIds[0] = crypto.randomUUID();
  scope.version++;
  await writer.send(fields, ok, assert.fail);
  assert.equal(attempts.length, 1);
  for (let i = 0; i < 3; i++) {
    assert.equal(changes.at(-1), true);
    await writer.send(undefined, ok, assert.fail);
  }
  assert.equal(changes.at(-1), false);
  assert.equal(attempts.length, 4);
  assert.equal(new Set(attempts).size, 1);
  const body = JSON.parse(attempts[0]);
  assert.deepEqual(body.recipientIds, [recipient]);
  assert.equal(body.version, 5);
  assert.deepEqual(ok.mock.calls[0].arguments, [{ clueId }]);
  assert.deepEqual([...scope.store.values()], ["handbook-keeper"]);
});

test("进度、关联或权限冲突使旧确认失效，复选后换号，冲突错误不回显原稿", async (t) => {
  const scope = keeper(t);
  const operations: string[] = [];
  const responses = [
    [409, "STUDIO_PROGRESS"],
    [409, "COC_STUDIO_NPC_BOUND"],
    [403, "STUDIO_ACCESS"],
  ] as const;
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const [status, code] = responses[operations.length];
    operations.push(JSON.parse(String(init.body)).operationId);
    return Response.json({ error: { code, message: "不得回显" } }, { status });
  });
  const writer = createHandbookWriter(scope, "npcs", (state) => {
    assert.equal(state.pending, false);
    assert.doesNotMatch(state.error, /不得回显/);
  });
  const refresh = t.mock.fn();
  for (const _response of responses) {
    await writer.send(
      { mode: "create", resourceId: "guard", name: "看守" },
      () => assert.fail(),
      refresh,
    );
    await writer.send(undefined, () => assert.fail(), refresh);
  }
  assert.equal(refresh.mock.callCount(), 3);
  assert.equal(new Set(operations).size, 3);
});

test("手册收起、换桌或换号后不处理旧回执，旧操作不能再发", async (t) => {
  const scope = keeper(t);
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: { npcId: crypto.randomUUID() } }),
  );
  for (const end of ["close", "session"]) {
    const updates = t.mock.fn();
    const writer = createHandbookWriter(scope, "npcs", updates);
    const send = () =>
      writer.send(
        { mode: "link", resourceId: "guard", npcId: crypto.randomUUID() },
        () => assert.fail(),
        assert.fail,
      );
    const first = send();
    if (end === "close") writer.close();
    else setToken("other-keeper");
    await first;
    await send();
    assert.equal(updates.mock.callCount(), 1);
  }
  assert.equal(fetch.mock.callCount(), 2);
});

test("手册初始只提供预览和只读人物；无旧身份内容、编辑器或自动操作", () => {
  const props: HandbookActionsProps = {
    tableId: crypto.randomUUID(),
    session: sessionGeneration(),
    chapterId: "cell",
    version: 1,
    text: "窗外有雾。",
    participants: [],
    refresh: assert.fail,
    resources: [
      { id: "guard", kind: "人物", name: "看守", detail: "<秘密>" },
      { id: "map", kind: "地图", name: "牢房", detail: "暗门" },
    ],
  };
  const render = (overrides: Partial<HandbookActionsProps>) =>
    renderToStaticMarkup(createElement(HandbookActions, { ...props, ...overrides }));
  const html = render({});
  assert.match(html, /预览朗读.*人物 · 看守.*&lt;秘密&gt;/s);
  assert.doesNotMatch(html, /确认全桌朗读|确认关联|确认创建|<input|<textarea|暗门|窗外有雾/);
  assert.doesNotMatch(render({ text: "   " }), /预览朗读/);
  assert.equal(render({ session: props.session - 1 }), "");
});

test("本章朗读拒绝空白与超长正文，不截取前 6000 字", () => {
  assert.match(narrationProblem(" \n　\t"), /没有公开正文/);
  assert.equal(narrationProblem("海".repeat(6000)), "");
  assert.match(narrationProblem("海".repeat(6000) + " "), /6000.*不会截断/);
});

test("创建人物不挟带原稿或属性，已有 NPC 只关联本桌目标，不改写伤势", () => {
  const guard = { id: crypto.randomUUID(), name: "老看守", hp: 0, hpMax: 11 };
  const draft = { mode: "create" as const, name: " 看守 ", description: "", detail: "私稿", hp: 9 };
  assert.deepEqual(npcFields("guard", draft, [guard]), {
    mode: "create",
    name: "看守",
    resourceId: "guard",
  });
  assert.equal(npcFields("guard", { ...draft, name: " " }, []), undefined);
  assert.equal(npcFields("guard", { ...draft, name: "甲".repeat(81) }, []), undefined);
  assert.equal(npcFields("guard", { ...draft, description: "乙".repeat(6001) }, []), undefined);
  const link = { mode: "link" as const, npcId: guard.id, name: "不应覆盖", hp: 11 };
  assert.equal(npcFields("guard", link, []), undefined);
  assert.deepEqual(npcFields("guard", link, [guard]), {
    mode: "link",
    npcId: guard.id,
    resourceId: "guard",
  });
  assert.equal(guard.hp, 0);
});

test("本桌名单只保留选择所需资料；旧身份和已关闭的面板不能继续读取", async (t) => {
  const scope = keeper(t);
  const controller = new AbortController();
  const guard = { id: crypto.randomUUID(), name: "看守", hp: 0, hpMax: 11 };
  const fetch = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, `/api/v1/coc7/scenarios/${scope.tableId}/npcs`);
    assert.equal(init.cache, "no-store");
    return Response.json({
      data: [
        { ...guard, notes: "旁白之外的秘密", scenarioId: scope.tableId },
        { ...guard, scenarioId: "another-table" },
      ],
    });
  });
  const read = () => readHandbookNpcs(scope, controller.signal);
  assert.deepEqual(await read(), [guard]);
  const old = read();
  setToken("another-account");
  assert.equal(await old, undefined);
  assert.equal(await read(), undefined);
  controller.abort();
  assert.equal(
    await readHandbookNpcs({ ...scope, session: sessionGeneration() }, controller.signal),
    undefined,
  );
  assert.equal(fetch.mock.callCount(), 2);
});
