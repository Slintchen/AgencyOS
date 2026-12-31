import { strict as assert } from "node:assert";
import { test } from "node:test";
import { setToken } from "../src/api";
import { requestCompanion, watchRequests } from "../src/mobile/companion/requests";

test("副屏请求只交给目标桌一次，不跨账号、不保留过期请求", (t) => {
  const route = { pathname: "/coc/rooms/a" };
  const store = new Map<string, string>();
  const sessionStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  };
  for (const [key, value] of Object.entries({ location: route, sessionStorage })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  let now = 0;
  t.mock.method(Date, "now", () => now);
  const modes: string[] = [];
  const enter = (id: string) => watchRequests(route.pathname, id, (mode) => modes.push(mode));
  const old = enter("a");
  requestCompanion("/coc/rooms/b", "dice");
  route.pathname = "/coc/rooms/b";
  enter("a")();
  old();
  assert.deepEqual(modes, []);
  const stop = enter("b");
  enter("b")();
  requestCompanion(route.pathname, "sheet");
  stop();
  assert.deepEqual(modes, ["dice", "sheet"]);
  requestCompanion(route.pathname, "keeper");
  now += 30000;
  enter("b")();
  requestCompanion(route.pathname, "keeper");
  setToken("other-test-user");
  enter("b")();
  setToken(null);
  assert.deepEqual(modes, ["dice", "sheet"]);
});
