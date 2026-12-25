import assert from "node:assert/strict";
import test from "node:test";
import { mapAssetLoader } from "../src/platform/studio-lab/mapReadinessAssets";

test("地图素材只准备一次，重复挂载合并请求并限制并发", async () => {
  const urls = Array.from({ length: 17 }, (_, i) => `sheet-${i}`);
  let active = 0,
    peak = 0,
    loaded = 0;
  const prepare = mapAssetLoader(
    [...urls, ...urls],
    async () => {},
    async () => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      loaded++;
      return {} as HTMLImageElement;
    },
  );
  const first = prepare();
  assert.equal(first, prepare());
  assert.deepEqual(await first, []);
  assert.deepEqual(await prepare(), []);
  assert.equal(loaded, urls.length);
  assert.equal(peak, 4);
});

test("角色包和图片分别报告缺失，重试保留已成功的图片", async () => {
  const requests: string[] = [];
  let online = false;
  const prepare = mapAssetLoader(
    ["tile", "pawn"],
    async () => {
      if (!online) throw new Error("offline");
    },
    async (url) => {
      requests.push(url);
      if (!online && url === "pawn") throw new Error("broken image");
      return {} as HTMLImageElement;
    },
  );
  assert.deepEqual(await prepare(), ["AgencyOS-64px 角色包", "1 张内置图片"]);
  online = true;
  assert.deepEqual(await prepare(), []);
  assert.deepEqual(requests.sort(), ["pawn", "pawn", "tile"]);
});
