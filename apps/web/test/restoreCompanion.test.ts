import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clearCompanions,
  forgetCompanion,
  readCompanion,
  rememberCompanion,
} from "../src/mobile/companion/restore";

function fixture(t: import("node:test").TestContext) {
  const data = new Map<string, string>();
  const storage = {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { localStorage: storage },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  });
  return data;
}

test("only a mode and timestamp survive, never a keeper unlock", (t) => {
  const data = fixture(t);
  t.mock.method(Date, "now", () => 1000);
  for (const mode of ["map", "sheet", "dice", "clues", "combat", "keeper"] as const) {
    rememberCompanion("me", "table", mode);
    assert.equal(readCompanion("me", "table"), mode);
    assert.equal(data.size, 1);
    assert.deepEqual(JSON.parse([...data.values()][0]), { mode, savedAt: 1000 });
  }
});

test("account and table scopes cannot collide; exiting affects just that pair", (t) => {
  const data = fixture(t);
  rememberCompanion("a:b", "c", "map");
  rememberCompanion("a", "b:c", "dice");
  rememberCompanion("a", "c", "sheet");
  assert.equal(readCompanion("a:b", "c"), "map");
  assert.equal(readCompanion("a:b", "b:c"), null);
  forgetCompanion("a", "c");
  assert.equal(readCompanion("a", "c"), null);
  assert.equal(readCompanion("a", "b:c"), "dice");
  assert.equal(readCompanion("a:b", "c"), "map");
  data.set("agencyos.mobile.room", "1");
  clearCompanions();
  assert.deepEqual([...data], [["agencyos.mobile.room", "1"]]);
});

test("reads do not extend the 24-hour lifetime; later writes prune abandoned tables", (t) => {
  const data = fixture(t);
  let now = 1000;
  t.mock.method(Date, "now", () => now);
  rememberCompanion("me", "old", "clues");
  rememberCompanion("me", "current", "combat");
  now += 86_400_000 - 1;
  assert.equal(readCompanion("me", "current"), "combat");
  now++;
  assert.equal(readCompanion("me", "current"), null);
  assert.equal(data.size, 1);
  rememberCompanion("me", "new", "sheet");
  assert.equal(data.size, 1);
  assert.equal(readCompanion("me", "new"), "sheet");
});

test("reject invalid identities, unknown modes, malformed or future records and extra state", (t) => {
  const data = fixture(t);
  t.mock.method(Date, "now", () => 1000);
  rememberCompanion(" ", "table", "map");
  rememberCompanion("me", "", "dice");
  rememberCompanion("me", "table", "other" as never);
  assert.equal(data.size, 0);
  rememberCompanion("me", "table", "keeper");
  const key = [...data.keys()][0];
  for (const raw of [
    "{",
    "null",
    JSON.stringify({ mode: "other", savedAt: 1000 }),
    JSON.stringify({ mode: "keeper", savedAt: 1001 }),
    JSON.stringify({ mode: "keeper", savedAt: "1000" }),
    JSON.stringify({ mode: "keeper", savedAt: 1000, unlocked: true }),
  ]) {
    data.set(key, raw);
    assert.equal(readCompanion("me", "table"), null);
    assert.equal(data.size, 0);
  }
});

test("blocked browser storage does not block manual use or logout", (t) => {
  fixture(t);
  Object.defineProperty(window, "localStorage", {
    get() {
      throw new Error("storage disabled");
    },
  });
  rememberCompanion("me", "table", "map");
  assert.equal(readCompanion("me", "table"), null);
  forgetCompanion("me", "table");
  clearCompanions();
});
