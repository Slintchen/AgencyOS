import assert from "node:assert/strict";
import test from "node:test";
import diceChat from "../../../examples/modules/dice-chat/index.js";
import { apply, isBuiltInSprite } from "../src/platform/tactical-actions.js";
import {
  tacticalEventDefinitions,
  validateTacticalEventConfiguration,
} from "../src/platform/tactical-events.js";
import { blankGame, tacticalRequest, type Context } from "../src/platform/tactical-model.js";
import { project } from "../src/platform/tactical-view.js";
import { tacticalPolicy } from "../src/sdk/tactical.js";

const exhaust = { op: "manage", id: "hero", exhaust: true } as const;
const step = { op: "move", id: "hero", scene: "hall", x: 0, y: 0 } as const;

function table(turn: "shared" | "ordered" = "shared") {
  const host: Context = {
    user: "host",
    host: true,
    active: true,
    players: ["a", "b"],
    cards: [
      { id: "hero", name: "旅人", movement: 3, owner: "a", down: false },
      { id: "guard", name: "看守" },
    ],
    policy: tacticalPolicy.parse(diceChat.tables.tactical),
  };
  const player = (user = "a"): Context => ({ ...host, host: false, user });
  const game = blankGame(host.policy);
  game.settings = { ...game.settings, enabled: true, turn };
  const cells = () => Array(5).fill(0);
  apply(
    game,
    {
      op: "publish",
      scenes: [
        {
          id: "hall",
          name: "长廊",
          width: 5,
          height: 1,
          ground: cells(),
          rugs: cells(),
          objects: cells(),
          props: cells(),
          blocked: cells(),
          portals: [{ x: 0, y: 0, kind: "door", name: "门", target: "hall", to: { x: 2, y: 0 } }],
        },
      ],
    },
    { ...host, active: false },
  );
  apply(game, { op: "deploy", id: "hero", scene: "hall", x: 1, y: 0 }, host);
  apply(game, { op: "deploy", id: "guard", scene: "hall", x: 4, y: 0 }, host);
  apply(game, { op: "round" }, host);
  return { game, host, player };
}

test("exhaust is a boolean opt-in at both event validation and execution", () => {
  const { game, host, player } = table();
  assert.equal(host.policy.exhaust, true);
  assert(!tacticalPolicy.safeParse({ exhaust: 1 }).success);
  assert(
    !tacticalRequest.safeParse({ version: 0, action: { ...exhaust, exhaust: "true" } }).success,
  );
  const events = tacticalEventDefinitions.parse([
    {
      id: "capture",
      title: "入狱",
      audience: { kind: "host" },
      triggers: [{ id: "start", type: "manual" }],
      steps: [
        {
          id: "branch",
          kind: "condition",
          branches: [
            { id: "yes", condition: { op: "players_in_scene", scene: "hall" }, steps: [] },
          ],
          else: { id: "no", steps: [{ id: "fall", kind: "tactical_action", action: exhaust }] },
        },
      ],
    },
  ]);
  validateTacticalEventConfiguration(events, [], game, host.policy);
  game.settings.fog = true;
  const before = structuredClone(game);
  for (const policy of [{}, { exhaust: false }]) {
    assert.throws(() => validateTacticalEventConfiguration(events, [], game, policy), /模块未授权/);
    assert.throws(() => apply(game, { ...exhaust, override: true }, { ...host, policy }), {
      status: 409,
      code: "TACTICAL_RULE",
    });
  }
  assert.throws(() => apply(game, { ...exhaust, remove: true }, host), /不能同时移除/);
  assert.throws(() => apply(game, exhaust, player()), { status: 403, code: "TACTICAL_FORBIDDEN" });
  assert.deepEqual(game, before);
  apply(game, { ...exhaust, exhaust: false }, { ...host, policy: {} });
  assert.equal(game.tokens[0].remaining, 3);
  game.settings.turn = "free";
  assert.throws(
    () => validateTacticalEventConfiguration(events, [], game, host.policy),
    /自由行动/,
  );
  assert.throws(() => apply(game, exhaust, host), /自由行动/);
});

test("exhaust lasts one full round and never edits a sheet, posture, control or another pawn", () => {
  const { game, host, player } = table();
  const original = structuredClone(host.cards);
  apply(game, step, player());
  apply(game, { ...exhaust, override: true }, host);
  const pawn = () => project(game, player()).scenes[0].pawns.find((p) => p.id === "hero")!;
  assert.equal(pawn().down, true);
  assert.equal(pawn().remaining, 0);
  assert.equal(pawn().move, 3);
  apply(game, { op: "manage", id: "hero", override: null, exhaust: false }, host);
  assert.equal(pawn().down, false);
  assert.equal(pawn().controls, true);
  assert.equal(pawn().locked, true);
  assert.equal(pawn().player, false);
  assert.equal(game.tokens[1].remaining, game.settings.move);
  assert.throws(() => apply(game, { ...step, x: 1 }, player()), { status: 403 });
  assert.throws(() => apply(game, { op: "portal", id: "hero" }, player()), { status: 403 });
  assert.throws(() => apply(game, { op: "face", id: "hero", facing: 2 }, player()), {
    status: 403,
  });
  apply(game, { op: "portal", id: "hero" }, host);
  apply(game, { ...step, x: 1 }, host);
  assert.equal(pawn().remaining, 0);
  apply(game, { op: "round" }, host);
  assert.equal(pawn().remaining, 3);
  assert.equal(pawn().locked, false);
  apply(game, step, player());
  assert.deepEqual(host.cards, original);
});

test("NPC controller hand-off and ordered turns cannot restore the budget early", () => {
  const { game, host, player } = table("ordered");
  const move = { ...step, id: "guard", x: 3 };
  apply(game, { ...exhaust, id: "guard", controller: "a" }, host);
  apply(game, { op: "manage", id: "guard", controller: "b" }, host);
  apply(game, { op: "round" }, host);
  assert.equal(game.round, 1);
  assert.equal(game.turnId, "guard");
  assert.equal(game.tokens[1].remaining, 0);
  assert.throws(() => apply(game, move, player("b")), { status: 403 });
  apply(game, { op: "round" }, host);
  assert.equal(game.round, 2);
  assert.equal(game.tokens[1].remaining, game.settings.move);
  assert.throws(() => apply(game, move, player("b")), { status: 403 });
  apply(game, { op: "round" }, host);
  assert.throws(() => apply(game, move, player("a")), { status: 403 });
  apply(game, move, player("b"));
});

test("ordinary last-step portals, free positioning and turn-mode reset remain distinct", () => {
  const { game, host, player } = table();
  game.tokens[0].remaining = 1;
  apply(game, step, player());
  assert.equal(game.tokens[0].remaining, 0);
  apply(game, { op: "portal", id: "hero" }, player());
  assert.equal(game.tokens[0].x, 2);
  game.settings.free = true;
  apply(game, exhaust, host);
  assert.throws(() => apply(game, { ...step, x: 1.5 }, player()), { status: 403 });
  apply(game, { op: "settings", settings: { ...game.settings, turn: "free" } }, host);
  apply(game, { ...step, x: 1.5 }, player());
  assert.equal(game.tokens[0].x, 1.5);
});

test("ordinary movement and effects cannot inherit an earlier event's audience", () => {
  const { game, host } = table();
  const [scene] = game.scenes;
  const [hero] = game.tokens;
  const viewers = { visibleTo: ["a"], audience: { kind: "table" as const } };
  hero.walkViewers = viewers;
  apply(game, step, host);
  assert.equal(hero.walkViewers, undefined);
  hero.walkViewers = viewers;
  apply(game, { op: "portal", id: "hero" }, host);
  assert.equal(hero.walkViewers, undefined);
  assert.equal(hero.from, undefined);
  hero.jumpViewers = viewers;
  apply(game, { op: "emotion", id: "hero", icon: "?" }, host);
  assert.deepEqual(hero.jumpViewers, viewers);
  apply(game, { op: "emotion", id: "hero", icon: "!", jump: true }, host);
  assert(hero.jumpId);
  assert.equal(hero.jumpViewers, undefined);
  scene.effectViewers = viewers;
  apply(game, { op: "weather", scene: "hall", weather: "clear", effect: "fade" }, host);
  assert.equal(scene.effectViewers, undefined);
  scene.effectViewers = viewers;
  apply(game, { op: "cell", kind: "reveal", scene: "hall", x: 1, y: 0 }, host);
  assert(scene.effectId);
  assert.equal(scene.effectViewers, undefined);
});

test("a former faction member sees the world state but not the faction's animation cues", () => {
  const { game, host, player } = table();
  const [hero, guard] = game.tokens;
  const viewers = {
    visibleTo: ["a"],
    audience: { kind: "faction" as const, scene: "hall", faction: hero.faction },
  };
  game.settings.fog = false;
  Object.assign(game.scenes[0], {
    effect: "fade",
    effectId: "dim",
    effectDurationMs: 900,
    effectViewers: viewers,
  });
  Object.assign(guard, {
    from: { x: 3, y: 0 },
    walkViewers: viewers,
    jumpId: "jump",
    jumpViewers: viewers,
  });
  const read = () => project(game, player()).scenes[0];
  assert.equal(read().effectId, "dim");
  assert.equal(read().pawns[1].jumpId, "jump");
  assert(read().pawns[1].from);
  apply(game, { op: "manage", id: hero.id, faction: "elsewhere" }, host);
  const current = read();
  assert.equal(current.pawns[1].x, 4);
  assert.doesNotMatch(JSON.stringify(current), /effect|jumpId|"from"|visibleTo|Viewers/);
});

test("portable pawns allow built-in appearances but not personal or external sprites", () => {
  for (const sprite of [
    "lpc1:a",
    "mini1:2",
    "elf.png",
    "skeleton.png",
    "pack1:agencyos-64px:标准:body1",
  ])
    assert(isBuiltInSprite(sprite));
  for (const sprite of [
    "",
    "https://example.org/elf.png",
    "data:image/png;base64,AA==",
    "pack1:private:标准:body1",
  ])
    assert(!isBuiltInSprite(sprite));
});
