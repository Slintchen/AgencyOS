// Read-only QA for an existing, started local investigation. No DB access or saved sessions.
import assert from "node:assert/strict";
const scenario = process.argv[2];
if (!/^[a-f0-9-]{36}$/i.test(scenario ?? "")) throw Error("Provide a local CoC7 scenario ID");
const root = "http://127.0.0.1:5176/api/v1";
async function request(path, session, body) {
  const r = await fetch(root + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    headers: {
      ...(session ? { Authorization: `Bearer ${session.token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json();
  if (!r.ok) throw Error(`${path}: ${r.status} ${data.error?.code}`);
  return data.data;
}
const accounts = [];
async function login(role) {
  const email = process.env[`COC_${role}_EMAIL`],
    password = process.env[`COC_${role}_PASSWORD`];
  if (!email || !password)
    throw Error(`Set COC_${role}_EMAIL and COC_${role}_PASSWORD for the local preview`);
  const user = await request("/auth/login", undefined, { email, password });
  accounts.push(user);
  return user;
}
try {
  const keeper = await login("KEEPER"),
    user = await login("PLAYER");
  const module = (await request("/modules", user)).modules.find((m) => m.id === "coc7");
  assert(
    module?.state === "running" && module.tables.features.tacticalMap && !module.tables.generic,
  );
  const path = `/tables/${scenario}/tactical`;
  const [room, full, player] = await Promise.all([
    request(`/coc7/scenarios/${scenario}/room`, user),
    request(path, keeper),
    request(path, user),
  ]);
  assert.equal(room.scenario.keeperId, keeper.user.id);
  assert.equal(room.scenario.status, "active");
  const enrolled = room.scenario.participants.find((p) => p.userId === user.user.id);
  const investigator = room.characters.find((c) => c.id === enrolled.characterId);
  const id = `investigator:${investigator.id}`;
  assert(full.settings.enabled && full.scenes.length && player.scenes.length);
  assert.deepEqual(
    player.cards.map((c) => c.id),
    [id],
  );
  assert.equal(player.cards[0].movement, investigator.derived.move);
  const pawn = player.scenes.flatMap((m) => m.pawns).find((t) => t.id === id);
  assert(pawn?.controls);
  assert.equal(pawn.bars.find((b) => b.name === "HP").current, investigator.resources.hp);
  const controlled = full.scenes
    .filter((m) => m.pawns.some((t) => !t.hidden && t.controller === user.user.id))
    .map((m) => m.id);
  assert.deepEqual(
    player.scenes.map((m) => m.id),
    controlled,
  );
  for (const scene of player.scenes) {
    for (const key of ["privateItems", "secrets", "spawns", "portals", "opaque"])
      assert(!Object.hasOwn(scene, key));
    for (const p of scene.pawns) if (p.id !== id) assert(!p.bars?.length);
    for (const [i, fog] of scene.fog.entries())
      if (!fog)
        for (const k of ["ground", "rugs", "objects", "props", "blocked"])
          assert.equal(scene[k][i], 0);
  }
  console.log(
    "CoC7 REST views OK: enrolled investigator, MOV, HP, controlled scenes, fog and private fields",
  );
} finally {
  for (const u of accounts) await request("/auth/logout", u, {}).catch(() => {});
}
