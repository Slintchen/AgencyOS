import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { unzipSync, zipSync, strToU8 } from "fflate";
import { inspectPack } from "../src/platform/character-packs.js";
const sample = (name: string) =>
  readFileSync(new URL(`../../web/public/downloads/${name}.zip`, import.meta.url));
test("GM publishing: both source templates round-trip with the same set of editable layers", async () => {
  for (const [name, format] of [
    ["AgencyOS-64px-example", "AgencyOS"],
    ["RPG-style-example", "RPG Maker"],
  ]) {
    const input = sample(name);
    const { info, archive } = await inspectPack(input);
    assert.equal(info.format, format);
    assert.equal(info.size, archive.length);
    assert.deepEqual(Object.keys(unzipSync(input)).sort(), Object.keys(unzipSync(archive)).sort());
  }
});
test("GM publishing requires a root declaration, an actual body for each group and matching dimensions", async () => {
  const src = unzipSync(sample("AgencyOS-64px-example"));
  const body = "parts/标准/body_p01.png";
  const data = src[body];
  const invalid = (files: Record<string, Uint8Array>) =>
    assert.rejects(inspectPack(Buffer.from(zipSync(files))), { code: "CHARPACK_INVALID" });
  await invalid({ [body]: data });
  await invalid({ ...src, "parts/组二/top_p02.png": data });
  await invalid({ ...src, "script.js": strToU8("not an image") });
  await invalid({
    ...src,
    [body]: unzipSync(sample("RPG-style-example"))["TV/Female/TV_Body_p01.png"],
  });
  await invalid({ ...src, "manifest.json": strToU8('{"format":"other"}') });
  await invalid({ ...src, "parts/标准/hair_p99_hat.png": src["parts/标准/hair_p01.png"] });
  await invalid({ ...src, "parts/标准/top_p01_hat.png": src["parts/标准/hair_p01.png"] });

  const withHat = {
    ...src,
    "parts/标准/hair_p01_hat.png": src["parts/标准/hair_p01.png"],
    "parts/标准/hair_p01_hat_c.png": src["parts/标准/hair_p01.png"],
  };
  const published = await inspectPack(Buffer.from(zipSync(withHat)));
  assert.ok("parts/标准/hair_p01_hat.png" in unzipSync(published.archive));
  assert.ok("parts/标准/hair_p01_hat_c.png" in unzipSync(published.archive));
});

// Exercise the registered API without creating a database or requiring a seeded account.
import Fastify from "fastify";
import multipart from "@fastify/multipart";
import type { Db } from "mongodb";
import { createHash } from "node:crypto";
import png from "pngjs";
import { ApiError } from "../src/platform/errors.js";
import { registerCharacterPacks } from "../src/platform/character-packs.js";

test("built-in agencyos-64px is available on a fresh deployment and protected from GM mutations", async () => {
  const app = Fastify();
  await app.register(multipart);
  app.setErrorHandler((err, _req, reply) => {
    if (!(err instanceof ApiError)) throw err;
    return reply.status(err.status).send({ code: err.code });
  });
  const db = {
    collection(name: string) {
      if (name === "platformSettings") return { findOne: async () => null };
      assert.equal(name, "characterPacks");
      return {
        find(filter: unknown) {
          assert.deepEqual(filter, { _id: { $ne: "agencyos-64px" } });
          return { sort: () => ({ toArray: async () => [] }) };
        },
      };
    },
  } as unknown as Db;
  try {
    await registerCharacterPacks(app, db);
    const catalog = await app.inject("/api/v1/character-packs");
    assert.equal(catalog.statusCode, 200);
    const { sharing, items } = catalog.json().data;
    assert.equal(sharing, false);
    assert.equal(items.length, 1);
    assert.equal(items[0].id, "agencyos-64px");
    assert.equal(items[0].format, "AgencyOS");
    assert.equal(items[0].author, "Doby");
    assert.match(items[0].license, /^CC0-1\.0/);
    assert.equal(items[0].redistributable, true);
    const zip = await app.inject("/api/v1/character-packs/agencyos-64px");
    assert.equal(zip.statusCode, 200);
    assert.equal(zip.headers["content-type"], "application/zip");
    assert.equal(zip.rawPayload.length, items[0].size);
    assert.equal(createHash("sha256").update(zip.rawPayload).digest("hex"), items[0].sha256);
    const entries = unzipSync(zip.rawPayload);
    assert.equal(Object.keys(entries).length, 38);
    assert.equal(Object.keys(entries).filter((key) => key.endsWith("_hat.png")).length, 2);
    assert.equal(Object.keys(entries).filter((key) => key.endsWith("_c.png")).length, 18);
    const body = png.PNG.sync.read(Buffer.from(entries["parts/标准/body_p01.png"]));
    for (let row = 0; row < 5; row++) {
      for (const col of row === 4 ? [1] : [0, 1, 2]) {
        const alpha = (x: number, y: number) =>
          body.data[((row * 64 + y) * 192 + col * 64 + x) * 4 + 3];
        assert.ok(Array.from({ length: 4096 }, (_, i) => alpha(i % 64, i >> 6)).some(Boolean));
      }
    }

    const deleted = await app.inject({
      method: "DELETE",
      url: "/api/v1/admin/character-packs/agencyos-64px",
    });
    assert.equal(deleted.statusCode, 409);
    assert.equal(deleted.json().code, "CHARPACK_RESERVED");
    const boundary = "aos-test-zip";
    const uploaded = await app.inject({
      method: "POST",
      url: "/api/v1/admin/character-packs",
      headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="official.zip"\r\nContent-Type: application/zip\r\n\r\n`,
        ),
        zip.rawPayload,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
    assert.equal(uploaded.statusCode, 409);
    assert.equal(uploaded.json().code, "CHARPACK_RESERVED");
  } finally {
    await app.close();
  }
});
