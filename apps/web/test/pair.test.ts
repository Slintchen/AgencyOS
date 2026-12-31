import { strict as assert } from "node:assert";
import { test, type TestContext } from "node:test";
import { createPair, parsePair } from "../src/mobile/companion/pair";
import { modes, type Mode } from "../src/mobile/companion/types";

const prefix = "agencyos://companion/v1#";
const local = "http://127.0.0.1:5378";
const room = "/workspace/tables/18c68d21-f831-461d-b3a7-068204d0b233";

function browser(t: TestContext) {
  const env = { origin: local, branch: "hq", now: 1798737400000 };
  t.mock.method(Date, "now", () => env.now);
  const storage = {
    getItem(key: string) {
      assert.equal(key, "agencyos.ta.branch");
      return env.branch;
    },
  };
  for (const [key, value] of Object.entries({ location: env, sessionStorage: storage })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  return env;
}

test("副屏配对：三种桌内路由与所有模式只返回导航提示", (t) => {
  const env = browser(t);
  assert.equal(createPair(room, "map"), `${prefix}1798737400!map!${local}!${room}`);
  for (const origin of [local, "https://a.example", "http://[::1]:5378"]) {
    env.origin = origin;
    for (const path of [room, "/coc/rooms/abc-123", "/field/room_2"]) {
      for (const mode of modes) {
        const code = createPair(path, mode);
        assert.ok(code.length <= 150 && /^[!-~]+$/.test(code));
        assert.deepEqual(parsePair(code), { path, mode });
      }
    }
  }
});

test("副屏配对：允许手机时钟落后 30 秒，满 5 分钟失效", (t) => {
  const env = browser(t);
  const issued = env.now;
  const code = createPair(room, "sheet");
  for (const delta of [-31000, -30000, 299999, 300000]) {
    env.now = issued + delta;
    assert.equal(!!parsePair(code), delta >= -30000 && delta < 300000);
  }
});

test("副屏配对：拒绝任意页面、外站、额外字段、编码、凭据和异常时间", (t) => {
  const env = browser(t);
  const code = createPair(room, "keeper");
  for (const path of [
    "/workspace",
    "/workspace/tables/",
    "/coc/scenarios/new",
    "//other.example/field/x",
    "/field/../x",
    "/field/%2f",
    "/field/中文",
    "/field/" + "a".repeat(65),
    `${room}?token=secret`,
    `${room}#private`,
    `${room}\n`,
    `${room}!`,
    `${room}!${"a".repeat(32)}`,
  ]) {
    assert.equal(createPair(path, "keeper"), "");
    assert.equal(parsePair(code.replace(room, path)), null);
  }
  assert.equal(createPair(room, "constructor" as Mode), "");
  for (const invalid of [
    "",
    code.replace("v1#", "v2#"),
    code.replace("keeper", "__proto__"),
    code.replace("1798737400", "17987374e2"),
    code.replace(local, "http://user:pass@127.0.0.1:5378"),
    code.replace(local, "http://127.0.0.1:5379"),
    code.replace(local, "https://127.0.0.1:5378"),
    code.replace(local, "https://other.example"),
    code + "!!",
  ])
    assert.equal(parsePair(invalid), null);
  env.origin = "null";
  assert.equal(createPair(room, "map"), "");
  env.origin = `https://${"a".repeat(55)}.example.com`;
  assert.equal(createPair(room, "keeper"), "");
  assert.equal(parsePair(code.replace(local, env.origin)), null);
});

test("副屏配对：外勤只认当前分公司，不切换，不读取会话", (t) => {
  const env = browser(t);
  const path = "/field/19b822ef-1d07-4a8a-a39c-f266a561bf31";
  const hq = createPair(path, "combat");
  env.branch = "926eaacc-a686-4d5b-b0ac-80ec165241ef";
  const code = createPair(path, "combat");
  assert.equal(code, `${hq}!926eaacca6864d5bb0ac80ec165241ef`);
  assert.deepEqual(parsePair(code), { path, mode: "combat" });
  assert.equal(parsePair(hq), null);
  env.branch = "926eaacc-a686-4d5b-b0ac-80ec16524100";
  assert.equal(parsePair(code), null);
  env.branch = "hq";
  assert.equal(parsePair(code), null);
  env.branch = "invalid";
  assert.equal(createPair(path, "combat"), "");
  assert.equal(parsePair(hq), null);
});
