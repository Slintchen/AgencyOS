import test from "node:test";
import assert from "node:assert/strict";
import png from "pngjs";
import { tokenInput } from "../src/platform/tactical-map/artist/token-input.ts";

function picture(width: number, height: number) {
  const bytes = png.PNG.sync.write(new png.PNG({ width, height, fill: true }));
  return new File([Uint8Array.from(bytes)], "piece.png");
}

test("拒绝超限文件时不读取图片，即使文件名暗示为 64px", async () => {
  const huge = new File([], "64px.png", { type: "image/png" });
  Object.defineProperty(huge, "size", { value: 100_000_000_000 });
  huge.arrayBuffer = async () => assert.fail("不应读取文件");
  await assert.rejects(tokenInput(huge, true), /2 MB/);
  await assert.rejects(tokenInput(new File([new Uint8Array(2_000_001)], "x.png"), true), /2 MB/);
});

test("单帧仅对怪物开放且必须是 64×64；三种四向图集仍可用", async () => {
  const file = picture(64, 64);
  const { single, png } = await tokenInput(file, true);
  assert.equal(single, true);
  assert.equal(png.type, "image/png");
  await assert.rejects(tokenInput(file, false));
  for (const size of [32, 48, 64]) {
    if (size !== 64) await assert.rejects(tokenInput(picture(size, size), true), /64×64/);
    for (const rows of [4, 5]) {
      const atlas = picture(size * 3, size * rows);
      for (const allowed of [true, false])
        assert.equal((await tokenInput(atlas, allowed)).single, false);
    }
  }
});

test("解码前拦截伪装 PNG、动画、截断、尾随数据和异常尺寸", async () => {
  const file = picture(64, 64);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const apng = new File(
    [bytes.slice(0, 33), new Uint8Array(4), "acTL", new Uint8Array(4), bytes.slice(33)],
    "x.png",
  );
  await assert.rejects(tokenInput(apng, true), /动画/);
  for (const input of [
    new File(["abc"], "x.png", { type: "image/png" }),
    new File([file.slice(0, -1)], "x.png"),
    new File([file, "junk"], "x.png"),
    picture(192, 321),
  ]) {
    await assert.rejects(tokenInput(input, true));
  }
  new DataView(bytes.buffer).setUint32(20, 0xffffffff);
  await assert.rejects(tokenInput(new File([bytes], "x.png"), true));
});
