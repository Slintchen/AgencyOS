// Run from the repository root: node --import tsx scripts/verify-table-music-m0.mjs
// Characterize the legacy contract without a listener, MongoDB, accounts or external media.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import Fastify from "fastify";
import { registerCocMusic } from "../apps/server/src/coc7/music.ts";
import { createCoc7Push } from "../apps/server/src/coc7/push.ts";
import { ApiError } from "../apps/server/src/platform/errors.ts";
import { musicTestRegistration } from "../apps/server/test/fixtures/coc7-music.ts";

const spec = JSON.parse(await readFile(new URL("../contracts/openapi-v1.json", import.meta.url)));
const music = "/coc7/scenarios/{id}/music";
const account = "/coc7/music/account";
const source = `${music}/tracks/{trackId}/source`;
const actions =
  spec.paths[music].patch.requestBody.content["application/json"].schema.properties.action;
for (const action of ["add", "remove", "select", "play", "pause", "loop"])
  assert.ok(actions.enum.includes(action), action);
assert.ok(spec["x-socket-io"].serverEvents["coc7:changed"].properties.topic.enum.includes("music"));

const uuid = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const tracks = Array.from({ length: 30 }, (_, i) => ({
  id: uuid(100 + i),
  songId: String(1000000000 + i),
  title: `模拟场景配乐${String(i + 1).padStart(2, "0")}`,
}));
const tableId = uuid(1);
const scenario = {
  _id: tableId,
  status: "active",
  keeperId: uuid(2),
  participants: Array.from({ length: 5 }, (_, i) => ({ userId: uuid(3 + i) })),
};
const now = new Date("2026-12-25T12:00:00.000Z");
const state = {
  _id: tableId,
  version: 35,
  tracks,
  currentId: tracks[1].id,
  playing: false,
  loop: true,
  position: 0,
  startedAt: null,
  updatedAt: now,
};
const rows = { coc7Scenarios: scenario, coc7Music: state, coc7MusicAccounts: null };
const storage = {
  collection(name) {
    assert.ok(Object.hasOwn(rows, name), name);
    return { findOne: async ({ _id }) => (rows[name]?._id === _id ? rows[name] : null) };
  },
};
const app = Fastify();
app.decorateRequest("user", null);
app.addHook("onRequest", async (req) => {
  req.user = { id: req.headers["x-test-user"], role: "player" };
});
app.setErrorHandler((error, req, reply) => {
  if (error instanceof ApiError) return reply.code(error.status).send({ code: error.code });
  return reply.code(500).send({ code: "UNEXPECTED" });
});
const url = "https://mock.music.126.net/".padEnd(200, "x");
let entry = { id: tracks[1].songId, url, code: 200, payed: 0 };
let lookups = 0;
const base = `/api/v1/coc7/scenarios/${tableId}/music`;
const get = (path, actor = uuid(3)) => app.inject({ url: path, headers: { "x-test-user": actor } });
const bytes = (value) => Buffer.byteLength(JSON.stringify(value));
const packet = (name, payload) => 2 + bytes([name, payload]); // Socket.IO event prefix: 42

try {
  await registerCocMusic(app, storage, {
    register: musicTestRegistration(storage),
    apiUrl: "https://provider.invalid",
    cookieKey: "",
    // A player may host a different table. This does not make them this table's keeper.
    canKeepAccount: async (user) => [scenario.keeperId, uuid(4)].includes(user.id),
    fetcher: async () => {
      lookups++;
      return Response.json({ data: [entry] });
    },
  });
  for (const [path, method, model] of [
    [music, "get", "Music"],
    [music, "patch", "Music"],
    [source, "get", "MusicSource"],
    [account, "get", "MusicAccount"],
    [account, "put", "MusicAccount"],
    [account, "delete", "MusicAccount"],
  ]) {
    const route = `/api/v1${path.replace(/\{(\w+)\}/g, ":$1")}`;
    assert.ok(app.hasRoute({ method: method.toUpperCase(), url: route }), route);
    const ok = spec.paths[path][method].responses[200].content["application/json"].schema;
    assert.equal(ok.properties.data.$ref, `#/components/schemas/${model}`);
  }
  const me = `/api/v1${account}`;
  assert.equal((await get(me)).statusCode, 403);
  assert.equal((await get(me, scenario.keeperId)).json().data.configured, false);
  assert.equal((await get(me, uuid(4))).statusCode, 200);
  const control = await app.inject({
    method: "PATCH",
    url: base,
    headers: { "x-test-user": uuid(4) },
    payload: { version: state.version, operationId: uuid(10), action: "play" },
  });
  assert.equal(control.statusCode, 403);
  assert.equal(control.json().code, "COC_KEEPER");
  const trackPath = `${base}/tracks/${state.currentId}/source`;
  assert.equal((await get(trackPath, uuid(9))).statusCode, 403);
  assert.equal((await get(`${base}/tracks/${uuid(99)}/source`)).statusCode, 404);
  assert.equal(lookups, 0);
  // Old clients may ask about a queued track before playback. Only synthetic metadata is used.
  state.currentId = tracks[0].id;
  const response = await get(trackPath);
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json().data, { songId: entry.id, provider: "api-enhanced", url });
  const valid = entry;
  for (const change of [
    { freeTrialInfo: { start: 0, end: 30 } },
    { payed: 1 },
    { code: 403 },
    { id: tracks[0].songId },
    { url: null },
    { url: "https://example.invalid/unknown" },
  ]) {
    entry = { ...valid, ...change };
    const denied = await get(trackPath);
    assert.equal(denied.statusCode, 503);
    assert.equal(denied.json().code, "COC_MUSIC_UNAVAILABLE");
  }
  entry = valid;
  state.currentId = tracks[1].id;
  state.playing = true;
  state.startedAt = now;
  const snapshot = await get(base);
  assert.equal(snapshot.json().data.tracks.length, 30);
  scenario.status = "completed";
  assert.equal((await get(base)).json().data.playing, false);

  let legacyNotice = 0;
  createCoc7Push({
    toTable(id, audience, event, payload) {
      assert.equal(id, tableId);
      assert.equal(audience, "table");
      assert.equal(event, "coc7:changed");
      assert.deepEqual(payload, { tableId, topic: "music" });
      legacyNotice = packet(event, payload);
    },
  }).changed(tableId, "music");
  assert.ok(legacyNotice > 0);
  // Candidate wire model only: not a measured network trace or a registered platform event.
  const { version, currentId, playing, loop, position, startedAt } = state;
  const sourceRevision = uuid(8);
  const summary = packet("table:music", {
    tableId,
    module: "coc7",
    version,
    queueVersion: 8,
    currentId,
    title: tracks[1].title,
    playing,
    loop,
    position,
    startedAt,
    serverTime: now,
    sourceRevision,
  });
  const grant = bytes({ data: { url, sourceRevision, expiresAt: new Date(+now + 60000) } });
  const seats = 1 + scenario.participants.length;
  const oldBytes =
    (seats + 2) * snapshot.rawPayload.length + seats * (legacyNotice + response.rawPayload.length);
  const proposedBytes = bytes({ data: { version } }) + seats * (legacyNotice + summary + grant);
  assert.ok(proposedBytes <= 5000, `${proposedBytes} B exceeds the six-seat fixture budget`);
  console.log({ oldBytes, legacyNotice, summary, grant, proposedBytes });
} finally {
  await app.close();
}
