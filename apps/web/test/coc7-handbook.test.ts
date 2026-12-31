import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { sessionGeneration, setToken } from "../src/api";
import { HandbookPages } from "../src/coc7/HostHandbook";
import { handbookView } from "../src/coc7/handbookView";
import { StudioChapter, createStudioChapterPoll } from "../src/coc7/StudioChapter";

const tableId = crypto.randomUUID();
const cell = { id: crypto.randomUUID(), title: "牢房醒来", text: "潮水没过脚踝。" };
const tower = { id: crypto.randomUUID(), title: "灯塔来信", text: "海面上出现一点灯光。" };
const door = { id: "key", kind: "线索", name: "铜钥匙", detail: "刻着数字。" };
const map = { id: "map", kind: "地图", name: "灯塔平面图", detail: "向北。" };
const target = { version: 4, chapterId: tower.id };
const release = {
  id: "DROP-RELEASE",
  module: "coc7",
  revision: 1,
  title: "雾港",
  outline: "DROP-OUTLINE",
  chapters: [
    {
      ...cell,
      text: "DROP-CACHED",
      hostNotes: "看守在说谎。",
      resources: ["guard", "key"],
      blocks: [
        { id: "DROP-BLOCK", kind: "分支选择", text: "去灯塔", target: tower.id },
        { id: "aside", kind: "演出提示", text: "DROP-RAW" },
      ],
    },
    { ...tower, hostNotes: "塔里无人。", resources: ["map", "key"], publicResources: ["map"] },
  ],
  library: [
    door,
    { id: "guard", kind: "人物", name: "看守", detail: "私密人物说明" },
    { ...map, setup: { scenes: [], events: [], slots: [], secret: "DROP-MAP" } },
    { id: "unused", kind: "线索", name: "DROP-UNBOUND", detail: "" },
  ],
};
const progress = { release, version: 4, chapter: { ...cell, resources: [door] } };
const advanced = { release, version: 5, chapter: { ...tower, resources: [map] } };
const result = (data: unknown = progress) => Response.json({ data });

test("主持手册只保留预览所需字段；当前章只认服务端公开投影，公开资源逐章变化", () => {
  const book = handbookView(progress);
  assert.doesNotMatch(JSON.stringify(book), /DROP-|setup|blocks|library|release/);
  assert.equal(book.current.text, cell.text);
  assert.deepEqual(book.current.branches, [{ text: "去灯塔", target: tower.id }]);
  assert.deepEqual(book.current.resources, [door]);
  assert.equal(book.current.secrets[0].name, "看守");
  assert.equal(book.chapters[1].resources[0].name, "灯塔平面图");
  assert.deepEqual(book.chapters[1].secrets, [door]);
  for (const bad of [
    undefined,
    { ...release, module: "other" },
    { ...release, chapters: [release.chapters[0]] },
    { ...release, chapters: [...release.chapters, release.chapters[1]] },
    { ...release, library: release.library.filter(({ id }) => id !== "map") },
  ])
    assert.throws(() => handbookView({ ...progress, release: bad }));
});

test("当前章、任意预览、确认、封存与过期选择相互隔离，试走分支不会写入", () => {
  const book = handbookView(progress);
  function render(selection?: ComponentProps<typeof HandbookPages>["selection"], active = true) {
    return renderToStaticMarkup(
      createElement(HandbookPages, {
        book,
        active,
        selection,
        change: () => assert.fail("预览不能提交"),
        select: () => {},
        children: "当前操作区",
      }),
    );
  }
  const live = render();
  assert.match(live, /正文<\/button>.*主持笔记<\/button>.*本章操作<\/button>/s);
  assert.match(
    live,
    /r1 · 当前章节：牢房醒来.*下一章.*看守在说谎。.*预览分支：去灯塔.*当前操作区/s,
  );
  assert.doesNotMatch(live, /塔里无人|切换到此章|确认切章/);
  const peek = render({ ...target, confirming: false });
  assert.match(peek, /仅预览：灯塔来信.*灯塔平面图.*切换到此章.*塔里无人。.*铜钥匙/s);
  assert.doesNotMatch(peek, /本章操作|当前操作区|看守|确认切章/);
  const confirm = render({ ...target, confirming: true });
  assert.match(
    confirm,
    /从「牢房醒来」切换到「灯塔来信」.*不会自动朗读、换图或发放线索.*确认切章.*取消/s,
  );
  assert.doesNotMatch(confirm, /当前操作区/);
  const closed = render({ ...target, confirming: true }, false);
  assert.match(closed, /调查已封存 · 只读/);
  assert.doesNotMatch(closed, /本章操作|确认切章|切换到此章|当前操作区/);
  const stale = render({ ...target, version: 2, confirming: true });
  assert.match(stale, /进度已变化.*当前操作区/s);
  assert.doesNotMatch(stale, /确认切章|塔里无人/);
});

test("新能力只替换 KP 入口，玩家、旧服、无绑定、未开场及旁观分别降级", () => {
  const scenario = { id: tableId, hasScenario: true, status: "active" as const };
  const render = (overrides: Partial<ComponentProps<typeof StudioChapter>>) =>
    renderToStaticMarkup(
      createElement(StudioChapter, {
        scenario,
        keeper: true,
        participant: false,
        available: true,
        handbook: true,
        session: sessionGeneration(),
        ...overrides,
      }),
    );
  assert.match(render({}), /<summary>主持手册<\/summary>/);
  assert.match(render({ expanded: true }), /<details[^>]* open=""><summary>主持手册/);
  assert.equal(render({ expanded: true, keeper: false }), "");
  assert.match(render({ keeper: false, participant: true }), /<summary>本章见闻<\/summary>/);
  assert.match(render({ handbook: false }), /<summary>当前章节<\/summary>/);
  assert.equal(render({ keeper: false }), "");
  assert.equal(render({ scenario: { ...scenario, hasScenario: false } }), "");
  assert.equal(render({ scenario: { ...scenario, status: "recruiting" } }), "");
});

type Poll = ReturnType<typeof createStudioChapterPoll>;
type State = Parameters<Parameters<Poll>[0]>[0];
function fixture(
  t: TestContext,
  reply: (init: RequestInit, index: number) => Response | Promise<Response>,
) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => "keeper", setItem() {}, removeItem() {} },
  });
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const browser = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  const page = Object.assign(new EventTarget(), { hidden: false });
  Object.assign(globalThis, { window: browser, document: page });
  const readers: Array<() => void> = [];
  t.after(() => {
    for (const stop of readers) stop();
    if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  const methods: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, `/api/v1/tables/${tableId}/scenario`);
    assert.equal(init.cache, "no-store");
    methods.push(init.method ?? "GET");
    return reply(init, methods.length);
  });
  const reader = {
    tableId,
    session: sessionGeneration(),
    keeper: true,
    active: true,
    handbook: true,
  };
  async function open(changes: Partial<Parameters<typeof createStudioChapterPoll>[0]> = {}) {
    const states: State[] = [];
    const stop = createStudioChapterPoll({ ...reader, ...changes })((state) => states.push(state));
    readers.push(stop);
    await setImmediate();
    return { stop, latest: () => states.at(-1) };
  }
  async function tick(ms: number) {
    t.mock.timers.tick(ms);
    await setImmediate();
  }
  return { open, methods, tick, browser, page };
}

test("关窗时手册已回到主页面，旧窗口迟到的隐藏事件不清空预览", async (t) => {
  const { open, methods, page } = fixture(t, () => result());
  const child = Object.assign(new EventTarget(), { hidden: false });
  let owner = child;
  const { stop, latest } = await open({ owner: () => owner });
  const before = latest();
  assert.ok(before);
  // pagehide moves the DOM before React's effect can transfer the listener.
  owner = page;
  child.hidden = true;
  child.dispatchEvent(new Event("visibilitychange"));
  stop.followWindow();
  assert.ok(latest());
  assert.equal(latest(), before);
  assert.deepEqual(methods, ["GET"]);
});

test("弹出手册只跟随所在窗口；最小化后收回会重新读取，不重放操作", async (t) => {
  const { open, methods, tick, page } = fixture(t, () => result());
  const child = Object.assign(new EventTarget(), { hidden: false });
  let owner = page;
  const { stop, latest } = await open({ owner: () => owner });
  owner = child;
  stop.followWindow();
  page.hidden = true;
  page.dispatchEvent(new Event("visibilitychange"));
  assert.ok(latest());
  child.hidden = true;
  child.dispatchEvent(new Event("visibilitychange"));
  assert.equal(latest(), undefined);
  await stop.change(target);
  page.hidden = false;
  owner = page;
  stop.followWindow();
  await tick(0);
  assert.ok(latest());
  child.dispatchEvent(new Event("visibilitychange"));
  assert.ok(latest());
  assert.deepEqual(methods, ["GET", "GET"]);
});

test("玩家即使收到带 release 的响应也只留公开投影；旧页面、玩家和已封存桌不能切章", async (t) => {
  const { open, methods } = fixture(t, () => result());
  for (const role of [{ keeper: false }, { handbook: false }, { active: false }]) {
    const { stop, latest } = await open(role);
    if (role.keeper === false)
      assert.deepEqual(latest(), { title: cell.title, text: cell.text, resources: [door] });
    if (role.handbook === false) assert.doesNotMatch(JSON.stringify(latest()), /灯塔|私密人物说明/);
    await stop.change(target);
    stop();
  }
  assert.deepEqual(methods, ["GET", "GET", "GET"]);
});

test("切章只发一次 version 和章节目标；旧 GET 迟到不覆盖结果，回章须用新进度版", async (t) => {
  let finish!: (response: Response) => void;
  const bodies: unknown[] = [];
  const { open, methods, tick } = fixture(t, ({ body }, index) => {
    if (index === 2)
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    if (body) bodies.push(JSON.parse(String(body)));
    return result(index === 3 ? advanced : index === 4 ? { ...progress, version: 6 } : progress);
  });
  const { stop, latest } = await open();
  await stop.change({ ...target, chapterId: cell.id });
  await stop.change({ ...target, chapterId: "foreign" });
  await stop.change({ ...target, version: 1 });
  await tick(10_000);
  await Promise.all([stop.change(target), stop.change(target)]);
  finish(result());
  await setImmediate();
  assert.match(JSON.stringify(latest()), /"version":5/);
  await stop.change({ chapterId: cell.id, version: 5 });
  await stop.change(target);
  assert.deepEqual(methods, ["GET", "GET", "PATCH", "PATCH"]);
  assert.deepEqual(bodies, [target, { chapterId: cell.id, version: 5 }]);
});

for (const failure of ["冲突", "丢响应", "错误回执"]) {
  test(`切章${failure}只重读，重连和下次轮询不自动覆盖`, async (t) => {
    const { open, methods, tick, browser } = fixture(t, ({ method }, index) => {
      if (method !== "PATCH") return result(index === 1 ? progress : advanced);
      if (failure === "冲突")
        return Response.json({ error: { code: "STUDIO_PROGRESS" } }, { status: 409 });
      if (failure === "丢响应") throw Error("lost");
      return result(progress);
    });
    const { stop, latest } = await open();
    await stop.change(target);
    await setImmediate();
    assert.deepEqual(methods, ["GET", "PATCH", "GET"]);
    const reading = latest();
    assert.ok(reading && "book" in reading);
    assert.equal(reading.book?.current.id, tower.id);
    assert.match(reading.notice ?? "", failure === "冲突" ? /重新选择并确认/ : /未自动重试/);
    browser.dispatchEvent(new Event("online"));
    await tick(0);
    await tick(10_000);
    assert.deepEqual(methods, ["GET", "PATCH", "GET", "GET", "GET"]);
  });
}

test("切章 429 遵守 Retry-After，到期仅重读", async (t) => {
  const { open, methods, tick } = fixture(t, ({ method }) =>
    method === "PATCH"
      ? new Response(null, { status: 429, headers: { "Retry-After": "30" } })
      : result(),
  );
  const { stop } = await open();
  await stop.change(target);
  stop.refresh();
  await tick(29_999);
  assert.deepEqual(methods, ["GET", "PATCH"]);
  await tick(1);
  assert.deepEqual(methods, ["GET", "PATCH", "GET"]);
});

test("换号清空主持手册并丢弃迟到的 PATCH，旧操作不能重读或提交", async (t) => {
  const { open, methods, tick } = fixture(t, ({ method }) => {
    if (method !== "PATCH") return result();
    setToken("new-player");
    return result(advanced);
  });
  const { stop, latest } = await open();
  await stop.change(target);
  await stop.change(target);
  stop.refresh();
  await tick(60_000);
  assert.equal(latest(), undefined);
  assert.deepEqual(methods, ["GET", "PATCH"]);
});
