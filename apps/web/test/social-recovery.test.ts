import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { Manager, Socket } from "socket.io-client";
import { setToken } from "../src/api";
import { subscribeNotice, subscribeSocial, transportJoined } from "../src/platform/realtime";
import { badgeCount, socialState, subscribeBadge } from "../src/platform/social/badge";
import { copyCode } from "../src/platform/social/copy";

function browser(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: 1000 });
  const storage = new Map<string, string>();
  const win = Object.assign(new EventTarget(), {
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  });
  const doc = Object.assign(new EventTarget(), { hidden: false });
  Object.assign(globalThis, {
    window: win,
    document: doc,
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });
  t.after(() => {
    setToken(null);
    for (const name of ["window", "document", "sessionStorage"])
      Reflect.deleteProperty(globalThis, name);
  });
  return { win, doc, tick: (ms: number) => t.mock.timers.tick(ms) };
}

test("social: network and resume signals coalesce, hidden pages wait, unsubscribe cancels work", (t) => {
  const { win, doc, tick } = browser(t);
  const refresh = t.mock.fn(() => {});
  const release = subscribeSocial(refresh);
  tick(1500);
  const initial = refresh.mock.callCount();
  assert.equal(initial, 1);
  win.dispatchEvent(new Event("online"));
  tick(1500);
  assert.equal(refresh.mock.callCount(), initial + 1);
  win.dispatchEvent(new Event("agency:network-restored"));
  tick(1500);
  assert.equal(refresh.mock.callCount(), initial + 2);
  doc.hidden = true;
  win.dispatchEvent(new Event("online"));
  tick(1500);
  assert.equal(refresh.mock.callCount(), initial + 2);
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  for (const name of ["focus", "pageshow", "agency:network-restored", "online"]) {
    win.dispatchEvent(new Event(name));
    tick(25);
  }
  tick(1500);
  assert.equal(refresh.mock.callCount(), initial + 3);
  win.dispatchEvent(new Event("focus"));
  release();
  win.dispatchEvent(new Event("online"));
  tick(60_000);
  assert.equal(refresh.mock.callCount(), initial + 3);
});

test("social: failed refresh preserves requests, invitations expire offline and logout discards late reads", async (t) => {
  const { tick } = browser(t);
  setToken("account-a");
  const changes: number[] = [];
  const release = subscribeBadge(() => changes.push(badgeCount()));
  const data = () =>
    Response.json({
      incoming: [{}],
      received: [500, 2000, 3000].map((time) => ({ expiresAt: new Date(time).toISOString() })),
    });
  let resolveLate!: (data: Response) => void;
  const late = new Promise<Response>((resolve) => {
    resolveLate = resolve;
  });
  const read = t.mock.method(globalThis, "fetch", async () => data());
  await socialState();
  assert.equal(badgeCount(), 3);
  read.mock.mockImplementationOnce(async () => {
    throw new TypeError("offline");
  });
  await assert.rejects(socialState(), { code: "NETWORK_ERROR" });
  assert.equal(badgeCount(), 3);
  tick(1000);
  assert.equal(badgeCount(), 2);
  tick(1000);
  assert.deepEqual(changes, [3, 2, 1]);
  read.mock.mockImplementationOnce(() => late);
  const pending = socialState();
  setToken(null);
  assert.equal(badgeCount(), 0);
  setToken("account-b");
  resolveLate(data());
  await pending;
  assert.equal(badgeCount(), 0);
  release();
});

test("rooms: resume batches catch-up, disconnect invalidates old joins and reconnect waits for ack", (t) => {
  const { win, tick } = browser(t);
  // Keep real Socket.IO listeners but never open a transport.
  const acks: (() => void)[] = [];
  t.mock.method(Manager.prototype, "open", function (this: Manager) {
    return this;
  });
  const connect = t.mock.method(Socket.prototype, "connect", function (this: Socket) {
    return this;
  });
  t.mock.method(Socket.prototype, "disconnect", function (this: Socket) {
    this.connected = false;
    return this;
  });
  t.mock.method(
    Socket.prototype,
    "emit",
    function (
      this: Socket,
      event: string,
      _data: unknown,
      ack: (err: null, result: { ok: boolean }) => void,
    ) {
      if (event === "table:join") acks.push(() => ack(null, { ok: true }));
      return this;
    },
  );
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ capabilities: ["tables.push-v1"] }),
  );
  setToken("account-c");
  const onRejoin = t.mock.fn(() => {});
  const off = subscribeNotice("table", { event: "coc7:changed", fn: () => {}, onRejoin });
  const socket: Socket = connect.mock.calls[0].result!;
  const change = (connected: boolean) => {
    socket.connected = connected;
    if (connected) socket.listeners("connect").forEach((fn) => fn());
    else socket.listeners("disconnect").forEach((fn) => fn("transport close"));
  };
  change(true);
  change(false);
  change(true);
  acks[0]();
  assert.equal(transportJoined("table"), false);
  assert.equal(onRejoin.mock.callCount(), 0);
  acks[1]();
  assert.equal(onRejoin.mock.callCount(), 1);
  tick(2000);
  win.dispatchEvent(new Event("online"));
  win.dispatchEvent(new Event("agency:network-restored"));
  win.dispatchEvent(new Event("focus"));
  tick(2000);
  assert.equal(onRejoin.mock.callCount(), 2);
  assert.equal(acks.length, 2);
  win.dispatchEvent(new Event("online"));
  change(false);
  change(true);
  acks[2]();
  tick(2000);
  assert.equal(onRejoin.mock.callCount(), 3);
  off();
  win.dispatchEvent(new Event("agency:network-restored"));
  tick(2000);
  assert.equal(onRejoin.mock.callCount(), 3);
});

test("social: copy only the displayed code, select on denial, and use legacy copy only when clipboard is absent", async (t) => {
  const { win, doc } = browser(t);
  const element = { textContent: "R-TEST-CODE", isConnected: true };
  const select = t.mock.fn();
  const legacy = t.mock.fn(() => true);
  const writeText = t.mock.fn(async (_code: string) => {});
  Object.assign(win, {
    getSelection: () => ({
      selectAllChildren: select,
      toString: () => element.textContent,
      removeAllRanges() {},
    }),
  });
  Object.assign(doc, { execCommand: legacy });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  t.after(() => {
    Reflect.deleteProperty(navigator, "clipboard");
  });
  const copy = () => copyCode(element as HTMLElement);
  assert.equal(await copy(), true);
  assert.deepEqual(writeText.mock.calls[0].arguments, [element.textContent]);
  assert.equal(select.mock.callCount(), 0);
  writeText.mock.mockImplementationOnce(async () => {
    throw new Error("denied");
  });
  assert.equal(await copy(), false);
  assert.equal(select.mock.callCount(), 1);
  assert.equal(legacy.mock.callCount(), 0);
  Reflect.deleteProperty(navigator, "clipboard");
  assert.equal(await copy(), true);
  assert.deepEqual(legacy.mock.calls[0].arguments, ["copy"]);
  element.isConnected = false;
  assert.equal(await copy(), false);
  assert.equal(legacy.mock.callCount(), 1);
});
