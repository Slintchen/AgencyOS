import { strict as assert } from "node:assert";
import { test, type TestContext } from "node:test";
import {
  changeBook,
  diceBookKey,
  diceExpression,
  readBook,
  reportRoll,
} from "../src/mobile/DiceBook";

function stand(t: TestContext, key: string, value: unknown) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, value });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, key, original);
    else Reflect.deleteProperty(globalThis, key);
  });
}

function memory(t: TestContext) {
  const data = new Map<string, string>();
  stand(t, "localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  });
  return data;
}

test("手机骰盘：自由骰可复用加值、保留骰和 D1，自定义骰遵守原数量和面数", () => {
  assert.equal(diceExpression(" 2D20kh1 + 3 - 1d4 "), "2d20kh1+3-1d4");
  assert.equal(diceExpression("D1"), "d1");
  assert.equal(diceExpression("100D1000", true), "100d1000");
  for (const value of ["1d1", "0d6", "101d6", "1d1001", "d20", "1d6+1"]) {
    assert.equal(diceExpression(value, true), "");
  }
  for (const value of ["/bot .r d20", "/rh 1d6", "1d6 私密目的", "1d6\n备注", "1d6".repeat(80)]) {
    assert.equal(diceExpression(value), "");
  }
});

test("手机骰盘：每账号、桌、骰盘和调查员隔离；收藏切换、去重与限额", (t) => {
  memory(t);
  const scope = diceBookKey("A", "room", "check", "card1");
  for (let i = 0; i < 10; i++) {
    assert.equal(changeBook(scope, "favorites", `skill:right-${i}`), i < 8);
    changeBook(scope, "recent", `skill:right-${i}`);
  }
  changeBook(scope, "recent", "skill:right-3");
  assert.equal(readBook(scope).recent.length, 8);
  assert.deepEqual(readBook(scope).recent.slice(0, 2), ["skill:right-3", "skill:right-9"]);
  assert.equal(readBook(scope).recent.includes("skill:right-1"), false);
  assert.equal(changeBook(scope, "favorites", "skill:right-3"), true);
  assert.equal(readBook(scope).favorites.length, 7);
  assert.equal(
    changeBook(scope, "favorites", "luck", (v) => v === "luck"),
    true,
  );
  assert.deepEqual(readBook(scope).favorites, ["luck"]);
  for (const other of [
    diceBookKey("B", "room", "check", "card1"),
    diceBookKey("A", "other", "check", "card1"),
    diceBookKey("A", "room", "ta", "card1"),
    diceBookKey("A", "room", "check", "card2"),
  ]) {
    assert.deepEqual(readBook(other), { recent: [], favorites: [] });
  }
});

test("手机骰盘：失败、私骰和正文不进最近指令，原生事件仅报告请求状态", (t) => {
  const data = memory(t);
  const events: unknown[] = [];
  stand(t, "window", {
    dispatchEvent: (e: CustomEvent) => events.push([e.type, e.detail]),
  });
  const scope = diceBookKey("A", "room", "free");
  reportRoll("failure", scope, "1d4");
  reportRoll("success", "", "1d6");
  reportRoll("success", scope, "1d20");
  assert.deepEqual(events, [
    ["agency:roll", "failure"],
    ["agency:roll", "success"],
    ["agency:roll", "success"],
  ]);
  assert.equal(changeBook(scope, "favorites", "1d20 秘密用途"), false);
  assert.equal(changeBook(scope, "recent", "/bot .r 1d6"), false);
  assert.equal(changeBook(diceBookKey(undefined, "room", "free"), "recent", "1d8"), false);
  assert.deepEqual([...data.keys()], [scope]);
  assert.deepEqual(JSON.parse(data.get(scope)!), { recent: ["1d20"], favorites: [] });
});

test("手机骰盘：损坏、旧记录和不可访问存储不阻止掷骰反馈", (t) => {
  const data = memory(t);
  const scope = diceBookKey("A", "room", "free");
  data.set(scope, "{");
  assert.deepEqual(readBook(scope), { recent: [], favorites: [] });
  data.set(scope, JSON.stringify({ recent: ["1d6", null, "私密用途", "1d6"], favorites: 2 }));
  assert.deepEqual(readBook(scope), { recent: ["1d6"], favorites: [] });
  const blocked = () => {
    throw new Error("blocked");
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get: blocked });
  assert.equal(changeBook(scope, "favorites", "1d6"), false);
  let result = "";
  stand(t, "window", { dispatchEvent: (e: CustomEvent) => (result = e.detail) });
  reportRoll("success", scope, "1d6");
  assert.equal(result, "success");
});
