import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { unzipSync, strToU8, zipSync } from "fflate";
import { bounds, embed, extract, indexedPng } from "../src/platform/character-packs/png.ts";
import { unpack } from "../src/platform/character-packs/archive.ts";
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
