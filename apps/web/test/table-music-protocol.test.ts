import assert from "node:assert/strict";
import test from "node:test";
import { ApiError } from "../src/api";
import {
  musicApi,
  musicError,
  parseMusicSource,
  parseSummary,
  readAccounts,
  removeAccount,
  retryDelay,
} from "../src/platform/music/protocol";

const tableId = "00000000-0000-4000-8000-000000000001";
const sourceRevision = "00000000-0000-4000-8000-000000000000";
const empty = {
  tableId,
  module: "other",
  version: 0,
  queueVersion: 0,
  currentId: null,
  title: null,
  playing: false,
  loop: true,
  position: 0,
  startedAt: null,
  serverTime: "2026-12-01T00:00:00.000Z",
  sourceRevision,
};

test("music: only complete public summaries reach the view", () => {
  assert.deepEqual(parseSummary({ ...empty, owner: "private", tracks: [], url: "private" }), empty);
  for (const patch of [
    { currentId: tableId },
    { playing: true },
    { title: "orphan" },
    { position: NaN },
    { startedAt: "yesterday" },
    { version: 0.5 },
    { sourceRevision: undefined },
  ]) {
    assert.equal(parseSummary({ ...empty, ...patch }), undefined);
  }
});

test("music: listener source has no trial flags, credentials or invalid links", () => {
  const value = { sourceRevision, url: "https://media.invalid/fixture" };
  assert.equal(parseMusicSource(value)?.url, value.url);
  for (const patch of [
    { trial: true },
    { expiresAt: "bad" },
    { url: "https://" },
    { url: "http://media.invalid" },
    { url: "https://u@media.invalid/" },
    { url: "https://media.invalid/#demo" },
  ]) {
    assert.equal(parseMusicSource({ ...value, ...patch }), undefined);
  }
  assert.equal(retryDelay(new ApiError("private", 429)), 30000);
  assert.equal(retryDelay(new ApiError("private", 429, "", undefined, 55000)), 55000);
  assert.doesNotMatch(musicError(new ApiError("private", 503)), /private/);
});

test("music: candidate HTTP stays scoped to its table or the caller and never falls back", async (t) => {
  const base = `/api/v1/tables/${tableId}/music`;
  const own = "/api/v1/me/music/accounts";
  const call = musicApi(tableId, "other");
  const requests: string[] = [];
  const signal = new AbortController().signal;
  let answer: unknown;
  const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => null },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) => {
    assert.equal(init.cache, "no-store");
    requests.push(`${init.method ?? "GET"} ${path}`);
    return Response.json({ data: answer });
  });
  answer = empty;
  assert.deepEqual(await call.summary(undefined, signal), empty);
  answer = { unchanged: true, version: 0 };
  assert.equal(await call.summary(0, signal), null);
  await assert.rejects(call.summary(1, signal));
  answer = { ...empty, module: "another" };
  await assert.rejects(call.summary(undefined, signal));
  answer = { queueVersion: 0, tracks: [{ id: tableId, title: "清晨", ref: "private" }] };
  assert.deepEqual((await call.queue(signal)).tracks, [{ id: tableId, title: "清晨" }]);
  answer = { version: 0, bound: false, provider: null, scope: null };
  assert.equal((await call.binding(signal)).bound, false);
  answer = { version: 1 };
  assert.equal(
    await call.command(
      { action: "bind", provider: "fixture", operationId: tableId, version: 0 },
      signal,
    ),
    1,
  );
  await call.command({ action: "pause", operationId: sourceRevision, version: 1 }, signal);
  answer = { url: "https://media.invalid/", sourceRevision, trial: true };
  await assert.rejects(call.source(tableId, signal));
  answer = {
    accounts: [{ provider: "fixture", status: "cleanup-only", tableIds: [], cookie: "private" }],
  };
  assert.deepEqual(await readAccounts(signal), [
    { provider: "fixture", status: "cleanup-only", tableIds: [] },
  ]);
  answer = { removed: true };
  await assert.rejects(removeAccount("../other", signal));
  await removeAccount("fixture", signal);
  assert.deepEqual(requests, [
    `GET ${base}`,
    `GET ${base}?since=0`,
    `GET ${base}?since=1`,
    `GET ${base}`,
    `GET ${base}/queue`,
    `GET ${base}/binding`,
    `PATCH ${base}/binding`,
    `PATCH ${base}`,
    `GET ${base}/tracks/${tableId}/source`,
    `GET ${own}`,
    `DELETE ${own}/fixture`,
  ]);
});
