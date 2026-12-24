import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { setToken } from "../src/api";
import { parseLog, readLog, type AdventureLog } from "../src/platform/dungeon/overview/api";
import { Journal } from "../src/platform/dungeon/overview/Journal";

const empty: AdventureLog = {
  adventures: 0,
  lives: 0,
  battles: 0,
  dungeons: 0,
  active: 0,
  completed: 0,
  limited: false,
  recent: [],
};
const table = {
  id: crypto.randomUUID(),
  title: "星火之路",
  edition: "2024",
  status: "active",
  host: false,
  updatedAt: "2026-12-11T01:23:45.000Z",
} as const;
const log: AdventureLog = {
  adventures: 7,
  lives: 4,
  battles: 12,
  dungeons: 2,
  active: 1,
  completed: 6,
  limited: true,
  recent: [
    { ...table, id: crypto.randomUUID(), title: "<古塔>", status: "ended", edition: "" },
    {
      ...table,
      id: crypto.randomUUID(),
      title: "远山",
      status: "recruiting",
      edition: "2014",
      host: true,
    },
    table,
  ],
};

function login(t: TestContext) {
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
  setToken("one");
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
}

test("只读当前账号的模块总览，不缓存、不带用户参数，也不保留额外字段", async (t) => {
  login(t);
  const signal = new AbortController().signal;
  const mock = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      data: {
        ...log,
        otherUser: "x",
        recent: log.recent.map((item) => ({ ...item, notes: "主持笔记" })),
      },
    }),
  );
  assert.deepEqual(await readLog("dnd5e", signal), log);
  const [url, init] = mock.mock.calls[0].arguments;
  assert.ok(init);
  assert.equal(url, "/api/v1/dnd5e/overview");
  assert.equal(init.method ?? "GET", "GET");
  assert.equal(init.cache, "no-store");
  assert.equal(init.signal, signal);
  assert.equal(new Headers(init.headers).get("Authorization"), "Bearer one");
  await assert.rejects(readLog("../other", signal), /模块/);
  setToken(null);
  await assert.rejects(readLog("dnd5e", signal), /登录/);
  assert.equal(mock.mock.callCount(), 1);
});

test("切换账号、取消加载时丢弃迟到响应，旧服失败不伪造零统计", async (t) => {
  login(t);
  const controller = new AbortController();
  const mock = t.mock.method(globalThis, "fetch", async () => {
    setToken("two");
    return Response.json({ data: log });
  });
  await assert.rejects(readLog("dnd5e", controller.signal), /登录/);
  mock.mock.mockImplementation(async () => {
    controller.abort();
    return Response.json({ data: log });
  });
  await assert.rejects(readLog("dnd5e", controller.signal), { name: "AbortError" });
  mock.mock.mockImplementation(async () => Response.json({}, { status: 404 }));
  await assert.rejects(readLog("dnd5e", new AbortController().signal), { status: 404 });
});

test("须完整校验计数、拆分与最近桌，允许无版本的旧桌", () => {
  assert.deepEqual(parseLog(empty), empty);
  assert.deepEqual(parseLog(log), log);
  for (const bad of [
    null,
    {},
    { ...log, battles: -1 },
    { ...log, lives: 1.1 },
    { ...log, adventures: 8 },
    { ...log, limited: 1 },
    { ...log, dungeons: Number.MAX_SAFE_INTEGER + 1 },
    { ...log, active: "1" },
    { ...log, recent: [table, table] },
    { ...log, recent: Array.from({ length: 7 }, () => ({ ...table, id: crypto.randomUUID() })) },
    ...[
      { id: "../x" },
      { host: 1 },
      { title: " " },
      { edition: "2025" },
      { status: "hidden" },
      { updatedAt: "?" },
    ].map((fields) => ({ ...log, recent: [{ ...table, ...fields }] })),
  ])
    assert.throws(() => parseLog(bad), /冒险记录/);
});

function render(log: AdventureLog, canLaunch: boolean) {
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(Journal, {
        log,
        moduleId: "dnd5e",
        name: "小白",
        sheets: true,
        canLaunch,
        refresh: () => {},
      }),
    ),
  );
}

test("四项真实统计、历史说明与继续链接指向最近进行中的桌，不误选招募或完结桌", () => {
  const html = render(log, true);
  for (const [label, value] of [
    ["经历过的探险", 7],
    ["扮演过几种人生", 4],
    ["经历了多少战斗", 12],
    ["建立了几个地牢", 2],
  ])
    assert.ok(html.includes(`<dt>${label}</dt><dd><strong>${value}</strong>`));
  assert.match(html, /记录不完整/);
  assert.match(html, /主持 · 2014 版/);
  assert.match(html, /玩家 · 未标注版本/);
  assert.match(html, /&lt;古塔&gt;/);
  assert.ok(
    html.includes(`href="/workspace/tables/${table.id}"`) &&
      html.split("</header>")[0].includes(table.id),
  );
  assert.match(html, /继续冒险：星火之路/);
  assert.match(html, /dnd5e\/tables\?create=1/);
});

test("新账号说明如何开始；没有开桌权限时只给出找桌与角色入口", () => {
  const html = render(empty, false);
  assert.match(html, /还没有在桌记录/);
  assert.match(html, /寻找冒险/);
  assert.match(html, /dnd5e\/sheets/);
  assert.doesNotMatch(html, /继续冒险|create=1|记录不完整/);
});
