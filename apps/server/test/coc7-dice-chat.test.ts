import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { handbook, type Reader } from "./coc7-handbook.fixture.js";

test("CoC7 自管聊天：只桥接绑定后的指令，私信、迟到回复和重复回执不越界", async (t) => {
  const { a, alice, bob, kp, gm, req, send, observe, changeSeat } = await handbook(t, true);
  const path = a.path + "/messages";
  const say = (content: string, options = {}, status = 201) =>
    req("POST", path, alice, { content, ...options }, status);
  const history = async (
    who: Reader,
  ): Promise<{ id: string; content: string; botPrivate?: boolean; scene?: { id: string } }[]> =>
    (await req("GET", path, who)).items;
  const tactical = `/tables/${a.id}/tactical`;
  const act = async (action: object) => {
    const { version } = await req("GET", tactical, kp);
    return req("POST", tactical, kp, { action, version });
  };
  const view = await req("GET", tactical, kp);
  await act({ op: "settings", settings: { ...view.settings, enabled: true, sceneChat: true } });
  const layer = Array(25).fill(0);
  await act({
    op: "publish",
    scenes: ["hall", "cellar"].map((id) => ({
      id,
      name: id,
      width: 5,
      height: 5,
      ground: layer,
      objects: layer,
      props: layer,
      rugs: layer,
      blocked: layer,
    })),
  });
  const token = (who: Reader) =>
    view.cards.find((c: { owner: string }) => c.owner === who.user.id).id;
  const place = (who: Reader, scene: string, x: number) =>
    act({
      op: "deploy",
      id: token(who),
      scene,
      x,
      y: 1,
    });
  await place(alice, "hall", 1);
  await place(bob, "cellar", 2);
  await a.start();
  await say(".before");
  assert.equal((await say("/bot .not-sent", {}, 409)).code, "DICE_BRIDGE_OFF");

  const bridgeId = randomUUID();
  const bridgeToken = "q".repeat(43);
  await req(
    "POST",
    "/dice-bridge/bots",
    kp,
    {
      scope: "personal",
      package: {
        format: "agencyos.dice-connection/v1",
        mode: "onebot",
        name: "测试",
        bridgeId,
        bridgeToken,
      },
    },
    201,
  );
  const binding = await send("PUT", `/dice-bridge/tables/${a.id}/bot`, kp, { botId: bridgeId });
  assert.equal(binding.status, 200, await binding.text());
  const root = new URL(`/api/v1/dice-bridge/bridges/${bridgeId}/`, binding.url);
  const headers = { "x-dice-bridge-token": bridgeToken, "x-dice-bridge-channels": "1" };
  async function poll() {
    const r = await fetch(new URL("inbox", root), { headers });
    const result = await r.json();
    assert.equal(r.status, 200, JSON.stringify(result));
    return result.data.message;
  }
  async function answer(requestId: string, text: string, visibility = "table") {
    const r = await fetch(new URL("result", root), {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ requestId, outputs: [{ visibility, text }] }),
    });
    assert.equal(r.status, 200, await r.text());
  }
  assert.equal((await say("/bot .bad-target", { scene: "hall" }, 400)).code, "DICE_BRIDGE_TARGET");
  assert.equal((await say("/bot bad-prefix", {}, 400)).code, "DICE_BRIDGE_PREFIX");
  const limit = "." + "x".repeat(1999);
  for (const prefix of ["", "/bot "])
    assert.equal((await say(prefix + limit + "x", {}, 400)).code, "DICE_BRIDGE_LENGTH");
  await say("文".repeat(6000));
  await say("/bot " + limit);
  const atLimit = await poll();
  assert.equal(atLimit.text, limit);
  await answer(atLimit.requestId, "已接收");
  for (const text of ["／r", "。r", " .r", "话语中 .r", "第一行\n.r"]) await say(text);
  await req(
    "POST",
    `${a.path}/whispers/${bob.user.id}/messages`,
    alice,
    {
      operationId: randomUUID(),
      content: ".whisper",
    },
    201,
  );
  await req(
    "POST",
    a.path + "/dice",
    alice,
    { operationId: randomUUID(), count: 1, sides: 6, purpose: ".builtin" },
    201,
  );
  const withdrawn = await say(".withdrawn");
  await req("POST", `${path}/${withdrawn.id}/retract`, alice, { operationId: randomUUID() });
  assert.equal(await poll(), null);

  const other = await observe(bob);
  const dm = await say("/bot .dm-marker");
  assert.equal(dm.botPrivate, true);
  const privateJob = await poll();
  assert.equal(privateJob.direct, true);
  assert.equal(privateJob.text, ".dm-marker");
  assert.equal((await poll()).requestId, privateJob.requestId);
  await answer(privateJob.requestId, ".secret-reply");
  await answer(privateJob.requestId, ".secret-reply");
  assert.equal(await poll(), null);
  const notified = other(true);
  await say("公开通知");
  await notified;
  await say("\\rh d6");
  const hidden = await poll();
  assert.equal(hidden.text, "\\rh d6");
  await answer(hidden.requestId, "secret-roll", "private");
  for (const who of [alice, bob, kp, gm]) {
    const items = await history(who);
    assert.deepEqual(
      items.filter((m) => m.botPrivate).map((m) => m.content),
      who === alice
        ? ["/bot " + limit, "已接收", "/bot .dm-marker", ".secret-reply", "secret-roll"]
        : [],
    );
    if (who !== alice) {
      assert.doesNotMatch(JSON.stringify(items), /dm-marker|secret-/);
      assert.equal(
        (await req("GET", `${path}?before=${dm.id}`, who, undefined, 400)).code,
        "COC_CURSOR",
      );
    }
    const text = await send("GET", a.path + "/export", who);
    assert.equal(text.status, 200);
    assert.doesNotMatch(await text.text(), /dm-marker|secret-/);
    const archive = await send("GET", a.path + "/archive", who);
    assert.equal(archive.status, 200);
    const files = unzipSync(new Uint8Array(await archive.arrayBuffer()));
    assert.doesNotMatch(strFromU8(files["index.html"]), /dm-marker|secret-/);
  }
  const retract = `${path}/${dm.id}/retract`;
  assert.equal(
    (await req("POST", retract, kp, { operationId: randomUUID() }, 404)).code,
    "COC_MESSAGE",
  );
  await req("POST", retract, alice, { operationId: randomUUID() });
  for (const who of [alice, bob, kp, gm]) {
    const updates = await req("POST", path + "/updates", who, { ids: [dm.id] });
    assert.equal(updates.items.length, who === alice ? 1 : 0);
  }

  await act({ op: "manage", id: token(bob), faction: "教团" });
  await say(".r d6", { faction: "队伍" });
  const team = await poll();
  assert.equal(team.text, ".r d6");
  await answer(team.requestId, "队伍回复");
  for (const who of [alice, bob, kp]) {
    const response = (await history(who)).find((m) => m.content === "队伍回复");
    assert.equal(!!response, who !== bob);
  }

  await say("/r d10", { scene: "hall" });
  const hall = await poll();
  assert.equal(hall.text, "/r d10");
  assert.notEqual(hall.virtualGroup, team.virtualGroup);
  await place(alice, "cellar", 1);
  await place(bob, "hall", 2);
  await answer(hall.requestId, "迟到的大厅回复");
  for (const who of [alice, bob, kp]) {
    const response = (await history(who)).find((m) => m.content === "迟到的大厅回复");
    assert.equal(response?.scene?.id, who === kp ? "hall" : undefined);
    assert.equal(!!response, who === kp);
  }
  await say(".pending");
  assert.equal((await poll()).text, ".pending");
  await changeSeat(alice);
  assert.equal(await poll(), null);
});
