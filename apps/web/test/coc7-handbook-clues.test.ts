import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { sessionGeneration, setToken } from "../src/api";
import { HandbookDelivery } from "../src/coc7/HandbookClues";
import {
  cardProblem,
  deliveryFields,
  pinClue,
  watchResources,
  type Clue,
  type ResourceState,
} from "../src/coc7/handbookClueModel";
import type { HandbookActionsProps } from "../src/coc7/handbookView";
import { LIMITS } from "../src/platform/board/model";

const source = {
  id: "key.$",
  kind: "线索" as const,
  name: "铜钥匙",
  detail: "完整说明\n第二行\t含制表符",
};
const keeperClue: Clue = {
  id: crypto.randomUUID(),
  name: source.name,
  detail: source.detail,
  audience: "table",
  createdAt: "2026-01-01T12:00:00Z",
  resourceId: source.id,
};
const a = crypto.randomUUID(),
  b = crypto.randomUUID();
const props = (): HandbookActionsProps => ({
  session: sessionGeneration(),
  tableId: crypto.randomUUID(),
  chapterId: "cell",
  version: 8,
  participants: [
    { userId: a, displayName: "甲" },
    { userId: b, displayName: "乙" },
  ],
  text: "这里是牢房。",
  resources: [source, { ...source, id: "guard", kind: "人物" }],
  refresh: () => {},
});

function signIn(t: TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    },
  });
  setToken("reader");
  t.after(() => {
    setToken(null);
    if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  return props();
}

test("线索默认指定玩家，未确认不能发送；无本章线索或旧会话无发放入口", () => {
  const p = props();
  const render = (other: Partial<HandbookActionsProps> = {}) =>
    renderToStaticMarkup(createElement(HandbookDelivery, { ...p, ...other }));
  const markup = render();
  assert.match(markup, /本章线索/);
  assert.match(markup, /checked=""[^>]*value="private"/);
  assert.match(markup, /全选仍为私密/);
  assert.match(markup, /预览发放/);
  assert.doesNotMatch(markup, /确认发放|完整说明|预览上板|guard/);
  assert.equal(render({ resources: [p.resources[1]] }), "");
  assert.equal(render({ session: p.session - 1 }), "");
});

test("指定一人或多人只送 ID，全选不会变成全桌；陌生人、重复、超限、错类均不发放", () => {
  const p = props();
  for (const recipientIds of [[a], [b, a]])
    assert.deepEqual(deliveryFields(p, source.id, "private", recipientIds), {
      resourceId: source.id,
      audience: "private",
      recipientIds,
    });
  assert.deepEqual(deliveryFields(p, source.id, "table", [b]), {
    resourceId: source.id,
    audience: "table",
  });
  for (const ids of [[], [a, a], [a, crypto.randomUUID()]])
    assert.equal(deliveryFields(p, source.id, "private", ids), undefined);
  for (const resourceId of ["guard", "other"])
    assert.equal(deliveryFields(p, resourceId, "table", []), undefined);
  const participants = Array.from({ length: 31 }, () => ({
    userId: crypto.randomUUID(),
    displayName: "甲",
  }));
  assert.equal(
    deliveryFields(
      { ...p, participants },
      source.id,
      "private",
      participants.map((s) => s.userId),
    ),
    undefined,
  );
});

function clock(t: TestContext) {
  const scope = { ...signIn(t), active: true, keeper: false };
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.UTC(2026, 0, 2) });
  const page = Object.assign(new EventTarget(), { hidden: false });
  const browser = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  Object.assign(globalThis, { document: page, window: browser });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "document");
    Reflect.deleteProperty(globalThis, "window");
  });
  const states: ResourceState[] = [];
  const open = (keeper = false) =>
    watchResources({ ...scope, keeper }, (state) => states.push(state));
  const tick = async (ms: number) => {
    t.mock.timers.tick(ms);
    await setImmediate();
  };
  return { scope, states, open, tick, page, browser };
}

test("已获线索只走独立受限读取，保留跨章快照，响应错位或断线时清空敏感资料", async (t) => {
  const { scope, states, open, tick, browser } = clock(t);
  const { resourceId: _source, ...playerClue } = keeperClue;
  const privateClue = { ...playerClue, id: crypto.randomUUID(), audience: "private" };
  const personal = { clues: [playerClue, { ...privateClue, notes: "不要保留" }] };
  const host = { clues: [keeperClue], npcs: [{ resourceId: "x", npcId: crypto.randomUUID() }] };
  const responses = [personal, host, host, personal];
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: responses.shift() }),
  );
  const player = open();
  await tick(0);
  const [url, init] = fetch.mock.calls[0].arguments as [string, RequestInit];
  assert.equal(url, `/api/v1/coc7/scenarios/${scope.tableId}/studio/resources`);
  assert.equal(init.cache, "no-store");
  assert.equal(init.body, undefined);
  assert.deepEqual(states.at(-1), { clues: [playerClue, privateClue], error: "" });
  player.refresh();
  await tick(500);
  assert.deepEqual(states.at(-1)?.clues, []);
  assert.ok(states.at(-1)?.error);
  player.close();
  const kp = open(true);
  await tick(0);
  assert.deepEqual(states.at(-1), { ...host, error: "" });
  browser.dispatchEvent(new Event("offline"));
  assert.deepEqual(states.at(-1), { clues: [], error: "" });
  browser.dispatchEvent(new Event("online"));
  await tick(500);
  assert.ok(states.at(-1)?.error);
  assert.equal(states.at(-1)?.npcs, undefined);
  kp.close();
});

test("收起、隐藏与换号均作废在途结果，旧重读动作不再访问", async (t) => {
  const { open, page, states, tick } = clock(t);
  const pending: Array<{ signal: AbortSignal; resolve: (value: Response) => void }> = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, { signal }: { signal: AbortSignal }) =>
      new Promise<Response>((resolve) => pending.push({ signal, resolve })),
  );
  const first = open(true);
  first.close();
  assert.ok(pending[0].signal.aborted);
  const second = open(true);
  page.hidden = true;
  page.dispatchEvent(new Event("visibilitychange"));
  assert.ok(pending[1].signal.aborted);
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  await tick(500);
  setToken("new-reader");
  assert.ok(pending[2].signal.aborted);
  for (const item of pending)
    item.resolve(Response.json({ data: { clues: [keeperClue], npcs: [] } }));
  second.refresh();
  await tick(5000);
  assert.equal(pending.length, 3);
  assert.doesNotMatch(JSON.stringify(states), /铜钥匙|完整说明/);
  second.close();
});

test("推送和重试合并，429 等待跨折叠保留，不复用上一视图", async (t) => {
  const { open, tick, states, browser } = clock(t);
  const replies = [
    new Response(null, { status: 429, headers: { "Retry-After": "8" } }),
    new Response(null, { status: 429 }),
  ];
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async () => replies.shift() ?? Response.json({ data: { clues: [] } }),
  );
  const first = open();
  first.refresh();
  first.refresh();
  await tick(0);
  first.close();
  const second = open();
  browser.dispatchEvent(new Event("online"));
  await tick(7999);
  assert.equal(fetch.mock.callCount(), 1);
  assert.match(states.at(-1)!.error, /稍后自动重试/);
  await tick(1);
  second.refresh();
  await tick(39_999);
  assert.equal(fetch.mock.callCount(), 2);
  await tick(1);
  assert.equal(fetch.mock.callCount(), 3);
  assert.deepEqual(states.at(-1), { clues: [], error: "" });
  second.close();
});

test("不能上板的线索不触发任何板或进度请求；超长、控制符不裁剪", async (t) => {
  const p = signIn(t);
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw Error("不应发请求");
  });
  const { signal } = new AbortController();
  for (const changes of [
    { audience: "private" as const },
    { recipientIds: [a] },
    { resourceId: "guard" },
    { resourceId: "other" },
  ])
    await pinClue(p, { ...keeperClue, ...changes }, signal);
  assert.match((await pinClue(p, { ...keeperClue, id: source.id }, signal)).message, /编号/);
  for (const changes of [
    { name: "字".repeat(81) },
    { detail: "🔑".repeat(501) },
    { name: "第一行\n第二行" },
    { detail: "\r\n" },
    { detail: "\u007f" },
  ]) {
    const clue = { ...keeperClue, ...changes };
    const result = await pinClue({ ...p, resources: [{ ...source, ...changes }] }, clue, signal);
    assert.ok(cardProblem(clue));
    assert.equal(result.message, cardProblem(clue));
  }
  assert.equal(cardProblem({ ...keeperClue, detail: "🔑".repeat(500), name: "字".repeat(80) }), "");
  assert.equal(fetch.mock.callCount(), 0);
});

function boardMock(t: TestContext) {
  const p = signIn(t);
  const chapter = { id: p.chapterId, title: "开场", text: p.text };
  const progress = {
    version: p.version,
    chapter,
    release: {
      title: "原稿",
      revision: 1,
      chapters: [{ ...chapter, hostNotes: "不可上板", resources: [source.id] }],
      library: [source],
    },
  };
  const tableId = p.tableId;
  const control = {
    board: { tableId, objects: [] as { id: string }[], deleted: [] as string[] },
    progress: progress as unknown,
    status: "active",
    reply: (): Response =>
      Response.json({
        data: { tableId, objects: [{ id: keeperClue.id, kind: "card" }], rejected: [] },
      }),
  };
  const posts: unknown[] = [];
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push(url);
    if (url === `/api/v1/tables/${tableId}/board`) return Response.json({ data: control.board });
    if (url === `/api/v1/tables/${tableId}/scenario`)
      return Response.json({ data: control.progress });
    if (url === `/api/v1/coc7/scenarios/${tableId}`)
      return Response.json({ data: { id: tableId, status: control.status, hasScenario: true } });
    assert.equal(url, `/api/v1/tables/${tableId}/board/ops`);
    assert.equal(init.method, "POST");
    posts.push(JSON.parse(String(init.body)));
    return control.reply();
  });
  const pin = () => pinClue(p, keeperClue, new AbortController().signal);
  return { control, progress, posts, pin, calls };
}

test("仅对当前章的全桌快照新增一张卡，原样文本、仅使用发放 ID，不带来源和收件人", async (t) => {
  const { pin, posts } = boardMock(t);
  assert.match((await pin()).message, /已添加/);
  assert.deepEqual(posts, [
    {
      ops: [
        {
          op: "put",
          onlyIfAbsent: true,
          object: {
            id: keeperClue.id,
            kind: "card",
            title: source.name,
            body: source.detail,
            x: 0,
            y: 0,
            w: 260,
            h: 180,
            color: "#fef3c7",
          },
        },
      ],
    },
  ]);
});

test("上板前核对当前章、版本、主持和进行中状态；同 ID、限额与陈旧进度一律零写", async (t) => {
  const { control, progress, posts, pin } = boardMock(t);
  control.board.objects = [{ id: keeperClue.id }];
  assert.match((await pin()).message, /未覆盖/);
  control.board.objects = Array(LIMITS.objects).fill({ id: "x" });
  assert.match((await pin()).message, /已满/);
  control.board.objects = [];
  for (control.progress of [
    { ...progress, version: progress.version + 1 },
    { chapter: progress.chapter },
    { ...progress, chapter: { ...progress.chapter, id: "other" } },
    {
      ...progress,
      release: { ...progress.release, chapters: [{ ...progress.chapter, hostNotes: "" }] },
    },
  ])
    assert.equal((await pin()).stale, true);
  control.progress = progress;
  control.status = "completed";
  assert.equal((await pin()).stale, true);
  assert.equal(posts.length, 0);
});

test("HTTP 200 的逐项拒绝不能报成功，也不换成普通 put 或 restore", async (t) => {
  const { control, pin, posts } = boardMock(t);
  for (const [code, expected] of [
    ["BOARD_OBJECT_EXISTS", /未覆盖/],
    ["BOARD_OBJECT_NOT_FOUND", /不会重新添加/],
    ["BOARD_FULL", /已满/],
  ] as const) {
    control.reply = () =>
      Response.json({ data: { objects: [], rejected: [{ code, message: "已满" }] } });
    assert.match((await pin()).message, expected);
  }
  assert.equal(posts.length, 3);
  assert.deepEqual(posts[1], posts[0]);
  assert.deepEqual(posts[2], posts[0]);
});

test("上板回执丢失只读板，不自动重发；查到同编号也不宣称是本次写入", async (t) => {
  const { control, pin, posts, calls } = boardMock(t);
  control.reply = () => {
    control.board.objects = [{ id: keeperClue.id }];
    throw Error("网络断开");
  };
  assert.match((await pin()).message, /同编号.*未重新发送/);
  assert.equal(posts.length, 1);
  assert.equal(calls.filter((url) => url.endsWith("/board")).length, 2);
});

test("板回执缺少明确的空拒绝列表或同编号卡片，不能报成功", async (t) => {
  const { control, pin, posts } = boardMock(t);
  const { tableId } = control.board;
  const card = { id: keeperClue.id, kind: "card" };
  for (const extra of [
    { objects: [card] },
    { rejected: [null], objects: [card] },
    { rejected: [], objects: [{ ...card, kind: "text" }] },
    { rejected: [], objects: [{ ...card, id: crypto.randomUUID() }] },
  ]) {
    control.reply = () => Response.json({ data: { tableId, ...extra } });
    assert.match((await pin()).message, /无法确认/);
  }
  assert.equal(posts.length, 4);
});
