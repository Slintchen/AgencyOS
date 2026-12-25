import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { sessionGeneration, setToken } from "../src/api";
import { ChapterReading, readStudioChapter, StudioChapter } from "../src/coc7/StudioChapter";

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
