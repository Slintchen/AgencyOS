import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setToken } from "../src/api";
import { launchUrl, listReleases, takeRelease } from "../src/platform/versions";

const moduleId = "dice-chat";
const draftId = crypto.randomUUID();
const old = {
  id: crypto.randomUUID(),
  module: moduleId,
  draftId,
  revision: 1,
  title: "旧版",
  firstChapterTitle: "地牢",
};
const latest = {
  ...old,
  id: crypto.randomUUID(),
  revision: 2,
  title: "修订版",
  publishedAt: "2026-01-02T12:30:00.000Z",
};
const signal = new AbortController().signal;

function signedIn(t: TestContext) {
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
  setToken("studio-session");
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  return values;
}

test("工作室按稿翻页只读取冻结摘要，忽略正文等额外字段，兼容无发布时间的旧版", async (t) => {
  signedIn(t);
  const calls: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const data = url.includes("before=")
      ? { items: [old] }
      : { items: [{ ...latest, chapters: ["私密正文"] }], nextBefore: latest.id };
    return Response.json({ data });
  });
  const first = await listReleases(moduleId, signal, { draftId });
  assert.deepEqual(first, { items: [latest], nextBefore: latest.id });
  assert.deepEqual(await listReleases(moduleId, signal, { draftId, before: first.nextBefore }), {
    items: [old],
  });
  const url = `/api/v1/scenario-studio/releases?module=dice-chat&draftId=${draftId}`;
  assert.deepEqual(
    calls.map((call) => call.url),
    [url, `${url}&before=${latest.id}`],
  );
  for (const { init } of calls) {
    assert.equal(init.method ?? "GET", "GET");
    assert.equal(init.body, undefined);
    assert.equal(init.signal, signal);
    assert.equal(init.cache, "no-store");
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer studio-session");
  }
});

test("摘要必须完整、唯一且匹配模块和稿件；无效页或游标不能当作空列表", async (t) => {
  signedIn(t);
  let data: unknown;
  t.mock.method(globalThis, "fetch", async () => Response.json({ data }));
  for (data of [
    null,
    { items: {} },
    { items: [null] },
    { items: [old, old] },
    { items: [old], nextBefore: "invalid" },
    { items: [old], nextBefore: latest.id },
    { items: [latest] },
    ...[
      { module: "other" },
      { id: "invalid" },
      { draftId: crypto.randomUUID() },
      { revision: 0 },
      { revision: "1" },
      { firstChapterTitle: " " },
      { title: null },
      { publishedAt: "not a date" },
    ].map((fields) => ({ items: [{ ...old, ...fields }] })),
  ]) {
    await assert.rejects(
      listReleases(moduleId, signal, { draftId, before: latest.id }),
      /发布记录/,
    );
  }
  data = { items: [] };
  assert.deepEqual(await listReleases(moduleId, signal), { items: [] });
});

function handoff(id: string) {
  const path = launchUrl(moduleId, id);
  assert.match(path, /^\/workspace\/modules\/dice-chat\/tables\?create=1&handoff=[a-f\d-]{36}$/);
  const receipt = new URL(path, "https://studio.test").searchParams.get("handoff")!;
  assert.notEqual(receipt, id);
  return receipt;
}

test("开桌交接只在同一标签页预填一次发布号，不复制登录令牌，不把发布号放进 URL", (t) => {
  const storage = signedIn(t);
  const receipt = handoff(old.id);
  assert.equal([...storage.values()].filter((value) => value.includes("studio-session")).length, 1);
  assert.equal(takeRelease(moduleId, receipt), old.id);
  assert.equal(takeRelease(moduleId, receipt), undefined);
  assert.equal(
    [...storage.values()].some((value) => value.includes(old.id)),
    false,
  );
});

test("自管 CoC7 只交接到本模块招募，未知自管模块不跳转，也不覆盖已有交接", (t) => {
  const storage = signedIn(t);
  const path = launchUrl("coc7", old.id, "module");
  assert.match(path, /^\/coc\/scenarios\?create=1&handoff=[a-f\d-]{36}$/);
  assert.ok(!path.includes(old.id));
  assert.throws(() => launchUrl("other", latest.id, "module"), /复制发布号/);
  const receipt = new URL(path, "https://studio.test").searchParams.get("handoff")!;
  assert.equal(takeRelease("coc7", receipt), old.id);
  assert.equal(takeRelease("coc7", receipt), undefined);
  assert.ok(![...storage.values()].some((value) => value.includes(old.id)));
});

test("切换身份会撤销待交接的发布号，撤回旧请求，未登录时不能发起新的读取或交接", async (t) => {
  signedIn(t);
  const same = handoff(old.id);
  setToken("studio-session");
  assert.equal(takeRelease(moduleId, same), old.id);
  const pending = handoff(old.id);
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    setToken("second-session");
    return Response.json({ data: { items: [old] } });
  });
  await assert.rejects(listReleases(moduleId, signal), /登录/);
  assert.equal(takeRelease(moduleId, pending), undefined);
  setToken(null);
  await assert.rejects(listReleases(moduleId, signal), /登录/);
  assert.throws(() => launchUrl(moduleId, latest.id), /登录/);
  assert.equal(fetch.mock.callCount(), 1);
});

test("取消读取后不展示迟到的历史，失败时仍区分旧服务器的 404", async (t) => {
  signedIn(t);
  const controller = new AbortController();
  t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.equal(url, "/api/v1/scenario-studio/releases?module=dice-chat");
    if (controller.signal.aborted) return Response.json({}, { status: 404 });
    controller.abort();
    return Response.json({ data: { items: [old] } });
  });
  await assert.rejects(listReleases(moduleId, controller.signal), { name: "AbortError" });
  await assert.rejects(listReleases(moduleId, signal), { status: 404 });
});

test("只能取回五分钟内该模块最新的预填，错误模块使该收据失效", (t) => {
  signedIn(t);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const stale = handoff(old.id);
  const current = handoff(latest.id);
  assert.equal(takeRelease(moduleId, stale), undefined);
  assert.equal(takeRelease(moduleId, current), latest.id);
  const wrong = handoff(old.id);
  assert.equal(takeRelease("other", wrong), undefined);
  assert.equal(takeRelease(moduleId, wrong), undefined);
  const expired = handoff(old.id);
  now += 5 * 60_000;
  assert.equal(takeRelease(moduleId, expired), undefined);
});

test("非法模块、损坏的发布号、不可用的浏览器存储均不能生成或恢复预填", (t) => {
  const storage = signedIn(t);
  assert.throws(() => launchUrl("../other", old.id), /模块/);
  assert.throws(() => launchUrl(moduleId, "invalid"), /发布号/);
  const receipt = handoff(old.id);
  for (const [key, value] of storage) {
    if (value.includes(receipt)) storage.set(key, "{broken");
  }
  assert.equal(takeRelease(moduleId, receipt), undefined);
  t.mock.method(sessionStorage, "setItem", () => {
    throw new Error("QuotaExceededError");
  });
  assert.throws(() => launchUrl(moduleId, old.id), /预填/);
  t.mock.method(sessionStorage, "getItem", () => {
    throw new Error("SecurityError");
  });
  assert.equal(takeRelease(moduleId, receipt), undefined);
});

test("错误的稿件或游标不能扩大成无筛选请求", async (t) => {
  signedIn(t);
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: { items: [] } }),
  );
  await assert.rejects(listReleases(moduleId, signal, { draftId: "" }), /筛选/);
  await assert.rejects(listReleases(moduleId, signal, { before: "bad" }), /筛选/);
  await assert.rejects(listReleases("", signal), /筛选/);
  assert.equal(fetch.mock.callCount(), 0);
});
