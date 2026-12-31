import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { sessionGeneration, setToken } from "../src/api";
import {
  chatDraftKey,
  restoreChatDraft,
  saveChatDraft,
  watchChatDrafts,
  type ChatRoom,
} from "../src/mobile/chatDrafts";

const preference = "agencyos.mobile.keepDrafts";
const text = "我举起火把，向走廊深处望去。";

function memory() {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    key: (i: number) => [...items.keys()][i] ?? null,
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => items.set(k, v),
    removeItem: (k: string) => items.delete(k),
  };
}

function browser(t: TestContext) {
  const store = memory();
  const session = memory();
  const win = Object.assign(new EventTarget(), {
    localStorage: store,
    location: { origin: "https://one.example" },
  });
  Object.assign(globalThis, { window: win, sessionStorage: session });
  const stop = watchChatDrafts();
  setToken("test-session");
  t.after(() => {
    stop();
    setToken(null);
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  const gen = sessionGeneration();
  const room: ChatRoom = {
    kind: "generic",
    userId: "alice",
    id: "table-a",
    sessionGen: gen,
    mobile: true,
    target: "table",
    allowed: true,
  };
  const key = chatDraftKey(room)!;
  return { win, store, session, room, gen, key };
}

test("mobile drafts: opt-in, same verified scope only, never session or chat metadata", (t) => {
  const { win, store, session, room, gen, key } = browser(t);
  saveChatDraft(key, gen, text);
  assert.equal(store.length, 0);
  store.setItem(preference, "1");
  saveChatDraft(key, gen, text);
  assert.equal(restoreChatDraft(chatDraftKey({ ...room }), gen), text);
  assert.deepEqual(Object.keys(JSON.parse(store.getItem(key)!)).sort(), ["savedAt", "text"]);
  assert.ok(!key.includes("test-session"));
  for (const change of [
    { allowed: false },
    { mobile: false },
    { id: "table-b" },
    { userId: "bob" },
    { kind: "coc7" as const },
    { target: "@faction" },
    { target: "#scene" },
    { target: null },
  ]) {
    assert.equal(restoreChatDraft(chatDraftKey({ ...room, ...change }), gen), null);
  }
  const ta = { ...room, kind: "ta" as const };
  const hq = chatDraftKey(ta);
  session.setItem("agencyos.ta.branch", "another-branch");
  assert.notEqual(chatDraftKey(ta), hq);
  win.location.origin = "https://two.example";
  assert.equal(restoreChatDraft(chatDraftKey(room), gen), null);
});

test("mobile drafts: clearing, private commands, invitation codes and secrets remove even a previous draft", (t) => {
  const { store, gen, key } = browser(t);
  store.setItem(preference, "1");
  for (const unsafe of [
    "",
    "  ",
    " /bot hello",
    "\\骰娘私聊 .ra",
    ".r 1d20",
    "密聊",
    "密码 abc",
    "验证码 123456",
    "邀请码",
    "加入 R-ABCD-2345-FGHI",
    "F-ABCD-1234",
    "token=123",
    "Bearer abc",
    "https://example.test",
    "x".repeat(43),
    "字".repeat(6001),
  ]) {
    saveChatDraft(key, gen, text);
    assert.ok(store.getItem(key));
    saveChatDraft(key, gen, unsafe);
    assert.equal(store.getItem(key), null);
  }
});

test("mobile drafts: stale callbacks cannot overwrite the next login; disable and logout purge from outside a room", (t) => {
  const { store, win, key, gen } = browser(t);
  store.setItem(preference, "1");
  store.setItem("unrelated", "keep");
  saveChatDraft(key, gen, text);
  win.dispatchEvent(new Event("agency:drafts-disabled"));
  assert.equal(store.getItem(key), null);
  saveChatDraft(key, gen, text);
  setToken("restored-session");
  const next = sessionGeneration();
  assert.equal(restoreChatDraft(key, next), text);
  assert.equal(restoreChatDraft(key, gen), null);
  saveChatDraft(key, gen, "");
  assert.equal(restoreChatDraft(key, next), text);
  setToken(null);
  saveChatDraft(key, next, text);
  assert.equal(store.getItem(key), null);
  assert.equal(store.getItem("unrelated"), "keep");
});

test("mobile drafts: older than 24h, future, corrupt and unsafe entries are swept; denied storage is optional", (t) => {
  const { win, store, gen, key } = browser(t);
  store.setItem(preference, "1");
  for (const record of [
    "not JSON",
    JSON.stringify({ savedAt: Date.now() + 60000, text }),
    JSON.stringify({ savedAt: Date.now() - 86400000, text }),
    JSON.stringify({ savedAt: Date.now(), text: "/bot private" }),
  ]) {
    store.setItem(key, record);
    win.dispatchEvent(new Event("pageshow"));
    assert.equal(store.getItem(key), null);
  }
  Object.defineProperty(win, "localStorage", {
    get() {
      throw new Error("unavailable");
    },
  });
  assert.doesNotThrow(() => saveChatDraft(key, gen, text));
  assert.equal(restoreChatDraft(key, gen), null);
});
