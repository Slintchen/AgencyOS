import assert from "node:assert/strict";
import test from "node:test";
import { readNight, readTextures, saveNight, saveTextures } from "../src/coc7/textures";

test("CoC7：默认显示纹理，只记住本机 CoC7 偏好，可恢复原貌", (t) => {
  const values = new Map([["agencyos.platform.theme", "dark"]]);
  const localStorage = {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => values.set(name, value),
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage } });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
  });
  assert.equal(readTextures(), true);
  assert.equal(readNight(), false);
  saveTextures(false);
  saveNight(true);
  assert.equal(readNight(), true);
  assert.equal(readTextures(), false);
  assert.equal(values.get("agencyos.coc7.textures"), "off");
  saveTextures(true);
  assert.equal(readNight(), true);
  saveNight(false);
  assert.equal(readNight(), false);
  assert.equal(readTextures(), true);
  assert.equal(values.get("agencyos.platform.theme"), "dark");
  values.set("agencyos.coc7.textures", "unknown");
  values.set("agencyos.coc7.night", "unknown");
  assert.equal(readNight(), false);
  assert.equal(readTextures(), true);
});

test("CoC7：浏览器禁止访问本地存储时仍可进入模块并操作开关", (t) => {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      get localStorage() {
        throw new Error("Storage denied");
      },
    },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
  });
  assert.equal(readTextures(), true);
  assert.doesNotThrow(() => saveTextures(false));
  assert.equal(readNight(), false);
  assert.doesNotThrow(() => saveNight(true));
});
