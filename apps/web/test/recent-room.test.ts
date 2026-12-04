import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canResumeGenericTable,
  canResumeMission,
  canResumeScenario,
  parseRecentRoom,
  recentRoomKey,
  resolveRecentRoom,
} from "../src/platform/recent-room";
import type { Mission } from "../src/api";
import type { Scenario } from "../src/coc7/types";
import type { GenericTable } from "../src/platform/types";

const roomId = "a0fa2065-9271-48e3-a5a6-abbe487085ed";

test("the local room hint accepts only a known kind and id and is scoped to an account", () => {
  assert.notEqual(recentRoomKey("a"), recentRoomKey("b"));
  assert.deepEqual(
    parseRecentRoom(JSON.stringify({ kind: "generic", id: roomId, title: "not stored" })),
    { kind: "generic", id: roomId },
  );
  for (const hint of [
    null,
    "not JSON",
    "[]",
    '{"kind":"other","id":"123"}',
    '{"kind":"ta","id":"../missions"}',
  ]) {
    assert.equal(parseRecentRoom(hint), null);
  }
});

test("generic tables require live membership or hosting, not just public visibility or prior play", () => {
  const table = {
    status: "active",
    access: { viewer: true, member: true, host: false, played: true, secrets: false },
  } as GenericTable;
  assert.equal(canResumeGenericTable(table), true);
  assert.equal(
    canResumeGenericTable({
      ...table,
      status: "recruiting",
      access: { ...table.access, host: true, member: false },
    }),
    true,
  );
  assert.equal(canResumeGenericTable({ ...table, status: "ended" }), false);
  assert.equal(
    canResumeGenericTable({ ...table, access: { ...table.access, viewer: false } }),
    false,
  );
  assert.equal(
    canResumeGenericTable({ ...table, access: { ...table.access, member: false } }),
    false,
  );
});

test("official rooms require the live state and the current account to be seated or hosting", () => {
  const mission = {
    status: "active",
    roomId,
    participantIds: ["player"],
    hostIds: ["current-host"],
    createdBy: "former-host",
  } as Mission;
  assert.equal(canResumeMission(mission, "player"), true);
  assert.equal(canResumeMission(mission, "current-host"), true);
  assert.equal(canResumeMission(mission, "former-host"), false);
  assert.equal(canResumeMission({ ...mission, roomId: null }, "player"), false);
  assert.equal(canResumeMission({ ...mission, status: "completed" }, "player"), false);
  const scenario = {
    status: "active",
    participants: [{ userId: "player" }],
    keeperId: "keeper",
  } as Scenario;
  assert.equal(canResumeScenario(scenario, "player"), true);
  assert.equal(canResumeScenario(scenario, "keeper"), true);
  assert.equal(canResumeScenario(scenario, "observer"), false);
  assert.equal(canResumeScenario({ ...scenario, status: "completed" }, "player"), false);
});

test("a verified resume target carries the owning module, including third-party tables", async (t) => {
  const account = "player";
  const paths = {
    generic: `/api/v1/tables/${roomId}`,
    ta: `/api/v1/ta/missions/${roomId}`,
    coc7: `/api/v1/coc7/scenarios/${roomId}`,
  };
  const responses = new Map<string, object>([
    [
      paths.generic,
      {
        module: "third-party-rules",
        title: "通用桌",
        status: "active",
        access: { viewer: true, member: true },
      },
    ],
    [paths.ta, { name: "外勤任务", status: "active", roomId, participantIds: [account] }],
    [paths.coc7, { title: "调查剧本", status: "active", keeperId: account }],
  ]);
  const storage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => null },
  });
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, "sessionStorage", storage);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  t.mock.method(globalThis, "fetch", async (path: string) => {
    assert.ok(responses.has(path), `Unexpected lookup: ${path}`);
    return Response.json({ data: responses.get(path) });
  });
  for (const [kind, moduleId, title, to] of [
    ["generic", "third-party-rules", "通用桌", `/workspace/tables/${roomId}`],
    ["ta", "ta", "外勤任务", `/field/${roomId}`],
    ["coc7", "coc7", "调查剧本", `/coc/rooms/${roomId}`],
  ] as const) {
    assert.deepEqual(await resolveRecentRoom({ kind, id: roomId }, account), {
      moduleId,
      title,
      to,
    });
  }
  responses.set(paths.generic, { ...responses.get(paths.generic), status: "ended" });
  assert.equal(await resolveRecentRoom({ kind: "generic", id: roomId }, account), null);
});
