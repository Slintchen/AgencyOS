import test from "node:test";
import assert from "node:assert/strict";
import { packageModule } from "../src/platform/module-packages.js";
import { resolveTableFeatures } from "../src/sdk/table-features.js";
import { tacticalNumber, validateTacticalFormula } from "../src/sdk/tactical.js";
import {
  blankGame,
  tacticalRequest,
  type Context,
  type Scene,
  type Game,
} from "../src/platform/tactical-model.js";
import { apply } from "../src/platform/tactical-actions.js";
import { project, sight, line } from "../src/platform/tactical-view.js";

const user = (id = "a"): Context => ({
  user: id,
  host: id === "host",
  active: true,
  players: ["a", "b"],
  cards: [
    { id: "a", owner: "a", name: "A", vision: 2, movement: 4 },
    { id: "b", owner: "b", name: "B", vision: 2, movement: 5 },
  ],
  policy: { turns: ["shared", "ordered"], downMove: "host", downVision: "host" },
});
const gm = user("host");
function scene(id: string): Scene {
  const empty = () => Array(65).fill(0);
  return {
    id,
    name: id,
    width: 13,
    height: 5,
    ground: empty().fill(1),
    rugs: empty(),
    objects: empty(),
    props: empty(),
    blocked: empty(),
  };
}
function game() {
  const g = blankGame(gm.policy);
  g.settings = { ...g.settings, enabled: true, fog: true, turn: "shared" };
  apply(g, { op: "publish", scenes: [scene("hall"), scene("loft")] }, { ...gm, active: false });
  for (const [i, id] of ["a", "b"].entries())
    apply(g, { op: "deploy", scene: "hall", id, x: i ? 10 : 2, y: 2 }, { ...gm, active: false });
  return g;
}
function move(g: Game, x: number, y = 2) {
  apply(g, { op: "move", id: "a", x, y, scene: "hall" }, user());
}
test("formulas resolve resources and attributes and reject unsupported expressions", () => {
  validateTacticalFormula("30 / ([dex] - 10)", (key) => assert.equal(key, "dex"));
  assert.throws(() => validateTacticalFormula("[dex] / 0", () => {}));
  assert.throws(() => validateTacticalFormula("[dex] + 1)", () => {}));
  const read = (key: string, part: string) => (key === "感知" ? 40 : part === "max" ? 10 : 4);
  assert.equal(tacticalNumber("floor([感知]/10)+2", read), 6);
  assert.equal(tacticalNumber("clamp(([life.max]-[life.current])*2,0,10)", read), 10);
  for (const expr of ["1/0", "min(1)", "1d20", "floor(1", "Infinity", "1.2.3", "[x] +"])
    assert.throws(() => tacticalNumber(expr, read));
});
test("three sight policies, cones, opaque corners and transparent barriers", () => {
  const g = game(),
    m = g.scenes[0],
    a = user();
  const visible = () => sight(m, "a", g, a);
  assert(visible().has(36));
  g.settings.share = "individual";
  assert(!visible().has(36));
  g.settings.share = "faction";
  assert(visible().has(36));
  g.tokens[1].faction = "other";
  assert(!visible().has(36));
  m.blocked[29] = 1;
  assert(visible().has(30));
  m.opaque![29] = 1;
  assert(visible().has(29));
  assert(!visible().has(30));
  m.opaque![41] = 1;
  assert(!line(m, g.tokens[0], { x: 3, y: 3 }, m.opaque!));
  g.settings.shape = "cone";
  assert(!visible().has(27));
  assert(visible().has(41));
});
test("secret tiles and raster fragments stay private even across exploration and party splits", () => {
  const g = game(),
    m = g.scenes[0],
    a = user();
  g.settings.share = "individual";
  m.secrets = [29];
  m.objects[29] = 4097;
  m.pictures = { 4097: "item", 80000001: "seen", 80000002: "unseen" };
  m.underlay = Array(65).fill(80000002);
  m.underlay![28] = 80000001;
  m.portals = [{ x: 2, y: 2, name: "secret", kind: "door", target: "loft", to: { x: 1, y: 1 } }];
  const v = project(g, a);
  assert.deepEqual(v.scenes[0].pictures, { "80000001": "seen", "80000002": "unseen" });
  m.underlay![28] = 80000002;
  m.underlay![0] = 80000001;
  assert(!project(g, a).scenes[0].pictures[80000001]);
  assert(!JSON.stringify(v).includes("loft"));
  assert.equal(v.scenes[0].objects[29], 0);
  apply(g, { op: "cell", kind: "private", scene: "hall", x: 3, y: 2, user: "a" }, gm);
  assert.equal(project(g, a).scenes[0].objects[29], 4097);
  apply(g, { op: "round" }, gm);
  apply(g, { op: "portal", id: "a" }, a);
  assert.deepEqual(
    project(g, a).scenes.map((s) => s.id),
    ["loft"],
  );
  assert.deepEqual(
    project(g, user("b")).scenes.map((s) => s.id),
    ["hall"],
  );
  assert.equal(project(g, gm).scenes.length, 2);
});
test("personal memory retains old static objects but never a hidden or live actor", () => {
  const g = game();
  g.settings.share = "individual";
  g.scenes[0].objects[27] = 20;
  apply(g, { op: "round" }, gm);
  move(g, 4);
  g.scenes[0].objects[27] = 21;
  const m = project(g, user()).scenes[0];
  assert.equal(m.fog[27], 1);
  assert.equal(m.objects[27], 20);
  assert.equal(m.pawns.length, 1);
  apply(g, { op: "cell", kind: "hide", x: 1, y: 2, scene: "hall" }, gm);
  assert.equal(project(g, user()).scenes[0].objects[27], 0);
});
test("unified and ordered turns debit movement once, enforce ownership and down policy", () => {
  const g = game();
  assert.throws(() => move(g, 3));
  apply(g, { op: "round" }, gm);
  move(g, 4);
  move(g, 6);
  assert.equal(g.tokens[0].remaining, 0);
  assert.throws(() => move(g, 7));
  apply(g, { op: "settings", settings: { ...g.settings, turn: "ordered" } }, gm);
  apply(g, { op: "round" }, gm);
  assert.equal(g.turnId, "a");
  apply(g, { op: "round" }, gm);
  assert.equal(g.turnId, "b");
  assert.throws(() => move(g, 7));
  apply(g, { op: "round" }, gm);
  assert.equal(g.round, 2);
  const down = user();
  down.cards[0].down = true;
  assert.equal(project(g, down).scenes[0].pawns[0].vision, 0);
  assert.throws(() => apply(g, { op: "move", scene: "hall", id: "a", x: 7, y: 2 }, down));
  g.settings.downVision = "half";
  g.settings.downMove = true;
  assert.equal(project(g, down).scenes[0].pawns[0].vision, 1);
  apply(g, { op: "move", scene: "hall", id: "a", x: 7, y: 2 }, down);
});
test("a walk tells viewers where it set out; every other change of place is a jump", () => {
  const g = game();
  const seen = (c: Context) => project(g, c).scenes[0].pawns.find((p) => p.id === "a");
  const from = (c: Context) => seen(c)?.from;
  apply(g, { op: "move", id: "a", scene: "hall", x: 8, y: 2 }, gm);
  assert.deepEqual(g.tokens[0].from, { x: 2, y: 2 });
  assert.deepEqual(from(gm), { x: 2, y: 2 });
  assert.deepEqual(from(user()), { x: 2, y: 2 });
  // B sees A arrive but not the cell it left.
  assert.equal(seen(user("b"))?.x, 8);
  assert.equal(from(user("b")), undefined);
  apply(g, { op: "move", id: "a", scene: "hall", x: 9, y: 1 }, gm);
  assert.deepEqual(from(user("b")), { x: 8, y: 2 });
  apply(g, { op: "deploy", scene: "hall", id: "a", x: 11, y: 2 }, gm);
  assert.equal(g.tokens[0].from, undefined);
  assert.equal(from(gm), undefined);
  apply(g, { op: "move", id: "a", scene: "hall", x: 11, y: 3 }, gm);
  assert.deepEqual(from(gm), { x: 11, y: 2 });
  g.settings.free = true;
  apply(g, { op: "move", id: "a", scene: "hall", x: 11.5, y: 3.5 }, gm);
  assert.equal(from(gm), undefined);
});
test("lamp approval cannot be carried over to modified equipment, icons do not change down state", () => {
  const g = game();
  g.settings.share = "individual";
  const a = user();
  const lamp = { name: "torch", range: 9, angle: 45 };
  const emit = () => sight(g.scenes[0], "a", g, a).has(34);
  apply(g, { op: "design", id: "a", lamp }, a);
  assert.throws(() => apply(g, { op: "switch", id: "a", on: true }, a));
  apply(g, { op: "approve", id: "a", allow: true }, gm);
  apply(g, { op: "switch", id: "a", on: true }, a);
  g.tokens[0].facing = 2;
  assert(emit());
  apply(g, { op: "design", id: "a", lamp: { ...lamp, angle: 60 } }, a);
  assert(!emit());
  apply(g, { op: "emotion", id: "a", icon: "skull" }, a);
  assert.equal(project(g, a).scenes[0].pawns[0].down, false);
});
test("group transfers are all-or-nothing and free positioning uses Euclidean cost", () => {
  const g = game();
  g.settings.free = true;
  apply(g, { op: "round" }, gm);
  assert.throws(() => move(g, 3.5, 4), /可见区域/);
  g.settings.fog = false;
  move(g, 3.5, 4);
  assert.equal(g.tokens[0].remaining, 1.5);
  g.scenes[1].spawns = [{ x: 2, y: 1, group: "stairs" }];
  const transfer = { op: "transfer" as const, ids: ["a", "b"], scene: "loft", group: "stairs" };
  assert.throws(() => apply(g, transfer, gm));
  assert(g.tokens.every((t) => t.scene === "hall"));
  g.scenes[1].spawns.push({ x: 3, y: 1, group: "stairs" });
  apply(g, transfer, gm);
  assert.notEqual(g.tokens[0].x, g.tokens[1].x);
});

test("pawns wear the built-in pack by recipe: kept as written, for the host and the players", () => {
  const recipe = "pack1:agencyos-64px:标准:body1.top3.hair4.hat1:.2c5aa8.b04a5a...";
  const g = blankGame(gm.policy);
  g.settings = { ...g.settings, enabled: true, fog: false };
  const idle = { ...gm, active: false };
  function publish(sprite: string) {
    const pawn = { x: 5, y: 2, name: "侦探", portrait: 0, hidden: false, sprite };
    const action = { op: "publish", scenes: [{ ...scene("hall"), pawns: [pawn] }] };
    apply(g, tacticalRequest.parse({ version: 0, action }).action, idle);
  }
  publish(recipe);
  apply(g, { op: "deploy", scene: "hall", id: "a", x: 2, y: 2 }, idle);
  // A player's own pawn takes one too, beside the PNG sheets it always took.
  apply(g, { op: "design", id: "a", sprite: recipe }, user());
  for (const viewer of [gm, user()]) {
    const { pawns } = project(g, viewer).scenes[0];
    assert.deepEqual(
      pawns.map((p) => p.sprite),
      [recipe, recipe],
    );
  }
  // The server does not look into the art: parts a later version adds are the clients' business.
  publish("pack1:agencyos-64px:新体型:body2.hair99");
  for (const bad of [
    "pack1:",
    "pack1:agencyos-64px:标准:top3",
    "pack1:agencyos-64px:标准:body1.body2",
    "pack1:agencyos-64px:标准:body1.sword1",
    "pack1:agencyos-64px:标准:body1:ffffff",
    "pack1:agencyos-64px:标准:body1|elf.png",
    "pack1:agencyos-64px:<b>:body1",
    // Another pack can be removed or replaced, or is only in one browser.
    "pack1:my-pack:标准:body1",
  ]) {
    assert.throws(() => publish(bad), /配方无效/, bad);
    assert.throws(() => apply(g, { op: "design", id: "a", sprite: bad }, user()), /配方无效/, bad);
  }
  assert.throws(() => publish(recipe.padEnd(161, ".")), /160/);
});

test("downed players only receive active allies' shared vision and permitted light", () => {
  const g = game(),
    a = user();
  a.cards[0].down = true;
  const m = g.scenes[0];
  m.lights = [{ x: 5, y: 2, range: 1, angle: 360, facing: 0, on: true }];
  g.settings.share = "individual";
  assert.equal(sight(m, "a", g, a).size, 0);
  g.settings.share = "team";
  assert(sight(m, "a", g, a).has(36));
  assert(sight(m, "a", g, a).has(31));
  g.settings.share = "faction";
  g.tokens[1].faction = "other";
  assert.equal(sight(m, "a", g, a).size, 0);
});
test("opt-in packages leave old module defaults alone and enforce declared turn and down policies", () => {
  const data = {
    format: 1,
    id: "night",
    name: "Night",
    version: "1.0.0",
    sdk: "0.3.2",
    dice: { freeRolls: false },
  };
  const pack = (tables: object) =>
    packageModule(JSON.stringify({ ...data, tables: { generic: {}, ...tables } }));
  assert.equal(resolveTableFeatures(pack({}).tables).tacticalMap, false);
  const m = pack({
    features: { tacticalMap: true, board: false },
    tactical: { turns: ["ordered"], downVision: "half", downMove: "allow" },
  });
  assert.equal(resolveTableFeatures(m.tables).tacticalMap, true);
  assert.equal(resolveTableFeatures(m.tables).board, false);
  const policy = m.tables.tactical!;
  const g = blankGame(policy),
    c = { ...gm, active: false, policy };
  assert.equal(g.settings.turn, "ordered");
  assert.equal(g.settings.downVision, "half");
  assert.equal(g.settings.downMove, true);
  for (const patch of [
    { turn: "shared" as const },
    { downMove: false },
    { downVision: "none" as const },
  ])
    assert.throws(() => apply(g, { op: "settings", settings: { ...g.settings, ...patch } }, c));
  assert.throws(() => pack({ tactical: { turns: ["unknown"] } }));
});
