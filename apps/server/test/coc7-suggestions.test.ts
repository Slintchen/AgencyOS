import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { handbook } from "./coc7-handbook.fixture.js";

test("CoC7: witnessed map effects, one item on retry and a seat-only sealed recap", async (t) => {
  const { req, send, denied, kp, alice, bob, gm, login, a } = await handbook(t, true);
  const slots = ["hero", "ally"].map((id) => ({ id, name: id, scene: id, x: 0, y: 0 }));
  const setup = {
    scenes: slots.map(({ scene }) => ({
      id: scene,
      name: scene,
      width: 1,
      height: 1,
      ground: [0],
      objects: [0],
      blocked: [0],
      rugs: [0],
      props: [0],
    })),
    slots,
    variables: [],
    utcOffsetMinutes: 0,
    events: [
      {
        id: "shadow",
        title: "怪影",
        audience: { kind: "witnesses", scene: "hero", x: 0, y: 0 },
        triggers: [{ id: "show", type: "manual" }],
        steps: [{ id: "see", kind: "presentation", text: "怪影消失了。" }],
      },
    ],
  };
  const link = { resourceId: "map", eventId: "shadow", stepId: "see" };
  const key = { name: "铜钥匙", quantity: 1 };
  const manuscript = (stepId: string) => ({
    module: "coc7",
    title: "旧宅",
    chapters: [
      { id: randomUUID(), title: "夜", text: "入夜。", hostNotes: "", resources: ["map"] },
    ],
    library: [{ id: "map", name: "旧宅", kind: "地图", detail: "", setup }],
    adaptation: {
      module: "coc7",
      edition: "7e",
      version: 1,
      blocks: [],
      people: [],
      mapEffects: [
        { ...link, id: "fear", kind: "sanity", source: "怪影", success: "0", failure: "1d4" },
        { ...link, id: "key", stepId, slotId: "hero", kind: "item", ...key },
      ],
    },
  });
  await denied("/scenario-studio", kp, manuscript("missing"), 409, "STUDIO_ADAPTATION");
  const draft = await req("POST", "/scenario-studio", kp, manuscript("see"), 201);
  const release = await req("POST", `/scenario-studio/${draft.id}/releases`, kp, { revision: 1 });
  const scenarios = "/coc7/scenarios";
  const { id } = await req(
    "POST",
    scenarios,
    kp,
    { title: "旧宅", capacity: 2, scenarioReleaseId: release.id, operationId: randomUUID() },
    201,
  );
  const room = `${scenarios}/${id}`;
  const seats = (await req("GET", a.path, kp)).participants;
  const bindings = [];
  for (const [i, who] of [alice, bob].entries()) {
    const { characterId, currentCardVersion: cardVersion } = seats[i];
    await req("POST", room + "/join", who, { characterId });
    await req("POST", `${room}/reviews/${who.user.id}`, kp, {
      characterId,
      cardVersion,
      decision: "approved",
    });
    bindings.push({ slotId: slots[i].id, cardId: `investigator:${characterId}` });
  }
  await req("POST", room + "/start", kp);
  const maps = `/tables/${id}/chapter-maps`;
  const events = `/tables/${id}/tactical-events`;
  const queue = room + "/studio/suggestions";
  const { version, revision, progress } = await req("GET", maps, kp);
  const map = await req("POST", maps, kp, {
    version,
    revision,
    progress,
    resourceId: "map",
    bindings,
    confirm: true,
  });
  const started = await req("POST", events + "/shadow/trigger", kp, {
    revision: map.revision,
    triggerId: "show",
  });
  assert.equal((await req("GET", events, alice)).runs[0].currentStep.id, "see");
  assert.deepEqual((await req("GET", events, bob)).runs, []);
  assert.deepEqual((await req("GET", queue, kp)).suggestions, []);
  await req("POST", events + "/shadow/control", kp, {
    revision: started.revision,
    action: "advance",
  });
  const { suggestions } = await req("GET", queue, kp);
  assert.equal(suggestions.length, 2);
  const item = suggestions.find((s: { kind: string }) => s.kind === "item");
  const fear = suggestions.find((s: { kind: string }) => s.kind === "sanity");
  for (const row of [item, fear]) {
    assert.equal(row.state, "pending");
    assert.equal(row.characterId, seats[0].characterId);
  }
  const empty = { suggestions: [], invitations: [] };
  for (const who of [alice, bob]) assert.deepEqual(await req("GET", queue, who), empty);
  const invite = {
    suggestionId: fear.id,
    operationId: randomUUID(),
    confirm: true,
    action: "invite",
  };
  await req("POST", queue, kp, invite);
  const inbox = await req("GET", queue, alice);
  assert.deepEqual(inbox.suggestions, []);
  assert.equal(inbox.invitations.length, 1);
  assert.equal(inbox.invitations[0].characterId, seats[0].characterId);
  assert.equal(inbox.invitations[0].id, fear.id);
  assert.equal(inbox.invitations[0].source, "怪影");
  assert.equal(inbox.invitations[0].success, "0");
  assert.equal(inbox.invitations[0].failure, "1d4");
  assert.deepEqual(await req("GET", queue, bob), empty);

  const grant = {
    suggestionId: item.id,
    operationId: randomUUID(),
    confirm: true,
    version: item.version,
    reason: "发出钥匙",
    action: "item",
    ...key,
  };
  const receipt = await req("POST", queue, kp, grant);
  assert.equal(receipt.state, "applied");
  assert.deepEqual(await req("POST", queue, kp, grant), receipt);
  const card = await req("GET", `/coc7/characters/${item.characterId}`, alice);
  const items = card.profile.backpack.items.filter(Boolean);
  assert.equal(items.length, 1);
  assert.equal(items[0].name, key.name);
  assert.equal(items[0].quantity, 1);

  await req("POST", room + "/end", kp);
  await req("POST", queue, kp, { ...invite, operationId: randomUUID() }, 409);
  for (const who of [kp, alice, bob]) assert.deepEqual(await req("GET", queue, who), empty);
  for (const who of [kp, alice]) {
    const { studioRecap } = await req("GET", room + "/room", who);
    assert.equal(studioRecap.outcomes.length, 1);
    assert.equal(studioRecap.outcomes[0].kind, "item");
    assert.equal(studioRecap.outcomes[0].characterName, seats[0].characterName);
    assert.match(await (await send("GET", room + "/export", who)).text(), /物品发放/);
  }
  assert.equal((await req("GET", room + "/room", bob)).studioRecap, undefined);
  for (const who of [gm, await login("路人")]) {
    for (const path of [scenarios, scenarios + "/page"]) {
      const list = await req("GET", path, who);
      assert.ok(!(list.items ?? list).some((row: { id: string }) => row.id === id));
    }
    await req("GET", room, who, undefined, 404);
    for (const path of ["/room", "/export", "/archive"])
      await req("GET", room + path, who, undefined, 403);
  }
});
