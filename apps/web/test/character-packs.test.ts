import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { unzipSync, strToU8, zipSync } from "fflate";
import { bounds, embed, extract, indexedPng } from "../src/platform/character-packs/png.ts";
import { unpack } from "../src/platform/character-packs/archive.ts";
import { clipHairAboveHat, resolveHairFile } from "../src/platform/tactical-map/hat-hair.ts";
import { adaptiveShade, recolorLayer } from "../src/platform/tactical-map/recolor.ts";
const demo = readFileSync(
  new URL("../public/downloads/AgencyOS-64px-example.zip", import.meta.url),
);
test("card: transparent bounds, palette alpha, exact ZIP, stripped or damaged payload rejected", () => {
  const data = new Uint8ClampedArray(8 * 6 * 4);
  data.set([22, 44, 200, 180], (2 * 8 + 3) * 4);
  data.set([10, 20, 30, 255], (4 * 8 + 7) * 4);
  assert.deepEqual(bounds(data, 8, 6), { x: 3, y: 2, w: 5, h: 3 });
  const png = indexedPng(data, 8, 6)!;
  assert.equal(png[25], 3);
  assert.throws(() => extract(png), /原图/);
  const card = embed(png, demo);
  assert.deepEqual(extract(card), new Uint8Array(demo));
  card[card.length - 22] ^= 3;
  assert.throws(() => extract(card), /损坏/);
  const gradient = new Uint8ClampedArray(4 * 257);
  for (let i = 0; i <= 256; i++) gradient.set([i % 256, i >> 8, 0, 255], i * 4);
  assert.equal(indexedPng(gradient, 257, 1), undefined);
});
test("local archive requires root declaration, valid body and in-canvas offsets, and opts out of sharing by default", () => {
  const files = unzipSync(demo);
  const manifest = { format: "AgencyOS", name: "test", author: "test", id: "test" };
  files["manifest.json"] = strToU8(JSON.stringify(manifest));
  assert.equal(unpack(zipSync(files)).manifest.redistributable, false);
  files["layout.json"] = strToU8(
    JSON.stringify({ version: 1, crops: Array(6).fill({ x: 192, y: 1, w: 1, h: 1, webp: false }) }),
  );
  assert.throws(() => unpack(zipSync(files)), /裁切/);
  delete files["layout.json"];
  delete files["parts/标准/body_p01.png"];
  assert.throws(() => unpack(zipSync(files)), /素体/);
  delete files["manifest.json"];
  assert.throws(() => unpack(zipSync(files)), /根目录/);
});
test("hat hair variants: unpack validates optional _hat/_hat_c hair layers and rejects invalid targets", () => {
  const files = unzipSync(demo);
  const hair = files["parts/标准/hair_p01.png"];
  assert.ok(hair);
  const withHat = {
    ...files,
    "parts/标准/hair_p01_hat.png": hair,
    "parts/标准/hair_p01_hat_c.png": hair,
  };
  const unpacked = unpack(zipSync(withHat));
  const hatLayer = unpacked.parts.find((p) => p.path === "parts/标准/hair_p01_hat.png");
  const hatMask = unpacked.parts.find((p) => p.path === "parts/标准/hair_p01_hat_c.png");
  assert.equal(hatLayer?.hat, true);
  assert.equal(hatLayer?.mask, false);
  assert.equal(hatMask?.hat, true);
  assert.equal(hatMask?.mask, true);

  assert.throws(
    () => unpack(zipSync({ ...files, "parts/标准/hair_p99_hat.png": hair })),
    /基础发型/,
  );
  assert.throws(
    () => unpack(zipSync({ ...files, "parts/标准/top_p01_hat.png": hair })),
    /只有发型/,
  );
  assert.throws(
    () => unpack(zipSync({ ...files, "parts/标准/hair_p01_hat_c.png": hair })),
    /调色蒙版/,
  );
});
test("hat hair helpers: prefers explicit _hat variant, falls back to above-hat clipping for rows 0-4", () => {
  const base = { name: "TV_FrontHair1_p1.png" };
  const variant = { name: "TV_FrontHair1_p1_hat.png" };
  const files = new Map([
    [base.name, base],
    [variant.name, variant],
  ]);
  assert.deepEqual(resolveHairFile(files, "FrontHair1", base, false), {
    file: base,
    usesHatVariant: false,
  });
  assert.deepEqual(resolveHairFile(files, "FrontHair1", base, true), {
    file: variant,
    usesHatVariant: true,
  });
  assert.deepEqual(resolveHairFile(new Map([[base.name, base]]), "FrontHair1", base, true), {
    file: base,
    usesHatVariant: false,
  });

  // 192x320 sheet: test upright row 0 col 1 and horizontal downed row 4 col 1
  const width = 192;
  const size = 64;
  const hairData = new Uint8ClampedArray(width * 320 * 4);
  const hatData = new Uint8ClampedArray(width * 320 * 4);
  const put = (buf: Uint8ClampedArray, x: number, y: number) => {
    const i = (y * width + x) * 4;
    buf[i] = 200;
    buf[i + 1] = 150;
    buf[i + 2] = 100;
    buf[i + 3] = 255;
  };
  const alpha = (buf: Uint8ClampedArray, x: number, y: number) => buf[(y * width + x) * 4 + 3];

  // Row 0 col 1 (x0=64, y0=0): hat covers x=20..40, y=14..24
  for (let x = 20; x <= 40; x++) {
    for (let y = 14; y <= 24; y++) put(hatData, 64 + x, y);
  }
  put(hairData, 64 + 30, 10); // spiky hair above hat crown -> MUST be clipped
  put(hairData, 64 + 30, 26); // bangs below hat brim -> MUST stay
  put(hairData, 64 + 45, 18); // ponytail outside hat width -> MUST stay

  // Row 4 col 1 (x0=64, y0=256): downed hat covers y=20..40, x=10..20
  for (let y = 20; y <= 40; y++) {
    for (let x = 10; x <= 20; x++) put(hatData, 64 + x, 256 + y);
  }
  put(hairData, 64 + 8, 256 + 30); // hair sticking left of downed hat -> MUST be clipped
  put(hairData, 64 + 24, 256 + 30); // bangs right of downed brim -> MUST stay
  put(hairData, 64 + 14, 256 + 44); // ponytail below downed hat -> MUST stay

  clipHairAboveHat(hairData, hatData, width, size, 5);
  assert.equal(alpha(hairData, 64 + 30, 10), 0);
  assert.equal(alpha(hairData, 64 + 30, 26), 255);
  assert.equal(alpha(hairData, 64 + 45, 18), 255);
  assert.equal(alpha(hairData, 64 + 8, 256 + 30), 0);
  assert.equal(alpha(hairData, 64 + 24, 256 + 30), 255);
  assert.equal(alpha(hairData, 64 + 14, 256 + 44), 255);
});
test("recolor helpers: preserves unmasked/disabled regions and normalizes dark/light native layers", () => {
  // 4 pixels: px0=dark shadow of primary, px1=highlight of primary, px2=secondary accent, px3=unmasked
  const pixels = new Uint8ClampedArray([
    28,
    30,
    38,
    255, // dark obsidian hair shadow
    84,
    90,
    108,
    255, // dark obsidian hair highlight
    190,
    150,
    60,
    255, // gold accent trim
    240,
    220,
    200,
    255, // unmasked detail
  ]);
  const mask = new Uint8ClampedArray([
    255,
    0,
    0,
    255, // primary (2 px)
    255,
    0,
    0,
    255, // primary
    0,
    255,
    0,
    255, // secondary (1 px)
    0,
    0,
    0,
    0, // transparent = unmasked
  ]);

  // Skipping primary (undefined) while tinting secondary leaves primary + unmasked untouched
  const partial = new Uint8ClampedArray(pixels);
  recolorLayer(partial, mask, [undefined, "#30a0ff"], true);
  assert.deepEqual([...partial.subarray(0, 8)], [...pixels.subarray(0, 8)]);
  assert.deepEqual([...partial.subarray(12, 16)], [...pixels.subarray(12, 16)]);
  assert.ok(partial[10] > partial[8], "secondary accent should shift blue");

  // Adaptive mode lifts dark obsidian pixels cleanly into bright pink without crushing luminance
  const adaptive = new Uint8ClampedArray(pixels);
  recolorLayer(adaptive, mask, ["#f48fb1", undefined], true);
  assert.ok(adaptive[4] > 230 && adaptive[4] > adaptive[5], "highlight should be bright pink");
  assert.ok(adaptive[0] < adaptive[4], "shadow stays darker than highlight");
  assert.deepEqual([...adaptive.subarray(8, 16)], [...pixels.subarray(8, 16)]);

  // Dark target color still gets readable highlight lift at t=1
  const [hr, hg, hb] = adaptiveShade("#202430", 1);
  assert.ok(hr > 0x20 && hg > 0x24 && hb > 0x30);

  // Outfit layout accepts both legacy 4-color and new 6-color (cloak + accessory) arrays
  const baseFiles = unzipSync(demo);
  const crops = Object.keys(baseFiles)
    .filter((k) => k !== "manifest.json")
    .map((path) => ({ path, x: 0, y: 0, w: 192, h: 320, webp: false }));
  const makeLayout = (colors: string[], tinted?: boolean[]) =>
    strToU8(
      JSON.stringify({
        version: 1,
        crops,
        outfit: { group: "标准", picked: { Body: 1 }, colors, ...(tinted ? { tinted } : {}) },
      }),
    );
  const legacy = unpack(
    zipSync({
      ...baseFiles,
      "layout.json": makeLayout(["#f2c7a4", "#78513c", "#39779b", "#dfa449"]),
    }),
  );
  assert.equal(legacy.outfit?.colors.length, 4);
  const six = unpack(
    zipSync({
      ...baseFiles,
      "layout.json": makeLayout(
        ["#f2c7a4", "#78513c", "#39779b", "#dfa449", "#8f2d3e", "#9b5d34"],
        [false, true, true, false, true, false],
      ),
    }),
  );
  assert.equal(six.outfit?.colors.length, 6);
  assert.deepEqual(six.outfit?.tinted, [false, true, true, false, true, false]);
  assert.throws(
    () =>
      unpack(
        zipSync({
          ...baseFiles,
          "layout.json": makeLayout(["#f2c7a4", "#78513c", "#39779b", "#dfa449", "#8f2d3e"]),
        }),
      ),
    /角色搭配/,
  );
});
