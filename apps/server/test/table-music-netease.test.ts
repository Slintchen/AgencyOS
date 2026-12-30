import assert from "node:assert/strict";
import test from "node:test";
import { musicLibrary } from "../src/platform/music/library.js";
import { withNetease } from "../src/platform/music/public-music.js";
import { data, fails, startCandidate } from "./fixtures/music-candidate.js";
import { command } from "./fixtures/music-client.js";

const songs = ["71", "72"].map((id) => ({
  id,
  title: `song${id}`,
  artist: "band",
  album: "",
  duration: 12.5,
}));
const query = { kind: "search", input: "band" };
const library = musicLibrary({
  version: 1,
  license: "public-direct-playback",
  origin: "https://audio.invalid",
  tracks: [{ id: "71", title: "Rain", duration: 60, path: "/rain.wav" }],
});

test("public NetEase: previews are host only, same numeric ID can coexist, import is atomic and replayable", async (t) => {
  let reads = 0,
    batches = 0;
  const candidate = withNetease(library, {
    async browse() {
      reads++;
      return { name: "band", truncated: false, tracks: songs };
    },
    async details(ids) {
      batches++;
      return ids.flatMap((id) => songs.filter((s) => s.id === id));
    },
  });
  const { actor, investigation, db } = await startCandidate(t, undefined, undefined, candidate);
  const [kp, player, outsider] = await Promise.all(["host", "player", "outsider"].map(actor));
  const id = await investigation(kp.id, [player.id]);
  const host = kp.at(id),
    path = `/tables/${id}/music/netease`;
  const caps = (await kp.request("GET", "/protocol")).json().data.capabilities;
  for (const c of ["tables.music-v1", "tables.music-library-v1", "tables.music-netease-v1"])
    assert.ok(caps.includes(c));
  fails(await player.request("POST", path, query), 403, "TABLE_HOST_REQUIRED");
  fails(await outsider.request("POST", path, query), 403, "TABLE_MUSIC_SEAT");
  fails(
    await kp.request("POST", path, { ...query, input: "x".repeat(101) }),
    400,
    "VALIDATION_ERROR",
  );
  assert.equal(reads, 0);
  data(await host.command(command(0, "add", { input: "library:71" })));
  const preview = data(await kp.request("POST", path, query));
  assert.equal(preview.queueVersion, 1);
  assert.deepEqual(
    preview.tracks,
    songs.map((s) => ({ ...s, inQueue: false })),
  );
  fails(
    await host.command(command(1, "import", { ids: ["71", "73"] })),
    400,
    "TABLE_MUSIC_REFERENCE",
  );
  const batch = command(1, "import", { ids: ["72", "71"] });
  for (let i = 0; i < 2; i++) assert.deepEqual(data(await host.command(batch)), { version: 2 });
  assert.equal(batches, 2);
  fails(await host.command({ ...batch, ids: ["71", "72"] }), 409, "TABLE_MUSIC_CONFLICT");
  fails(await host.command(command(2, "import", { ids: ["71"] })), 409, "TABLE_MUSIC_DUPLICATE");
  const fresh = data(await kp.request("POST", path, query));
  assert.equal(fresh.queueVersion, 2);
  assert.deepEqual(
    fresh.tracks,
    songs.map((s) => ({ ...s, inQueue: true })),
  );
  const queue = data(await host.queue());
  assert.deepEqual(
    queue.tracks.map((s: { title: string }) => s.title),
    ["Rain", "song72", "song71"],
  );
  const current = queue.tracks[1].id;
  data(await host.command(command(2, "select", { trackId: current })));
  data(await host.command(command(3, "play")));
  const url = "https://music.163.com/song/media/outer/url?id=72.mp3";
  assert.equal(data(await player.at(id).source(current)).url, url);
  const legacy = `/coc7/scenarios/${id}/music`;
  assert.deepEqual(data(await player.request("GET", `${legacy}/tracks/${current}/source`)), {
    url,
    provider: "netease-public",
    songId: "72",
  });
  assert.doesNotMatch(
    JSON.stringify(await db.collection("coc7Music").findOne({})),
    /music\.163|audio\.invalid|band/,
  );
});

test("public NetEase: host loss while awaiting metadata suppresses the result", async (t) => {
  const candidate = withNetease(undefined, {
    async browse() {
      await handoff();
      return { name: "private-marker", truncated: false, tracks: songs };
    },
    async details() {
      return songs;
    },
  });
  const { actor, investigation, db } = await startCandidate(t, undefined, undefined, candidate);
  const kp = await actor("first"),
    other = await actor("next");
  const id = await investigation(kp.id, [other.id]);
  const handoff = async () => {
    await db
      .collection<{ _id: string; keeperId: string }>("coc7Scenarios")
      .updateOne({ _id: id }, { $set: { keeperId: other.id } });
  };
  fails(await kp.request("POST", `/tables/${id}/music/netease`, query), 403, "TABLE_MUSIC_SEAT");
  assert.equal(await db.collection("coc7Music").countDocuments(), 0);
});

for (const mode of ["public", "pubilc", ""])
  test(`public NetEase: deployment mode ${mode || "off"} gates routes and imports`, async (t) => {
    const { actor, investigation } = await startCandidate(t, undefined, undefined, mode);
    const kp = await actor("keeper"),
      id = await investigation(kp.id);
    const spec = (await kp.request("GET", "/openapi.json")).json();
    const path = "/tables/{id}/music";
    assert.equal(!!spec.paths[path], !!mode);
    assert.equal(!!spec.paths[`${path}/netease`], mode === "public");
    assert.equal(!!spec.components.schemas.TableMusicNetease, mode === "public");
    assert.equal(
      JSON.stringify(spec.paths[path]?.patch ?? {}).includes('"import"'),
      mode === "public",
    );
    if (mode === "pubilc") {
      fails(
        await kp.at(id).command(command(0, "import", { ids: ["71"] })),
        400,
        "VALIDATION_ERROR",
      );
      fails(
        await kp.at(id).command(command(0, "add", { input: "71", title: "manual" })),
        503,
        "TABLE_MUSIC_UNAVAILABLE",
      );
    }
    if (mode === "public") {
      const view = data(await kp.request("GET", `/coc7/scenarios/${id}/music`));
      assert.equal(view.provider, "netease-public");
      assert.equal(view.providerConfigured, true);
      fails(
        await kp.request("POST", `/tables/${id}/music/netease`, {
          kind: "song",
          input: "https://audio.invalid/",
        }),
        400,
        "TABLE_MUSIC_REFERENCE",
      );
    }
  });
