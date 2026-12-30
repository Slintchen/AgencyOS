import assert from "node:assert/strict";
import test from "node:test";
import { MusicError } from "../src/platform/music/kernel.js";
import { createNetease, neteaseId } from "../src/platform/music/netease.js";

const song = (id: number | string) => ({ id, name: `Track ${id}` });
const search = { kind: "search", input: "Bell" } as const;
const fails = (reason: MusicError["reason"]) => (error: unknown) =>
  error instanceof MusicError && error.reason === reason && error.message === reason;

test("netease: only extract unambiguous IDs of the requested kind", () => {
  for (const url of [
    " 123 ",
    "http://music.163.com/song?id=123&userid=42",
    "https://music.163.com/#/song?id=123",
    "https://y.music.163.com/m/song?id=123&uct2=abc",
    "https://music.163.com/m/#/song/123",
  ]) {
    assert.equal(neteaseId(url, "song"), "123");
    assert.equal(neteaseId(url.replace("song", "playlist"), "playlist"), "123");
  }
  for (const input of [
    "0",
    "0123",
    "1234567890123456789",
    "ftp://music.163.com/song?id=123",
    "https://music.163.com.evil.invalid/song?id=123",
    "https://name@music.163.com/song?id=123",
    "https://music.163.com:8443/song?id=123",
    "https://music.163.com/playlist?id=123",
    "https://music.163.com/song?id=123&id=124",
    "https://music.163.com/song/123?id=124",
    "https://music.163.com/song?id=123&padding=" + "x".repeat(500),
  ])
    assert.equal(neteaseId(input, "song"), null);
});

test("netease: anonymous fixed GETs, preserve search text as data, reuse only public metadata", async () => {
  const calls: URL[] = [];
  const client = createNetease(async (input, init) => {
    const url = new URL(String(input));
    calls.push(url);
    assert.equal(url.origin, "https://music.163.com");
    assert.equal(init?.method, "GET");
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.redirect, "error");
    assert.ok(init?.signal);
    assert.equal(init?.headers, undefined);
    assert.equal(init?.body, undefined);
    if (url.pathname === "/api/search/get/")
      return Response.json({
        code: 200,
        result: {
          songCount: 60,
          songs: [
            {
              ...song(4),
              artists: [{ name: "A" }, { name: "B" }],
              album: { name: "C" },
              duration: 123456,
              fee: 1,
              url: "not public metadata",
            },
            song(4),
            { ...song(7), ar: [{ name: "X" }], al: { name: "Y" }, dt: 86400000 },
          ],
        },
      });
    return Response.json({ songs: [song(9), song("123456789012345678")] });
  });
  const input = "A & type=5?乐";
  const result = await client.browse({ kind: "search", input });
  assert.deepEqual(Object.fromEntries(calls[0].searchParams), {
    s: input,
    type: "1",
    limit: "30",
    offset: "0",
  });
  assert.deepEqual(result, {
    name: input,
    truncated: true,
    tracks: [
      { id: "4", title: "Track 4", artist: "A / B", album: "C", duration: 123.456 },
      { id: "7", title: "Track 7", artist: "X", album: "Y", duration: 86400 },
    ],
  });
  result.tracks[0].title = "mutation";
  const tracks = await client.details(["7", "123456789012345678", "4", "9", "4"]);
  assert.equal(calls[1].pathname, "/api/song/detail/");
  assert.equal(calls[1].searchParams.get("ids"), "[123456789012345678,9]");
  assert.deepEqual(
    tracks.map((track) => track.id),
    ["7", "123456789012345678", "4", "9"],
  );
  assert.equal(tracks[2].title, "Track 4");
  tracks[2].title = "changed";
  assert.equal((await client.browse({ kind: "song", input: "4" })).name, "Track 4");
  assert.equal(calls.length, 2);
});

test("netease: strip share parameters, cap first 100 playlist and 30 search entries", async () => {
  const rows = Array.from({ length: 102 }, (_, i) => song(i + 1));
  const calls: string[] = [];
  const client = createNetease(async (url) => {
    calls.push(String(url));
    return Response.json({ result: { name: "x".repeat(101), tracks: rows, songs: rows } });
  });
  const list = await client.browse({
    kind: "playlist",
    input: "http://y.music.163.com/m/playlist?id=19723756&userId=12",
  });
  assert.deepEqual(calls, ["https://music.163.com/api/playlist/detail?id=19723756"]);
  assert.equal(list.name.length, 100);
  assert.equal(list.tracks.length, 100);
  assert.equal(list.truncated, true);
  const result = await client.browse(search);
  assert.equal(result.tracks.length, 30);
  assert.equal(result.truncated, true);
});

test("netease: discard invalid entries and normalize optional fields", async () => {
  const long = "A".repeat(101);
  const songs = [
    null,
    song("0001"),
    song(Number.MAX_SAFE_INTEGER + 1),
    { id: 1, name: " " },
    { id: 2, name: long, artists: [{ name: long }], al: { name: long }, duration: 86400001 },
    { ...song(3), dt: -1 },
  ];
  const client = createNetease(async () => Response.json({ result: { songs } }));
  const page = await client.browse(search);
  const short = long.slice(0, 100);
  assert.deepEqual(page.tracks, [
    { id: "2", title: short, artist: short, album: short, duration: null },
    { id: "3", title: "Track 3", artist: "", album: "", duration: null },
  ]);
});

test("netease: reject malformed requests locally and reject incomplete detail batches atomically", async () => {
  let calls = 0;
  const client = createNetease(async () => {
    calls++;
    return Response.json({ songs: [song(1), song(3)] });
  });
  await assert.rejects(
    client.browse({ kind: "song", input: "https://example.com" }),
    fails("reference"),
  );
  for (const input of [" ", "x".repeat(101)])
    await assert.rejects(client.browse({ kind: "search", input }), fails("reference"));
  await assert.rejects(client.details(["1,2"]), fails("reference"));
  await assert.rejects(client.details(Array(31).fill("1")), fails("capacity"));
  assert.equal(calls, 0);
  await assert.rejects(client.details(["1", "2"]), fails("reference"));
  await client.details(["1"]);
  assert.equal(calls, 2);
});

test("netease: coalesce inflight GETs, bound concurrency and expire sanitized previews", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  let calls = 0;
  const client = createNetease(async () => {
    calls++;
    return Response.json({ result: { songCount: 0 } });
  });
  const pages = ["A", "B", "C", "D", "A"].map((input) => client.browse({ kind: "search", input }));
  await assert.rejects(client.browse(search), fails("rate"));
  await Promise.all(pages);
  await client.browse({ kind: "search", input: "A" });
  assert.equal(calls, 4);
  t.mock.timers.tick(61_000);
  await client.browse({ kind: "search", input: "A" });
  assert.equal(calls, 5);
  for (let i = 0; i < 32; i++) await client.browse({ kind: "search", input: String(i) });
  await client.browse({ kind: "search", input: "A" });
  assert.equal(calls, 38);
});

test("netease: upstream errors, oversize bodies and redirects never leak details or poison cache", async () => {
  const valid = JSON.stringify({ result: { songs: [] } });
  const client = createNetease(async () => {
    const response = responses.shift();
    if (!response) throw new Error("private upstream error");
    return response;
  });
  const responses = [
    new Response(null, { status: 429 }),
    Response.json({ code: 429 }),
    Response.redirect("https://example.invalid/"),
    new Response("private body", { status: 500 }),
    new Response("private malformed json"),
    Response.json({ code: 400, result: { songs: [] } }),
    new Response(valid, { headers: { "Content-Length": "10000000" } }),
    new Response(valid + " ".repeat(4 * 1024 * 1024)),
  ];
  await assert.rejects(client.browse(search), fails("rate"));
  await assert.rejects(client.browse(search), fails("rate"));
  while (responses.length) await assert.rejects(client.browse(search), fails("unavailable"));
  await assert.rejects(client.browse(search), fails("unavailable"));
});

test("netease: abort a stalled upstream and release its inflight slot", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const client = createNetease(async (_, init) => {
    if (calls++) return Response.json({ songs: [song(1)] });
    return new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("private timeout")));
    });
  });
  const result = client.details(["1"]);
  t.mock.timers.tick(8001);
  await assert.rejects(result, fails("unavailable"));
  assert.equal((await client.details(["1"]))[0].id, "1");
  assert.equal(calls, 2);
});

test("netease: the same deadline covers a stalled response body", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = createNetease(async () => new Response(new ReadableStream()));
  const result = client.browse(search);
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(8001);
  await assert.rejects(result, fails("unavailable"));
});
