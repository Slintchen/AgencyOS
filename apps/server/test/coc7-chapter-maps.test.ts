import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { handbook } from "./coc7-handbook.fixture.js";

test("CoC7: copy an enrolled investigator, switch shared templates by chapter and return paused", async (t) => {
  const { req, kp, alice, a } = await handbook(t, true);
  const original = (await req("GET", a.path, alice)).participants[0];
  const chapters = ["序章", "尾声"].map((title) => ({
    id: randomUUID(),
    title,
    text: "潮水来了。",
    hostNotes: "",
    resources: ["port"],
  }));
  const setup = {
    scenes: [
      {
        id: "quay",
        name: "码头",
        width: 1,
        height: 1,
        ground: [0],
        objects: [0],
        blocked: [0],
        rugs: [0],
        props: [0],
        pawns: [],
      },
    ],
    slots: [{ id: "hero", name: "旅人", scene: "quay", x: 0, y: 0 }],
    variables: [],
    utcOffsetMinutes: 0,
    events: [
      {
        id: "tide",
        title: "潮汐",
        audience: { kind: "host" },
        triggers: [{ id: "begin", type: "manual" }],
        steps: [{ id: "hold", kind: "wait", durationMs: 30000 }],
      },
    ],
  };
  const draft = await req(
    "POST",
    "/scenario-studio",
    kp,
    {
      module: "coc7",
      title: "旧港",
      chapters,
      library: [{ id: "port", name: "港口", kind: "地图", detail: "", setup }],
    },
    201,
  );
  const release = await req("POST", `/scenario-studio/${draft.id}/releases`, kp, { revision: 1 });
  const { id } = await req(
    "POST",
    "/coc7/scenarios",
    kp,
    {
      title: "旧港",
      capacity: 1,
      scenarioReleaseId: release.id,
      operationId: randomUUID(),
    },
    201,
  );
  const room = `/coc7/scenarios/${id}`;
  const copy = {
    characterId: original.characterId,
    cardVersion: original.currentCardVersion,
    copy: true,
    operationId: randomUUID(),
  };
  const seat = (await req("POST", room + "/join", alice, copy)).participants[0];
  assert.notEqual(seat.characterId, original.characterId);
  assert.equal(seat.copied, true);
  assert.equal(seat.review.status, "pending");
  assert.deepEqual((await req("POST", room + "/join", alice, copy)).participants, [seat]);
  assert.deepEqual((await req("GET", a.path, alice)).participants[0], original);
  await req("POST", `${room}/reviews/${alice.user.id}`, kp, {
    characterId: seat.characterId,
    cardVersion: seat.currentCardVersion,
    decision: "approved",
  });
  await req("POST", room + "/start", kp);

  const table = `/tables/${id}`;
  const maps = table + "/chapter-maps";
  const events = table + "/tactical-events";
  const preview = () => req("GET", maps, kp);
  const bindings = [{ slotId: "hero", cardId: `investigator:${seat.characterId}` }];
  const switchMap = async (resourceId: string | null, first = false) => {
    const { version, revision, progress } = await preview();
    return req("POST", maps, kp, {
      version,
      revision,
      progress,
      resourceId,
      bindings: first ? bindings : [],
      confirm: true,
    });
  };
  await req("GET", maps, alice, undefined, 403);
  const initial = await preview();
  assert.equal(initial.cards[0].id, bindings[0].cardId);
  const first = await switchMap("port", true);
  const played = await req("POST", events + "/tide/trigger", kp, {
    revision: first.revision,
    triggerId: "begin",
  });
  assert.equal(played.runs[0].status, "running");
  await req("PATCH", table + "/scenario", kp, { version: 0, chapterId: chapters[1].id });
  assert.equal((await preview()).active, first.active);
  const second = await switchMap("port", true);
  assert.notEqual(second.active, first.active);
  assert.deepEqual((await req("GET", events, kp)).runs, []);
  await req("PATCH", table + "/scenario", kp, { version: 1, chapterId: chapters[0].id });
  assert.equal((await switchMap("port")).active, first.active);
  const returned = (await req("GET", events, kp)).runs[0];
  assert.equal(returned.status, "paused");
  assert.equal(returned.triggeredAt, played.runs[0].triggeredAt);
  assert.equal((await switchMap(null)).active, initial.active);
});
