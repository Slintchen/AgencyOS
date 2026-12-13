import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { buildApp } from "../src/app.js";

// The token catalog: each account keeps generated tokens (recipes) and uploaded PNG sprite
// sheets, with separate quotas; an uploaded sheet is addressed by its SHA-256 and cacheable.
const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const password = "token-library-password";

function chunk(type: string, data: Buffer) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}
/** A real RGBA PNG of the given size, filled with one byte value so sheets differ. */
function png(width: number, height: number, fill = 0) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const row = Buffer.alloc(1 + width * 4, fill);
  row[0] = 0;
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const dataUrl = (bytes: Buffer) => "data:image/png;base64," + bytes.toString("base64");
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function serve(t: test.TestContext) {
  const dbName = "triangle_tokens_" + randomUUID().replaceAll("-", "");
  const built = await buildApp({ mongoUri, dbName, logger: false });
  const { app, db } = built;
  t.after(async () => {
    try {
      assert.match(db.databaseName, /^triangle_tokens_[a-f0-9]{32}$/);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const req = (
    method: string,
    path: string,
    token?: string,
    payload?: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method: method as "GET",
      url: "/api/v1" + path,
      headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...headers },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const data = (r: Awaited<ReturnType<typeof req>>, status = 200) => {
    assert.equal(r.statusCode, status, r.body);
    return r.json().data;
  };
  const fails = (r: Awaited<ReturnType<typeof req>>, status: number, code: string) => {
    assert.equal(r.statusCode, status, r.body);
    assert.equal(r.json().error.code, code, r.body);
  };
  const account = async (name: string) => {
    const email = name + "@tokens.test";
    data(
      await req("POST", "/auth/register", undefined, { email, displayName: name, password }),
      201,
    );
    return data(await req("POST", "/auth/login", undefined, { email, password })).token as string;
  };
  return { ...built, req, data, fails, account };
}

test("棋子目录：生成的棋子按配方保存，上传的序列帧按哈希读取", { timeout: 60000 }, async (t) => {
  const { req, data, fails, account } = await serve(t);
  const alice = await account("alice");
  const bob = await account("bob");

  fails(await req("GET", "/tokens"), 401, "UNAUTHENTICATED");
  const empty = data(await req("GET", "/tokens", alice));
  assert.deepEqual(empty.items, []);
  assert.deepEqual(empty.counts, { generated: 0, uploaded: 0 });
  assert.equal(empty.limits.generated, 50);
  assert.equal(empty.limits.uploaded, 10);

  const lpc = data(
    await req("POST", "/tokens", alice, {
      kind: "generated",
      name: " 侦探 ",
      sprite: "lpc1:male:messy:shirt:pants:boots:1:2:3:4",
    }),
    201,
  );
  assert.equal(lpc.name, "侦探");
  assert.equal(lpc.style, "lpc");
  assert.equal(lpc.frame, 64);
  assert.equal(lpc.recipe, "lpc1:male:messy:shirt:pants:boots:1:2:3:4");
  assert.equal(lpc.imageUrl, undefined);
  const mini = data(
    await req("POST", "/tokens", alice, {
      kind: "generated",
      name: "小助手",
      sprite: "mini1:1:0:2:0:1:3:4:5",
    }),
    201,
  );
  assert.equal(mini.style, "mini");
  assert.equal(mini.frame, 32);

  fails(
    await req("POST", "/tokens", alice, { kind: "generated", name: "坏", sprite: "lpc1:<script>" }),
    400,
    "TOKEN_SPRITE",
  );
  fails(
    await req("POST", "/tokens", alice, {
      kind: "generated",
      name: "坏",
      sprite: dataUrl(png(96, 160)),
    }),
    400,
    "TOKEN_SPRITE",
  );
  fails(
    await req("POST", "/tokens", alice, {
      kind: "uploaded",
      name: "歪",
      sprite: dataUrl(png(96, 128)),
    }),
    400,
    "TOKEN_SPRITE",
  );
  fails(
    await req("POST", "/tokens", alice, {
      kind: "uploaded",
      name: "假",
      sprite: "data:image/png;base64," + Buffer.from("not a png at all, really").toString("base64"),
    }),
    400,
    "TOKEN_SPRITE",
  );
  fails(
    await req("POST", "/tokens", alice, {
      kind: "generated",
      name: "",
      sprite: "mini1:0:0:0:0:0:0:0:0",
    }),
    400,
    "VALIDATION_ERROR",
  );

  const sheet = png(192, 320, 7);
  const up = data(
    await req("POST", "/tokens", alice, {
      kind: "uploaded",
      name: "调查员",
      sprite: dataUrl(sheet),
    }),
    201,
  );
  assert.equal(up.style, "png");
  assert.equal(up.frame, 64);
  assert.equal(up.sha256, sha(sheet));
  assert.equal(up.size, sheet.length);
  assert.equal(up.imageUrl, `/api/v1/tokens/${up.id}/image?v=${sha(sheet)}`);

  const list = data(await req("GET", "/tokens", alice));
  assert.deepEqual(
    list.items.map((i: { id: string }) => i.id),
    [up.id, mini.id, lpc.id],
  );
  assert.deepEqual(list.counts, { generated: 2, uploaded: 1 });

  // The image, addressed by its hash, is immutable and revalidates by ETag.
  const image = await req("GET", up.imageUrl.slice("/api/v1".length), alice);
  assert.equal(image.statusCode, 200);
  assert.equal(image.headers["content-type"], "image/png");
  assert.match(String(image.headers["cache-control"]), /immutable/);
  assert.deepEqual(image.rawPayload, sheet);
  const again = await req("GET", `/tokens/${up.id}/image`, alice, undefined, {
    "if-none-match": `"${sha(sheet)}"`,
  });
  assert.equal(again.statusCode, 304);
  assert.match(String(again.headers["cache-control"]), /no-cache/);
  fails(await req("GET", `/tokens/${lpc.id}/image`, alice), 404, "TOKEN_NOT_FOUND");

  // Only the owner sees, changes or removes a token.
  assert.deepEqual(data(await req("GET", "/tokens", bob)).items, []);
  fails(await req("GET", `/tokens/${up.id}/image`, bob), 404, "TOKEN_NOT_FOUND");
  fails(await req("PATCH", `/tokens/${lpc.id}`, bob, { name: "抢" }), 404, "TOKEN_NOT_FOUND");
  fails(await req("DELETE", `/tokens/${lpc.id}`, bob), 404, "TOKEN_NOT_FOUND");

  // Rename and swap the recipe; a sprite of the other kind is refused.
  const renamed = data(
    await req("PATCH", `/tokens/${lpc.id}`, alice, {
      name: "老侦探",
      sprite: "lpc1:male:bald:shirt:pants:boots:0:0:0:0",
      version: 1,
    }),
  );
  assert.equal(renamed.name, "老侦探");
  assert.equal(renamed.version, 2);
  assert.equal(renamed.recipe, "lpc1:male:bald:shirt:pants:boots:0:0:0:0");
  fails(
    await req("PATCH", `/tokens/${lpc.id}`, alice, { name: "旧", version: 1 }),
    409,
    "TOKEN_VERSION",
  );
  fails(
    await req("PATCH", `/tokens/${lpc.id}`, alice, { sprite: dataUrl(png(96, 160)) }),
    400,
    "TOKEN_KIND",
  );
  fails(
    await req("PATCH", `/tokens/${up.id}`, alice, { sprite: "mini1:0:0:0:0:0:0:0:0" }),
    400,
    "TOKEN_KIND",
  );

  // A new sheet gets a new hash; the old image URL is stale.
  const next = png(96, 160, 9);
  const swapped = data(await req("PATCH", `/tokens/${up.id}`, alice, { sprite: dataUrl(next) }));
  assert.equal(swapped.sha256, sha(next));
  assert.equal(swapped.frame, 32);
  fails(await req("GET", up.imageUrl.slice("/api/v1".length), alice), 409, "TOKEN_STALE");

  assert.deepEqual(data(await req("DELETE", `/tokens/${mini.id}`, alice)), { deleted: true });
  fails(await req("DELETE", `/tokens/${mini.id}`, alice), 404, "TOKEN_NOT_FOUND");
  assert.deepEqual(data(await req("GET", "/tokens", alice)).counts, { generated: 1, uploaded: 1 });
});

test(
  "棋子目录：生成 50 个、上传 10 个，两类互不占用，同时保存也不超出",
  { timeout: 120000 },
  async (t) => {
    const { req, data, fails, account } = await serve(t);
    const carol = await account("carol");
    const make = (i: number) =>
      req("POST", "/tokens", carol, {
        kind: "generated",
        name: "棋子 " + i,
        sprite: `mini1:${i % 6}:0:0:0:0:0:0:0`,
      });
    // More saves at once than places left: exactly 50 succeed.
    const results = await Promise.all(Array.from({ length: 56 }, (_, i) => make(i)));
    assert.equal(results.filter((r) => r.statusCode === 201).length, 50);
    for (const r of results.filter((r) => r.statusCode !== 201)) {
      assert.equal(r.statusCode, 409, r.body);
      assert.equal(r.json().error.code, "TOKEN_LIMIT");
      assert.match(r.json().error.message, /50/);
    }
    // Uploads have their own ten places.
    const uploads = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        req("POST", "/tokens", carol, {
          kind: "uploaded",
          name: "图 " + i,
          sprite: dataUrl(png(96, 160, i)),
        }),
      ),
    );
    assert.equal(uploads.filter((r) => r.statusCode === 201).length, 10);
    const listed = data(await req("GET", "/tokens", carol));
    assert.deepEqual(listed.counts, { generated: 50, uploaded: 10 });
    // A freed place can be taken again.
    const one = listed.items.find((i: { kind: string }) => i.kind === "uploaded");
    data(await req("DELETE", `/tokens/${one.id}`, carol));
    data(
      await req("POST", "/tokens", carol, {
        kind: "uploaded",
        name: "补上",
        sprite: dataUrl(png(96, 160, 99)),
      }),
      201,
    );
    fails(
      await req("POST", "/tokens", carol, {
        kind: "uploaded",
        name: "多了",
        sprite: dataUrl(png(96, 160, 98)),
      }),
      409,
      "TOKEN_LIMIT",
    );
    // An oversized PNG is refused before it takes a place.
    const big = Buffer.concat([png(96, 160), Buffer.alloc(310 * 1024)]);
    fails(
      await req("POST", "/tokens", carol, { kind: "uploaded", name: "大", sprite: dataUrl(big) }),
      413,
      "TOKEN_TOO_LARGE",
    );
  },
);
