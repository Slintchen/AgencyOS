import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { contractAjv, contractCloser } from "../src/contract-validator.js";
import { openapi } from "../src/openapi.js";
import { musicCommand as legacyCommand } from "../src/coc7/music-store.js";
import {
  musicBindingSchema,
  musicCommandSchema,
  musicNeteaseSchema,
  musicSinceSchema,
} from "../src/platform/music/contract.js";
import { emptyMusic, musicQueue, musicSummary } from "../src/platform/music/kernel.js";
import { omitNeteaseCandidate } from "../src/platform/music/omit-netease.js";
import { requestSchemas } from "../src/request-schemas.js";

const root = "/tables/{id}/music";
const accounts = "/me/music/accounts";
const tableId = randomUUID();
const trackId = randomUUID();
const sourceRevision = randomUUID();
const base = { version: 0, operationId: randomUUID() };
const ajv = contractAjv();
const closer = contractCloser(openapi.components);

function patch(path: string) {
  const op = openapi.paths[path].patch;
  assert.match(op["x-request-idempotency"], /operationId/);
  return ajv.compile(op.requestBody.content["application/json"].schema);
}

function response(path: string, method = "get") {
  const op = openapi.paths[path][method];
  assert.deepEqual(op.security, [{ bearerAuth: [] }]);
  assert.match(op.description, /tables\.music-v1/);
  const ok = op.responses[200];
  assert.equal(ok.headers["Cache-Control"].schema.const, "private, no-store");
  const validate = ajv.compile(closer.root(ok.content["application/json"].schema));
  return (data: unknown) => validate(JSON.parse(JSON.stringify({ data })));
}

test("music commands: strict action-specific bodies preserve old retry normalization", () => {
  const validate = patch(root);
  assert.equal(requestSchemas[`PATCH ${root}`], musicCommandSchema);
  for (const fields of [
    { action: "add", input: " 001 ", title: " 片头 " },
    { action: "add", input: "002", title: "" },
    { action: "remove", trackId },
    { action: "select", trackId },
    { action: "play" },
    { action: "pause" },
    { action: "loop", loop: false },
  ]) {
    const body = { ...base, ...fields };
    assert.ok(validate(body));
    assert.deepEqual(musicCommandSchema.parse(body), legacyCommand.parse(body));
    for (const extra of [{ operationId: "bad" }, { version: 1.5 }, { account: "other" }]) {
      const invalid = { ...body, ...extra };
      assert.ok(!validate(invalid) && !musicCommandSchema.safeParse(invalid).success);
    }
  }
  for (const fields of [
    { action: "add" },
    { action: "add", input: "x".repeat(501) },
    { action: "add", input: "001", title: "x".repeat(101) },
    { action: "remove" },
    { action: "select", trackId: "001" },
    { action: "play", trackId },
    { action: "pause", loop: false },
    { action: "loop" },
    { action: "loop", loop: "true" },
    { action: "bind", provider: "sample" },
  ]) {
    const body = { ...base, ...fields };
    assert.ok(!validate(body) && !musicCommandSchema.safeParse(body).success);
  }
});

test("NetEase previews: strict host queries and bounded metadata without playback fields", () => {
  const path = `${root}/netease`;
  const op = openapi.paths[path].post;
  assert.match(op.description, /tables\.music-netease-v1/);
  const query = ajv.compile(op.requestBody.content["application/json"].schema);
  for (const kind of ["song", "playlist", "search"]) {
    const input = "x".repeat(kind === "search" ? 100 : 500);
    assert.ok(query({ kind, input }));
    assert.deepEqual(musicNeteaseSchema.parse({ kind, input: ` ${input} ` }), { kind, input });
    assert.ok(!musicNeteaseSchema.safeParse({ kind, input: " " }).success);
    for (const body of [
      { kind, input: "" },
      { kind, input: input + "x" },
      { kind, input, headers: {} },
      { kind: "album", input },
    ])
      assert.ok(!query(body) && !musicNeteaseSchema.safeParse(body).success);
  }
  const preview = response(path, "post");
  const data = { name: "歌单", truncated: false, queueVersion: 0, tracks: [] };
  const track = {
    id: "123456789012345678",
    title: "序曲",
    artist: "",
    album: "",
    duration: 0.5,
    inQueue: false,
  };
  assert.ok(preview(data) && preview({ ...data, tracks: Array(100).fill(track) }));
  assert.ok(!preview({ ...data, tracks: Array(101).fill(track) }));
  assert.ok(!preview({ ...data, owner: tableId }));
  for (const duration of [null, 86400])
    assert.ok(preview({ ...data, tracks: [{ ...track, duration }] }));
  for (const fields of [
    { id: "01" },
    { id: trackId },
    { title: "" },
    { album: "x".repeat(101) },
    { artist: "x".repeat(101) },
    { duration: 0 },
    { duration: 86401 },
    { inQueue: 1 },
    { url: "https://example.invalid/" },
  ])
    assert.ok(!preview({ ...data, tracks: [{ ...track, ...fields }] }));
});

test("NetEase imports belong only to the enabled platform contract, not legacy CoC7", () => {
  const validate = patch(root);
  const body = { ...base, action: "import", ids: ["123456789012345678"] };
  assert.ok(validate(body) && musicCommandSchema.safeParse(body).success);
  assert.ok(validate({ ...body, ids: Array.from({ length: 30 }, (_, i) => String(i + 1)) }));
  for (const ids of [[], [0], ["0"], ["01"], ["9".repeat(19)], Array(31).fill("1")]) {
    const invalid = { ...body, ids };
    assert.ok(!validate(invalid) && !musicCommandSchema.safeParse(invalid).success);
  }
  assert.ok(!validate({ ...body, input: "1" }));
  assert.ok(!validate({ ...body, version: undefined }));
  assert.ok(!validate({ ...body, operationId: undefined }));
  assert.ok(!patch("/coc7/scenarios/{id}/music")(body) && !legacyCommand.safeParse(body).success);
  const local = structuredClone(openapi);
  omitNeteaseCandidate(local);
  assert.equal(local.paths[`${root}/netease`], undefined);
  assert.equal(local.components.schemas.TableMusicNetease, undefined);
  const controls = local.paths[root].patch;
  const ordinary = ajv.compile(controls.requestBody.content["application/json"].schema);
  assert.ok(!ordinary(body) && ordinary({ ...base, action: "play" }));
  assert.ok(openapi.paths[`${root}/netease`] && openapi.components.schemas.TableMusicNetease);
});

test("binding commands accept only a provider for bind; since is one nonnegative integer", () => {
  const validate = patch(`${root}/binding`);
  assert.equal(requestSchemas[`PATCH ${root}/binding`], musicBindingSchema);
  const bind = { ...base, action: "bind", provider: "sample-1" };
  const unbind = { ...base, action: "unbind" };
  for (const body of [bind, unbind])
    assert.ok(validate(body) && musicBindingSchema.safeParse(body).success);
  for (const body of [
    { ...base, action: "bind" },
    { ...bind, provider: "https://example.invalid" },
    { ...bind, cookie: "not-accepted" },
    { ...bind, owner: randomUUID() },
    { ...bind, scope: "play" },
    { ...unbind, provider: "sample" },
    { ...unbind, version: -1 },
  ])
    assert.ok(!validate(body) && !musicBindingSchema.safeParse(body).success);
  assert.deepEqual(musicSinceSchema.parse({}), {});
  assert.deepEqual(musicSinceSchema.parse({ since: "0" }), { since: 0 });
  assert.deepEqual(musicSinceSchema.parse({ since: "42" }), { since: 42 });
  for (const since of ["", " ", "-1", "1.5", "2e2", "9007199254740992", ["1", "2"], null, false])
    assert.ok(!musicSinceSchema.safeParse({ since }).success);
  assert.ok(!musicSinceSchema.safeParse({ since: "1", user: "other" }).success);
});

test("music summary, seat-only push, unchanged, queue and writes are distinct projections", () => {
  const empty = emptyMusic("fixture", tableId, 0);
  const track = { id: trackId, title: "片头", provider: "sample", ref: "001" };
  const playing = {
    ...empty,
    tracks: [track],
    version: 2,
    queueVersion: 1,
    currentId: trackId,
    playing: true,
    startedAt: new Date(0),
    position: 0.5,
  };
  const summary = musicSummary(playing, sourceRevision, 1000);
  const unchanged = { unchanged: true, version: 2 };
  const queue = musicQueue(playing);
  const read = response(root);
  const socket = openapi["x-socket-io"];
  assert.match(socket.audiences["table:music"], /host or member.*at delivery/);
  const eventSchema = ajv.compile(closer.root(socket.serverEvents["table:music"]));
  const push = (payload: unknown) => eventSchema(JSON.parse(JSON.stringify(payload)));
  for (const data of [musicSummary(empty, sourceRevision, 0), summary])
    assert.ok(read(data) && push(data));
  assert.ok(read(unchanged) && !push(unchanged));
  for (const data of [
    { ...summary, tracks: [] },
    { ...summary, sourceRevision: "owner" },
    { ...summary, url: "https://example.invalid/" },
    { ...summary, position: -1 },
    { ...unchanged, title: "片头" },
    { unchanged: false, version: 2 },
    queue,
  ])
    assert.ok(!read(data) && !push(data));
  const legacy = ajv.compile(closer.root(socket.serverEvents["coc7:changed"]));
  assert.ok(legacy({ tableId, topic: "music" }));
  assert.ok(!legacy({ tableId, topic: "music", title: "片头" }));
  const listing = response(`${root}/queue`);
  assert.ok(listing(queue));
  assert.ok(!listing({ ...queue, tracks: [track] }));
  assert.ok(!listing({ ...queue, tracks: Array(31).fill(queue.tracks[0]) }));
  for (const path of [root, `${root}/binding`]) {
    const receipt = response(path, "patch");
    assert.ok(receipt({ version: 2 }));
    assert.ok(!receipt(summary) && !receipt(unchanged));
  }
});

test("source and private account views cannot carry credentials or grant playback by binding", () => {
  const source = response(`${root}/tracks/{trackId}/source`);
  const result = { url: "https://audio.example.invalid/test", sourceRevision };
  assert.ok(source(result) && source({ ...result, expiresAt: new Date(0) }));
  assert.ok(!source({ ...result, url: "http://audio.example.invalid/test" }));
  assert.ok(!source({ ...result, headers: {} }));
  const binding = response(`${root}/binding`);
  const bound = { version: 1, bound: true, provider: "sample", scope: "catalog" };
  assert.ok(binding(bound));
  assert.ok(binding({ version: 1, bound: false, provider: null, scope: null }));
  assert.ok(!binding({ ...bound, scope: "play" }));
  assert.ok(!binding({ ...bound, owner: randomUUID() }));
  const list = response(accounts);
  const account = { provider: "sample", status: "cleanup-only", tableIds: [tableId] };
  assert.ok(list({ accounts: [account] }));
  assert.ok(!list({ accounts: [{ ...account, credential: "not-public" }] }));
  const remove = response(`${accounts}/{provider}`, "delete");
  assert.ok(remove({ removed: true }) && !remove({ removed: false }));
  assert.match(
    openapi.paths["/coc7/scenarios/{id}/music/tracks/{trackId}/source"].get.description,
    /409 COC_MUSIC_CLOSED/,
  );
});
