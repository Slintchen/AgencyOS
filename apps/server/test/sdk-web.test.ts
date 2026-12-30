import test from "node:test";
import assert from "node:assert/strict";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import Fastify from "fastify";
import { registerSdkWeb } from "../src/platform/sdk-web.js";
import { encodeStatic, selectEncoding } from "../src/platform/sdk-encoding.js";

function pack(letter: string) {
  const files = new Map([
    ["index.html", Buffer.from("<main>" + letter + "</main>")],
    ["assets/core.js", Buffer.from(letter.repeat(65536))],
    ["icon.svg", Buffer.from("<svg/>")],
  ]);
  return { files, sha256: letter.repeat(64) };
}

test("iframe resolves live archive; revalidate the document, pin imports and fail closed on swap/removal", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  const a = pack("a"),
    b = pack("b");
  let current: typeof a | undefined = a;
  registerSdkWeb(app, (id) => (id === "atlas" ? current : undefined));
  const base = "/api/module-web/atlas/";
  const get = (path: string, headers: Record<string, string> = {}) =>
    app.inject({ method: "GET", url: base + path, headers });
  const root = () => get("", { "sec-fetch-dest": "iframe" });
  const entry = await root();
  assert.equal(entry.statusCode, 302);
  assert.equal(entry.headers.location, base + `.v/${a.sha256}/`);
  assert.equal(entry.headers["cache-control"], "no-store");
  const pinned = `.v/${a.sha256}/`;
  const doc = await get(pinned);
  assert.equal(doc.headers["cache-control"], "no-cache");
  assert.equal(doc.body, "<main>a</main>");
  assert.equal((await get(pinned, { "if-none-match": String(doc.headers.etag) })).statusCode, 304);
  assert.match(
    String((await get(pinned + "icon.svg")).headers["content-security-policy"]),
    /^sandbox/,
  );
  const js = "assets/core.js";
  const script = await get(pinned + js, { "accept-encoding": "gzip, br" });
  assert.equal(script.headers["content-encoding"], "br");
  assert.match(String(script.headers.vary), /Accept-Encoding/i);
  assert.match(String(script.headers["cache-control"]), /immutable/);
  assert.deepEqual(brotliDecompressSync(script.rawPayload), a.files.get(js));
  const legacy = await get(js, { "accept-encoding": "br;q=0,gzip" });
  assert.equal(legacy.headers["cache-control"], "no-cache");
  assert.deepEqual(gunzipSync(legacy.rawPayload), a.files.get(js));
  const validators = { "if-none-match": `"other", ${legacy.headers.etag}` };
  const unchanged = await get(js, validators);
  assert.equal(unchanged.statusCode, 304);
  assert.equal(unchanged.rawPayload.length, 0);
  assert.equal((await get(js, { "accept-encoding": "*;q=0" })).statusCode, 406);
  current = b;
  assert.equal((await root()).headers.location, base + `.v/${b.sha256}/`);
  assert.equal((await get(pinned + js, validators)).statusCode, 404);
  assert.deepEqual((await get(js, validators)).rawPayload, b.files.get(js));
  current = undefined;
  assert.equal((await root()).statusCode, 404);
  assert.equal((await get(pinned, { "if-none-match": "*" })).statusCode, 404);
  current = a;
  assert.equal((await get(pinned + js, validators)).statusCode, 304);
});

test("negotiate representations and coalesce concurrent cold requests by Buffer, not pathname", async () => {
  const choose = (s: string) => selectEncoding(s, "text/javascript", 1024);
  assert.equal(choose("br;q=0.2, GZIP;q=0.8"), "gzip");
  assert.equal(choose("br;q=0,*;q=0.8"), "gzip");
  assert.equal(choose("br;q=0.8,identity;q=1"), "identity");
  assert.equal(choose("br;q=0, gzip;q=0"), "identity");
  assert.equal(selectEncoding("br", "image/png", 8192), "identity");
  const bytes = pack("a").files.get("assets/core.js")!;
  const job = encodeStatic(bytes, "br");
  assert.equal(job, encodeStatic(bytes, "br"));
  assert.notEqual(job, encodeStatic(Buffer.from(bytes), "br"));
  assert.deepEqual(brotliDecompressSync(await job), bytes);
});
