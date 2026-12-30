import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { musicLibrary } from "../src/platform/music/library.js";
import { data, fails, startCandidate } from "./fixtures/music-candidate.js";
import { command } from "./fixtures/music-client.js";

const track = { id: "10001", title: "Bell", duration: 60, path: "/room/signal.wav" };
const config = {
  version: 1,
  license: "public-direct-playback",
  origin: "https://audio.invalid",
  tracks: [track],
};

test("music library: require an explicit grant, canonical origin and unambiguous public paths", () => {
  for (const origin of [
    "http://audio.invalid",
    "https://name@audio.invalid",
    "https://audio.invalid/foo",
  ])
    assert.throws(() => musicLibrary({ ...config, origin }));
  for (const path of [
    "//other.invalid/x",
    "/a/../b",
    "/a?token=x",
    "/a#b",
    "https://other.invalid/x",
  ])
    assert.throws(() => musicLibrary({ ...config, tracks: [{ ...track, path }] }));
  assert.throws(() => musicLibrary({ ...config, tracks: [track, track] }));
  assert.throws(() => musicLibrary({ ...config, license: "personal" }));
});

test("music library: production manifest, two APIs, equal legacy ID, no media URL in state", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "agency-library-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "catalog.json");
  await writeFile(file, JSON.stringify(config));
  const { actor, investigation, db } = await startCandidate(t, undefined, file);
  const [kp, player, other] = await Promise.all(["keeper", "listener", "other"].map(actor));
  const id = await investigation(kp.id, [player.id]);
  const legacy = `/coc7/scenarios/${id}/music`;
  const old = randomUUID();
  const rows = db.collection<{
    _id: string;
    tracks: { id: string; songId: string; title: string; duration?: number }[];
    version: number;
    currentId: string;
    playing: boolean;
    position: number;
    loop: boolean;
    startedAt: null;
    updatedAt: Date;
  }>("coc7Music");
  await rows.insertOne({
    _id: id,
    version: 1,
    tracks: [{ id: old, songId: track.id, title: "legacy" }],
    currentId: old,
    playing: false,
    position: 0,
    loop: false,
    startedAt: null,
    updatedAt: new Date(),
  });
  assert.ok(
    (await kp.request("GET", "/protocol"))
      .json()
      .data.capabilities.includes("tables.music-library-v1"),
  );
  const host = kp.at(id);
  for (const input of [track.id, "library:404", config.origin + track.path])
    fails(
      await host.command(command(1, "add", { input, title: "alias" })),
      400,
      "TABLE_MUSIC_REFERENCE",
    );
  data(await host.command(command(1, "add", { input: "library:10001", title: "alias" })));
  const queue = data(await host.queue());
  const current = queue.tracks[1].id;
  assert.deepEqual(queue.tracks, [
    { id: old, title: "legacy" },
    { id: current, title: "alias" },
  ]);
  const stored = await rows.findOne({ _id: id });
  assert.equal(stored?.tracks[1].duration, 60);
  assert.doesNotMatch(JSON.stringify(stored), /audio\.invalid|signal\.wav/);
  fails(
    await player.request("GET", `${legacy}/tracks/${old}/source`),
    503,
    "COC_MUSIC_UNAVAILABLE",
  );
  fails(await player.at(id).source(current), 409, "TABLE_MUSIC_CURRENT");
  data(await host.command(command(2, "select", { trackId: current })));
  data(await host.command(command(3, "play")));
  fails(await other.at(id).source(current), 403, "TABLE_MUSIC_SEAT");
  assert.equal(data(await player.at(id).source(current)).url, config.origin + track.path);
  const source = data(await player.request("GET", `${legacy}/tracks/${current}/source`));
  assert.deepEqual(source, {
    provider: "library",
    songId: "library:10001",
    url: config.origin + track.path,
  });
  const view = await player.request("GET", legacy);
  assert.equal(data(view).provider, "library");
  assert.equal(data(view).providerConfigured, true);
  assert.doesNotMatch(view.body, /audio\.invalid|duration|signal\.wav/);
});

test("music library: invalid deployment keeps the API available without provider fallback", async (t) => {
  const { actor, investigation } = await startCandidate(t, undefined, "not-an-absolute-catalog");
  const kp = await actor("keeper");
  const id = await investigation(kp.id);
  const host = kp.at(id);
  const view = data(await kp.request("GET", `/coc7/scenarios/${id}/music`));
  assert.equal(view.provider, "library");
  assert.equal(view.providerConfigured, false);
  assert.equal(data(await host.read()).version, 0);
  fails(await host.command(command(0, "add", { input: "10001" })), 503, "TABLE_MUSIC_UNAVAILABLE");
});
