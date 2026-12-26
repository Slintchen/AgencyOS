import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { post, sessionGeneration, setToken } from "../src/api";
import {
  ChapterReading,
  createStudioChapterPoll,
  readStudioChapter,
  StudioChapter,
} from "../src/coc7/StudioChapter";

const tableId = crypto.randomUUID();
const scenario = { id: tableId, hasScenario: true, status: "active" as const };
const clue = { id: "key", kind: "线索", name: "铜钥匙", detail: "刻着 7。" };
const chapter = { id: "cell", title: "牢房醒来", text: "窗外有雾。" };
const progress = {
  version: 4,
  chapter: {
    ...chapter,
    resources: [{ ...clue, setup: "隐藏地图" }],
    hostNotes: "不可信备注",
    target: "分支目标",
  },
  release: {
    title: "雾港来信",
    revision: 1,
    id: "私有发布号",
    chapters: [
      { id: "next", title: "后续章节", hostNotes: "后续秘密" },
      { ...chapter, hostNotes: "暗门在左。", resources: ["key", "guard"] },
    ],
    library: [clue, { id: "guard", kind: "人物", name: "看守", detail: "看守的私密说明" }],
  },
};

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
  setToken("chapter-reader");
  t.after(() => {
    setToken(null);
    if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  return sessionGeneration();
}

test("CoC7 只为已获服务器授权的在席玩家或现任守密人提供折叠入口", () => {
  const session = sessionGeneration();
  const render = (changes: Partial<ComponentProps<typeof StudioChapter>> = {}) =>
    renderToStaticMarkup(
      createElement(StudioChapter, {
        scenario,
        keeper: false,
        participant: true,
        available: true,
        session,
        ...changes,
      }),
    );
  const sealed = { ...scenario, status: "completed" as const };
  assert.match(render(), /<details[^>]*><summary>本章见闻<\/summary><\/details>/);
  assert.match(render({ scenario: sealed }), /本章见闻/);
  assert.match(render({ keeper: true, participant: false }), /当前章节/);
  assert.match(render({ available: false }), /暂不可用，不影响继续调查/);
  assert.equal(render({ scenario: { ...scenario, status: "recruiting" } }), "");
  assert.equal(render({ scenario: { ...sealed, hasScenario: false } }), "");
  assert.equal(render({ scenario: { ...scenario, hasScenario: undefined } }), "");
  assert.equal(render({ participant: false }), "");
  assert.equal(render({ participant: false, available: false }), "");
  assert.equal(render({ session: session - 1 }), "");
});

test("CoC7 只读当前公开章，守密人额外可见固定来源与本章笔记，不保留目录或操作", async (t) => {
  const session = signIn(t);
  const { signal } = new AbortController();
  const calls: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Response.json({ data: progress });
  });
  for (const keeper of [false, true]) {
    const reading = await readStudioChapter({ tableId, keeper, session }, signal);
    assert.ok(reading);
    const html = renderToStaticMarkup(createElement(ChapterReading, { reading }));
    assert.match(html, /牢房醒来.*窗外有雾。.*铜钥匙.*刻着 7。/s);
    assert.doesNotMatch(html, /<button|<select|<form|切换章节|地图|事件|<a\b/);
    assert.doesNotMatch(
      JSON.stringify(reading),
      /私有发布号|不可信备注|隐藏地图|后续|看守|分支目标/,
    );
    if (keeper) assert.match(html, /本桌固定版本：雾港来信 · r1.*主持笔记.*暗门在左。/s);
    else {
      assert.deepEqual(reading, { title: chapter.title, text: chapter.text, resources: [clue] });
      assert.doesNotMatch(html, /雾港来信|r1|主持|暗门在左/);
    }
  }
  assert.equal(calls.length, 2);
  for (const { url, init } of calls) {
    assert.equal(url, `/api/v1/tables/${tableId}/scenario`);
    assert.equal(init.method ?? "GET", "GET");
    assert.equal(init.body, undefined);
    assert.equal(init.cache, "no-store");
    assert.equal(init.signal, signal);
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer chapter-reader");
  }
});

test("CoC7 收起或换号后丢弃迟到的章节响应，旧会话不再读取", async (t) => {
  const session = signIn(t);
  const reader = { tableId, keeper: true, session };
  const first = new AbortController();
  const second = new AbortController();
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    if (first.signal.aborted) setToken("another-reader");
    else first.abort();
    return Response.json({ data: progress });
  });
  assert.equal(await readStudioChapter(reader, first.signal), undefined);
  assert.equal(await readStudioChapter(reader, first.signal), undefined);
  assert.equal(await readStudioChapter(reader, second.signal), undefined);
  assert.equal(await readStudioChapter(reader, second.signal), undefined);
  assert.equal(fetch.mock.callCount(), 2);
});

test("CoC7 守密人只收到玩家投影时不能沿用原主持资料", async (t) => {
  const session = signIn(t);
  t.mock.method(globalThis, "fetch", async () => Response.json({ data: { chapter, version: 0 } }));
  const { signal } = new AbortController();
  await assert.rejects(readStudioChapter({ tableId, keeper: true, session }, signal), /剧本来源/);
  const reading = await readStudioChapter({ tableId, keeper: false, session }, signal);
  assert.deepEqual(reading, { title: chapter.title, text: chapter.text, resources: [] });
});

test("CoC7 读章限流保留服务端要求等待的秒数和未知错误码的说明", async (t) => {
  const session = signIn(t);
  const message = "请等待 60 秒再读章";
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      { error: { code: "TEST_RATE_LIMIT", message } },
      { status: 429, headers: { "Retry-After": "60" } },
    ),
  );
  await assert.rejects(
    readStudioChapter({ tableId, keeper: false, session }, new AbortController().signal),
    { status: 429, message, retryAfterMs: 60_000 },
  );
});

test("CoC7 读章也接受 HTTP 日期，非日期字符串不能猜成等待时间", async (t) => {
  const session = signIn(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 2, 3, 4, 5) });
  let value = "Fri, 02 Jan 2026 03:04:50 GMT";
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 429, headers: { "Retry-After": value } }),
  );
  const read = () =>
    readStudioChapter({ tableId, keeper: false, session }, new AbortController().signal);
  await assert.rejects(read, { status: 429, retryAfterMs: 45_000 });
  for (value of ["2028-01-01", "1.5", "-2", "invalid"]) {
    await assert.rejects(read, { status: 429, retryAfterMs: undefined });
  }
});

function chapterClock(t: TestContext) {
  const reader = { tableId, keeper: false, session: signIn(t) };
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.UTC(2026, 0, 2) });
  const page = Object.assign(new EventTarget(), { hidden: false });
  const browser = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  Object.assign(globalThis, { document: page, window: browser });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "document");
    Reflect.deleteProperty(globalThis, "window");
  });
  async function tick(ms: number) {
    t.mock.timers.tick(ms);
    await setImmediate();
  }
  return { reader, tick, page, browser };
}

test("CoC7 展开立即读章，正常每 10 秒刷新，收起则取消", async (t) => {
  const { reader, tick } = chapterClock(t);
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ data: progress }));
  const stop = createStudioChapterPoll(reader)(() => {});
  await tick(0);
  await tick(9_999);
  assert.equal(fetch.mock.callCount(), 1);
  await tick(1);
  assert.equal(fetch.mock.callCount(), 2);
  stop();
  await tick(60_000);
  assert.equal(fetch.mock.callCount(), 2);
});

function throttled(retryAfter?: string) {
  return Response.json(
    { error: { code: "TEST_RATE_LIMIT", message: "读章请求较多，请稍后再试。" } },
    { status: 429, headers: retryAfter ? { "Retry-After": retryAfter } : {} },
  );
}

test("CoC7 连续限流严格等待秒数和日期，联网、回前台和重读均不抢跑，恢复后回到 10 秒", async (t) => {
  const { reader, tick, page, browser } = chapterClock(t);
  const replies = [throttled("60"), throttled("Fri, 02 Jan 2026 00:01:30 GMT")];
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async () => replies.shift() ?? Response.json({ data: progress }),
  );
  const states: unknown[] = [];
  const stop = createStudioChapterPoll(reader)((state) => states.push(state));
  await tick(0);
  await tick(10_010);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(states.at(-1), { error: "读章请求较多，请稍后再试。" });
  browser.dispatchEvent(new Event("online"));
  page.hidden = true;
  page.dispatchEvent(new Event("visibilitychange"));
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  await tick(49_989);
  assert.equal(fetch.mock.callCount(), 1);
  await tick(1);
  assert.equal(fetch.mock.callCount(), 2);
  await tick(29_999);
  assert.equal(fetch.mock.callCount(), 2);
  await tick(1);
  assert.equal(fetch.mock.callCount(), 3);
  assert.deepEqual(states.at(-1), { title: chapter.title, text: chapter.text, resources: [clue] });
  await tick(9_999);
  assert.equal(fetch.mock.callCount(), 3);
  await tick(1);
  assert.equal(fetch.mock.callCount(), 4);
  stop();
});

test("CoC7 缺少有效等待时间时逐次退避并封顶，读章成功后重新计数", async (t) => {
  const { reader, tick } = chapterClock(t);
  const replies = [
    throttled(),
    throttled("invalid"),
    throttled("-2"),
    throttled(),
    throttled(),
    Response.json({ data: progress }),
    throttled(),
  ];
  const fetch = t.mock.method(globalThis, "fetch", async () => replies.shift() ?? throttled());
  const stop = createStudioChapterPoll(reader)(() => {});
  await tick(0);
  for (const delay of [20_000, 40_000, 80_000, 120_000, 120_000, 10_000, 20_000]) {
    const before = fetch.mock.callCount();
    await tick(delay - 1);
    assert.equal(fetch.mock.callCount(), before, `须等待 ${delay} ms`);
    await tick(1);
    assert.equal(fetch.mock.callCount(), before + 1);
  }
  stop();
});

test("CoC7 收起再展开同一桌不绕过限流，也不重放上次的读章状态", async (t) => {
  const { reader, tick } = chapterClock(t);
  const fetch = t.mock.method(globalThis, "fetch", async () => throttled("60"));
  const open = createStudioChapterPoll(reader);
  const close = open(() => {});
  await tick(0);
  close();
  await tick(20_000);
  const states: unknown[] = [];
  const stop = open((state) => states.push(state));
  await tick(39_999);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(states, [{ error: "读章请求过于频繁。" }]);
  await tick(1);
  assert.equal(fetch.mock.callCount(), 2);
  stop();
});

test("CoC7 普通错误只展示说明，可立即重读；旧重读动作不能绕过限流或在离房后发起请求", async (t) => {
  const { reader, tick, browser } = chapterClock(t);
  const error = {
    code: "UNKNOWN_CODE",
    message: "章节暂时无法读取。",
    details: [{ message: "不应显示的调试信息" }],
  };
  const replies = [Response.json({ error }, { status: 503 }), throttled("60")];
  const fetch = t.mock.method(globalThis, "fetch", async () => replies.shift() ?? throttled());
  let retry: (() => void) | undefined;
  const errors: string[] = [];
  const stop = createStudioChapterPoll(reader)((state) => {
    if (state && "error" in state) {
      errors.push(state.error);
      if (state.retry) retry = state.retry;
    }
  });
  await tick(0);
  assert.deepEqual(errors, ["章节暂时无法读取。"]);
  assert.ok(retry);
  retry();
  await tick(0);
  assert.equal(errors.at(-1), "读章请求较多，请稍后再试。");
  retry();
  await tick(59_999);
  assert.equal(fetch.mock.callCount(), 2);
  stop();
  await tick(1);
  retry();
  browser.dispatchEvent(new Event("online"));
  assert.equal(fetch.mock.callCount(), 2);
});

test("CoC7 收起后迟到的 429 不影响新读章；切号清空主持资料并忽略在途结果", async (t) => {
  const { reader, tick, browser } = chapterClock(t);
  const pending: { signal: AbortSignal; reply: (value: Response) => void }[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    (_url: string, { signal }: { signal: AbortSignal }) =>
      new Promise<Response>((reply) => pending.push({ signal, reply })),
  );
  const states: unknown[] = [];
  const open = createStudioChapterPoll({ ...reader, keeper: true });
  const close = open((state) => states.push(state));
  close();
  assert.ok(pending[0].signal.aborted);
  const stop = open((state) => states.push(state));
  pending[0].reply(throttled("60"));
  await tick(0);
  assert.equal(states.length, 0);
  pending[1].reply(Response.json({ data: progress }));
  await tick(0);
  assert.match(JSON.stringify(states.at(-1)), /暗门在左/);
  await tick(10_000);
  assert.equal(pending.length, 3);
  setToken("new-reader");
  assert.equal(states.at(-1), undefined);
  assert.ok(pending[2].signal.aborted);
  pending[2].reply(Response.json({ data: progress }));
  browser.dispatchEvent(new Event("online"));
  await tick(60_000);
  assert.equal(states.at(-1), undefined);
  assert.equal(pending.length, 3);
  stop();
});

test("API 保留限流信息但不自动重发普通 POST", async (t) => {
  const { tick } = chapterClock(t);
  const fetch = t.mock.method(globalThis, "fetch", async () => throttled("60"));
  await assert.rejects(post("/messages", { text: "示例" }), { status: 429, retryAfterMs: 60_000 });
  await tick(120_000);
  assert.equal(fetch.mock.callCount(), 1);
});
