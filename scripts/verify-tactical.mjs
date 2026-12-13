import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const root = process.env.AGENCY_TEST_URL || "http://127.0.0.1:3001/api/v1";
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+\/api\/v1$/.test(root))
  throw Error("Only use the local preview.");
async function req(path, session, body, method = body ? "POST" : "GET", status) {
  const response = await fetch(root + path, {
    method,
    headers: {
      ...(session ? { Authorization: `Bearer ${session.token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json();
  if (status === "race") return { status: response.status, code: json.error?.code };
  if (status) {
    assert.equal(response.status, status, path + " " + JSON.stringify(json.error));
    return json.error;
  }
  if (!response.ok)
    throw Error(`${method} ${path} ${response.status} ${JSON.stringify(json.error)}`);
  return json.data;
}
const account = (displayName) =>
  req("/auth/register", null, {
    email: randomUUID() + "@example.test",
    displayName,
    password: randomUUID(),
  });
const [host, a, b] = await Promise.all(["战棋验证主持", "芦苇", "阿月"].map(account));
const mod = (await req("/modules", host)).modules.find((m) => m.id === "dice-chat");
assert.equal(mod.state, "running", mod.reason?.message);
assert.equal(mod.tables.features.tacticalMap, true);
assert((await req("/protocol", host)).capabilities.includes("tables.tactical-v1"));
for (const m of (await req("/modules", host)).modules.filter((m) =>
  ["ta", "coc7"].includes(m.id),
)) {
  assert.equal(m.tables.features.tacticalMap, m.id === "coc7");
}
const password = randomUUID();
const table = await req("/tables", host, {
  module: "dice-chat",
  title: "战棋联调 · 山间旅馆",
  password,
});
const desk = "/tables/" + table.id,
  endpoint = desk + "/tactical";
const get = (user) => req(endpoint, user);
const cmd = async (user, action, status, version) =>
  req(endpoint, user, { action, version: version ?? (await get(user)).version }, "POST", status);
try {
  await get(host);
  await req(endpoint, a, undefined, "GET", 403);
  for (const player of [a, b]) await req(desk + "/join", player, { password });
  const widgets = [
    { key: "dex", kind: "number", label: "敏捷", tactical: { movement: "floor([dex]/10)+2" } },
    { key: "per", kind: "number", label: "感知", tactical: { vision: "floor([per]/10)+2" } },
    { key: "life", kind: "resource", label: "生命", tactical: { bar: true, downAt: 0 } },
    {
      key: "secret",
      kind: "resource",
      label: "主持数值",
      see: "hosts",
      edit: "host",
      tactical: { bar: true },
    },
  ].map((w) => ({ ...w, id: "w_" + w.key, span: 6 }));
  const api = "/dice-chat" + desk;
  await req(api + "/template", host, { name: "夜行", widgets }, "PUT");
  for (const player of [a, b])
    await req(
      api + "/custom-sheets/" + player.user.id,
      player,
      {
        characterName: player.user.displayName,
        values: { dex: 60, per: 40, life: { current: 12, max: 15 } },
      },
      "PUT",
    );
  let v = await get(host);
  const id = "player:" + a.user.id,
    idb = "player:" + b.user.id;
  assert.equal(v.cards.find((c) => c.id === id).movement, 8);
  assert.equal(v.cards.find((c) => c.id === id).vision, 6);
  v = await cmd(host, {
    op: "settings",
    settings: { ...v.settings, enabled: true, turn: "shared", fog: true, share: "individual" },
  });
  const scene = (key) => ({
    id: key,
    name: key,
    width: 12,
    height: 5,
    ground: Array(60).fill(1),
    rugs: Array(60).fill(0),
    objects: Array(60).fill(0),
    props: Array(60).fill(0),
    blocked: Array(60).fill(0),
  });
  const inn = scene("inn"),
    garden = scene("garden");
  inn.objects[14] = 20;
  inn.secrets = [14];
  inn.pawns = [{ x: 5, y: 1, name: "向导", hidden: false, portrait: 1 }];
  inn.blocked[15] = 1;
  inn.opaque = inn.blocked.slice();
  inn.portals = [{ x: 2, y: 1, target: "garden", kind: "door", name: "庭院", to: { x: 2, y: 2 } }];
  garden.spawns = [
    { x: 2, y: 3, group: "门" },
    { x: 4, y: 3, group: "门" },
  ];
  v = await cmd(host, { op: "publish", scenes: [inn, garden] });
  const npc = v.scenes[0].pawns[0].id;
  await cmd(host, { op: "deploy", id, scene: "inn", x: 1, y: 1 });
  await cmd(host, { op: "deploy", id: idb, scene: "garden", x: 1, y: 1 });
  assert.equal((await get(a)).scenes.length, 0);
  const move = { op: "move", id, scene: "inn", x: 2, y: 1 };
  await cmd(a, move, 403);
  await cmd(a, { op: "design", id, lamp: { range: 12, angle: 60, name: "手电筒" } });
  await req(desk + "/start", host, {});
  await cmd(host, { op: "round" });
  v = await get(a);
  assert.equal(v.scenes.length, 1);
  assert.equal(v.scenes[0].id, "inn");
  assert.equal(v.scenes[0].objects[14], 0);
  assert.equal(v.scenes[0].ground[16], 0);
  assert(!JSON.stringify(v).includes("主持数值"));
  assert(!JSON.stringify(v).includes("garden"));
  assert.equal((await get(b)).scenes[0].id, "garden");
  await cmd(b, move, 403);
  await cmd(a, { op: "switch", id, on: true }, 409);
  await cmd(host, { op: "approve", id, allow: true });
  await cmd(a, { op: "switch", id, on: true });
  await cmd(a, { op: "design", id, lamp: { range: 20, angle: 60, name: "手电筒" } });
  await cmd(a, { op: "switch", id, on: true }, 409);
  await cmd(host, { op: "cell", scene: "inn", kind: "private", user: a.user.id, x: 2, y: 1 });
  assert.equal((await get(a)).scenes[0].objects[14], 20);
  await cmd(host, { op: "manage", id: npc, controller: a.user.id });
  await cmd(a, { op: "emotion", id: npc, icon: "skull" });
  await cmd(host, { op: "manage", id: npc, controller: null });
  await cmd(a, { op: "emotion", id: npc, icon: "skull" }, 403);
  v = await cmd(a, move);
  assert.equal(v.scenes[0].pawns.find((t) => t.id === id).remaining, 7);
  await cmd(a, move, 409, v.version - 1);
  v = await cmd(a, { op: "portal", id });
  assert.equal(v.scenes.length, 1);
  assert.equal(v.scenes[0].id, "garden");
  v = await cmd(host, { op: "transfer", scene: "garden", ids: [id, idb], group: "门" });
  assert.equal(new Set(v.scenes[1].pawns.map((p) => p.x)).size, 2);
  // Two different players move from the same revision. Exactly one wins, the other can retry.
  const actions = [a, b].map((user, i) => {
    const pawn = v.scenes[1].pawns.find((p) => p.id === (i ? idb : id));
    return {
      user,
      action: { op: "move", id: pawn.id, scene: "garden", x: pawn.x, y: 2 },
      before: pawn.remaining,
    };
  });
  const results = await Promise.all(
    actions.map(({ user, action }) => cmd(user, action, "race", v.version)),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const loser = results.findIndex((r) => r.status === 409);
  assert.equal(results[loser].code, "TACTICAL_VERSION");
  const raced = await get(host);
  assert.equal(raced.version, v.version + 1);
  assert.equal(raced.scenes[1].pawns.find((p) => p.id === actions[loser].action.id).y, 3);
  await cmd(actions[loser].user, actions[loser].action);
  const retried = await get(host);
  for (const { action, before } of actions) {
    const p = retried.scenes[1].pawns.find((p) => p.id === action.id);
    assert.equal(p.y, 2);
    assert.equal(p.remaining, before - 1);
  }
  for (let i = 0; i < 4; i++)
    await cmd(
      a,
      { op: "mark", scene: "garden", kind: "pin", text: "灯", x: 2, y: 3 },
      i === 3 ? 409 : undefined,
    );
  await req(
    api + "/custom-sheets/" + a.user.id,
    host,
    { values: { life: { current: 0, max: 15 } } },
    "PUT",
  );
  v = await get(a);
  assert.equal(v.scenes[0].pawns.find((t) => t.id === id).down, true);
  await cmd(a, { op: "move", scene: "garden", id, x: 3, y: 3 }, 403);
  await cmd(host, { op: "settings", settings: { ...v.settings, turn: "ordered" } });
  v = await cmd(host, { op: "round" });
  assert.equal(v.turnId, npc);
  v = await cmd(host, { op: "round" });
  assert.equal(v.turnId, id);
  console.log(
    "Tactical REST flow OK: template, two players, NPC, review, turns, fog, split party, private reveal, transfer, concurrent movement, retry and annotations",
  );
} finally {
  await req(desk + "/end", host, {}).catch(() => {});
  for (const user of [host, a, b]) await req("/auth/logout", user, {}).catch(() => {});
}
