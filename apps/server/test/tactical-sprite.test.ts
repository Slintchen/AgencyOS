import assert from "node:assert/strict";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";
import png from "pngjs";
import { apply } from "../src/platform/tactical-actions.js";
import { blankGame, tacticalRequest, type Context } from "../src/platform/tactical-model.js";

const host: Context = {
  user: "dm",
  host: true,
  active: true,
  policy: {},
  players: ["player"],
  cards: [
    { id: "wolf", name: "狼" },
    { id: "hero", owner: "player", name: "甲" },
  ],
};
const player = { ...host, user: "player", host: false };
const url = (bytes: Buffer) => "data:image/png;base64," + bytes.toString("base64");
const design = (sprite: string, id = "wolf") => ({ op: "design" as const, id, sprite });
function reject(sprite: string) {
  const g = blankGame(host.policy);
  assert.throws(() => apply(g, design(sprite), host), { code: "TACTICAL_RULE", status: 409 });
  assert.deepEqual(g.designs, []);
  assert.equal(g.version, 0);
}

function chunk(type: string, data: Buffer = Buffer.alloc(0)) {
  const bytes = Buffer.alloc(12 + data.length);
  bytes.writeUInt32BE(data.length);
  bytes.write(type, 4);
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}
const sample = png.PNG.sync.write(new png.PNG({ width: 96, height: 160, fill: true }));
const signature = sample.subarray(0, 8);
const header = sample.subarray(8, 33);
const end = chunk("IEND");
const raw = Buffer.alloc((96 * 4 + 1) * 160);
const compressed = deflateSync(raw);
const idat = chunk("IDAT", compressed);
const sheet = (...chunks: Buffer[]) => url(Buffer.concat([signature, header, ...chunks, end]));

test("design preserves full PNG sheets, authorizes the owner or host, and still supports clearing", () => {
  const g = blankGame(host.policy);
  const large = url(png.PNG.sync.write(new png.PNG({ width: 192, height: 320, fill: true })));
  assert.throws(() => apply(g, design("invalid"), player), { code: "TACTICAL_FORBIDDEN" });
  apply(g, design(large), host);
  apply(g, design(url(sample), "hero"), player);
  assert.throws(() => apply(g, design("invalid"), host), { code: "TACTICAL_RULE" });
  assert.deepEqual(g.designs, [
    { id: "wolf", sprite: large },
    { id: "hero", sprite: url(sample) },
  ]);
  apply(g, design(""), host);
  assert.equal(g.designs[0].sprite, undefined);
});

test("design requires canonical base64 and keeps the 420000-character limit including the prefix", () => {
  const g = blankGame(host.policy);
  const overhead = signature.length + header.length + idat.length + end.length + 12;
  const sized = (length: number) =>
    sheet(chunk("tEXt", Buffer.from("a\0" + "x".repeat(length - overhead - 2))), idat);
  const fit = sized(314_982);
  assert.equal(fit.length, 419_998);
  apply(g, design(fit), host);
  assert.equal(g.designs[0].sprite, fit);
  const over = sized(314_983);
  assert.equal(tacticalRequest.safeParse({ version: 0, action: design(over) }).success, false);
  reject(over);
  const good = url(sample);
  for (const bad of [good + "=", good + "\n", good.replace(",", ", "), good.replace("png", "jpeg")])
    reject(bad);
});

test("design accepts indexed Adam7 sheets but bounds their inflation before decoding", () => {
  const ihdr = Buffer.from(header.subarray(8, 21));
  ihdr.set([8, 3, 0, 0, 1], 8);
  const indexed = (length: number) =>
    url(
      Buffer.concat([
        signature,
        chunk("IHDR", ihdr),
        chunk("PLTE", Buffer.from([12, 34, 56])),
        chunk("tRNS", Buffer.from([128])),
        chunk("IDAT", deflateSync(Buffer.alloc(length))),
        end,
      ]),
    );
  // One palette index per pixel, plus a filter byte per row in each Adam7 pass.
  const valid = indexed(96 * 160 + 20 + 20 + 20 + 40 + 40 + 80 + 80);
  const g = blankGame(host.policy);
  apply(g, design(valid), host);
  assert.equal(g.designs[0].sprite, valid);
  reject(indexed(1_000_000));
});

test("design rejects partial, malformed, animated or unsupported PNG containers", () => {
  const broken = chunk("tEXt", Buffer.from("a\0note"));
  broken[8] ^= 1;
  const wrongDepth = Buffer.from(header.subarray(8, 21));
  wrongDepth[8] = 4;
  for (const bad of [
    url(png.PNG.sync.write(new png.PNG({ width: 64, height: 64, fill: true }))),
    url(sample.subarray(0, 33)),
    url(sample.subarray(0, -12)),
    url(Buffer.concat([sample, end])),
    url(Buffer.concat([signature, chunk("IHDR", wrongDepth), idat, end])),
    sheet(header, idat),
    sheet(),
    sheet(broken, idat),
    sheet(chunk("acTL", Buffer.alloc(8)), idat),
    sheet(chunk("fcTL", Buffer.alloc(26)), idat),
    sheet(idat, chunk("fdAT", Buffer.alloc(4))),
    sheet(idat, chunk("tEXt", Buffer.from("a\0note")), chunk("IDAT")),
  ])
    reject(bad);
});

test("design validates a single complete, bounded image stream and decodes its pixel filters", () => {
  const g = blankGame(host.policy);
  const split = sheet(
    chunk("IDAT", compressed.subarray(0, 7)),
    chunk("IDAT", compressed.subarray(7)),
  );
  apply(g, design(split), host);
  assert.equal(g.designs[0].sprite, split);
  const invalidFilter = Buffer.from(raw);
  invalidFilter[0] = 5;
  for (const data of [
    compressed.subarray(0, -1),
    Buffer.concat([compressed, compressed]),
    deflateSync(invalidFilter),
    deflateSync(raw.subarray(1)),
    deflateSync(Buffer.alloc(raw.length + 1)),
    deflateSync(Buffer.alloc(1_000_000)),
  ])
    reject(sheet(chunk("IDAT", data)));
});
