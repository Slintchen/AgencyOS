import assert from "node:assert/strict";
import test from "node:test";
import { bundledTileCounts as webTileCounts } from "../../web/src/platform/tactical-map/bundledSheets.js";
import { sheetStride } from "../../web/src/platform/tactical-map/model.js";
import { oriented } from "../../web/src/platform/tactical-map/transform.js";
import { bundledTileCounts } from "../src/platform/setup/tiles.js";
import { apply } from "../src/platform/tactical-actions.js";
import type { TacticalEventStep } from "../src/platform/tactical-events.js";
import { blankGame, type Action, type Context } from "../src/platform/tactical-model.js";
import {
  compileSetup,
  tacticalSetup,
  tacticalSetupRequest,
  validateSetup,
  type TacticalSetup,
} from "../src/platform/tactical-setup.js";

const host: Context = {
  host: true,
  active: false,
  user: "host",
  players: ["player-a", "player-b"],
  cards: [
    { id: "card-a", name: "甲", owner: "player-a" },
    { id: "card-b", name: "乙", owner: "player-b" },
    { id: "other", name: "丙", owner: "player-a" },
    { id: "stale", name: "旧卡", owner: "left" },
    { id: "npc", name: "无主卡" },
  ],
  policy: { exhaust: true },
};
const bindings = [
  { slotId: "ally", cardId: "card-b" },
  { slotId: "hero", cardId: "card-a" },
];

function room(id: string, npc: string) {
  const cells = () => Array<number>(16).fill(0);
  return {
    id,
    name: id,
    width: 4,
    height: 4,
    ground: cells(),
    rugs: cells(),
    props: cells(),
    blocked: cells(),
    objects: cells(),
    pawns: [{ id: npc, name: npc, x: 3, y: 0, hidden: false, portrait: 0 }],
  };
}

const transfer: Action = { op: "transfer", scene: "cell", group: "door", ids: ["hero", "ally"] };
function fixture(action: Action = transfer): TacticalSetup {
  return {
    scenes: [
      room("hall", "watch"),
      {
        ...room("cell", "guard"),
        spawns: [
          { x: 0, y: 2, group: "door" },
          { x: 1, y: 2, group: "door" },
        ],
      },
    ],
    slots: [
      { id: "hero", name: "主角", scene: "hall", x: 0, y: 0 },
      { id: "ally", name: "同伴", scene: "hall", x: 1, y: 0 },
    ],
    events: [
      {
        id: "the-door",
        title: "牢房",
        audience: { kind: "witnesses", scene: "cell", x: 0, y: 2 },
        triggers: [{ id: "start", type: "manual" }],
        steps: [
          { id: "send", kind: "tactical_action", action },
          {
            id: "test",
            kind: "condition",
            branches: [
              {
                id: "here",
                condition: { op: "players_in_scene", scene: "cell" },
                steps: [
                  {
                    id: "turn",
                    kind: "tactical_action",
                    action: { op: "face", id: "guard", facing: 1 },
                  },
                  {
                    id: "fall",
                    kind: "tactical_action",
                    action: { op: "manage", id: "hero", override: true, exhaust: true },
                  },
                ],
              },
            ],
            else: {
              id: "away",
              steps: [
                {
                  id: "jump",
                  kind: "tactical_action",
                  action: { op: "emotion", id: "watch", icon: "!" },
                },
              ],
            },
          },
        ],
      },
    ],
    variables: [
      { id: "count", scope: "global", type: "int", name: "次数", initialValue: 3 },
      {
        id: "who",
        scope: "scene",
        scene: "cell",
        type: "string",
        name: "谁",
        initialValue: "hero",
      },
    ],
    utcOffsetMinutes: -300,
  };
}

function fallback(setup: TacticalSetup) {
  const step = setup.events[0].steps[1];
  assert.ok(step.kind === "condition" && step.else);
  return step.else.steps;
}

test("one isolated install advances both revisions, remaps branches and resets progress", () => {
  const setup = fixture();
  const previous = blankGame(host.policy);
  previous.settings.fog = true;
  previous.version = 7;
  previous.round = 20;
  previous.turnId = "old";
  previous.memory.push({ scene: "old", user: "player-a", seen: {} });
  previous.designs.push({ id: "card-a", sprite: "elf.png" });
  const snapshot = structuredClone({ previous, setup, host });
  validateSetup(setup, host.policy);
  const { game, events } = compileSetup(setup, bindings, previous, host, 8);
  assert.equal(game.version, 8);
  assert.equal(events.revision, 9);
  assert.deepEqual(game.settings, { ...previous.settings, enabled: true });
  assert.deepEqual(game.designs, previous.designs);
  assert.equal(game.round, 0);
  assert.equal(game.turnId, undefined);
  assert.deepEqual(game.memory, []);
  assert.deepEqual(events.runs, []);
  assert.deepEqual(events.globalValues, { count: 3 });
  assert.deepEqual(events.sceneValues, { cell: { who: "hero" } });
  assert.equal(events.utcOffsetMinutes, -300);
  const [watch, guard, hero, ally] = game.tokens;
  assert.ok(watch.manual && guard.manual && watch.id !== guard.id);
  assert.equal(hero.name, "甲");
  assert.equal(ally.name, "乙");
  const [send, branch] = events.definitions[0].steps;
  assert.ok(send.kind === "tactical_action" && branch.kind === "condition");
  assert.deepEqual(send.action, { ...transfer, ids: ["card-a", "card-b"] });
  const [turn, fall] = branch.branches[0].steps;
  const jump = branch.else?.steps[0];
  assert.ok(turn.kind === "tactical_action" && fall.kind === "tactical_action");
  assert.ok(jump?.kind === "tactical_action");
  assert.deepEqual(turn.action, { op: "face", id: guard.id, facing: 1 });
  assert.deepEqual(fall.action, { op: "manage", id: hero.id, override: true, exhaust: true });
  assert.deepEqual(jump.action, { op: "emotion", id: watch.id, icon: "!" });

  game.scenes[0].ground[0] = 123;
  game.designs[0].sprite = "";
  events.definitions[0].title = "改名";
  events.globalValues.count = 99;
  const second = compileSetup(setup, bindings, blankGame(host.policy), host, 0);
  assert.notEqual(second.game.tokens[0].id, watch.id);
  assert.equal(second.events.globalValues.count, 3);
  assert.deepEqual({ previous, setup, host }, snapshot);
});

test("only a recruiting host can bind each slot once to a distinct participant card", () => {
  const setup = fixture();
  const game = blankGame(host.policy);
  for (const context of [{ host: false }, { active: true }, { ended: true }])
    assert.throws(() => compileSetup(setup, bindings, game, { ...host, ...context }, 0));
  for (const invalid of [
    [bindings[0]],
    [...bindings, { slotId: "unknown", cardId: "other" }],
    [bindings[0], { slotId: "unknown", cardId: "other" }],
    [bindings[0], { slotId: "ally", cardId: "other" }],
    ...["card-b", "missing", "npc", "stale"].map((cardId) => [
      bindings[0],
      { slotId: "hero", cardId },
    ]),
  ])
    assert.throws(() => compileSetup(setup, invalid, game, host, 0));
  assert.doesNotThrow(() =>
    compileSetup(setup, [bindings[1], { slotId: "ally", cardId: "other" }], game, host, 0),
  );
  assert.deepEqual(game, blankGame(host.policy));
});

test("setup request is exclusive and rejects runtime fields and private nested actions", () => {
  const common = { bindings, version: 3, revision: 2 };
  const setup = fixture();
  assert.ok(tacticalSetupRequest.safeParse({ ...common, setup }).success);
  assert.ok(tacticalSetupRequest.safeParse({ ...common, resourceId: "地图-1" }).success);
  for (const route of [
    {},
    { resourceId: " " },
    { setup, resourceId: "map" },
    { setup, table: "other" },
  ])
    assert.equal(tacticalSetupRequest.safeParse({ ...common, ...route }).success, false);
  for (const action of [
    { op: "manage", id: "hero", controller: null },
    { op: "manage", id: "hero", controller: "player-a" },
    { op: "cell", scene: "hall", x: 1, y: 2, kind: "private" },
    { op: "cell", scene: "hall", x: 1, y: 2, kind: "hide", user: "player-a" },
    { op: "emotion", id: "hero", icon: "!", owner: "player-a" },
    { op: "round" },
  ]) {
    const data = fixture();
    Object.assign(fallback(data)[0], { action });
    assert.equal(tacticalSetup.safeParse(data).success, false);
  }
  fallback(setup)[0] = { id: "module", kind: "action", action: "foo", payload: {} };
  assert.equal(tacticalSetup.safeParse(setup).success, false);
  for (const field of [
    { id: undefined },
    { owner: "foo" },
    { manual: true },
    { sheet: {} },
    { sprite: "https://example.org/actor.png" },
    { sprite: "data:image/png;base64,AAAA" },
    { sprite: "pack1:unknown:xxx" },
  ]) {
    const data = fixture();
    Object.assign(data.scenes[0].pawns![0], field);
    assert.equal(tacticalSetup.safeParse(data).success, false);
  }
  for (const sprite of ["", "elf.png", "skeleton.png", "mini1:actor"]) {
    const data = fixture();
    data.scenes[0].pawns![0].sprite = sprite;
    assert.ok(tacticalSetup.safeParse(data).success);
  }
});

const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

test("portable drafts require readable layers while ordinary publish keeps its rule errors", () => {
  const invalid: ((scene: TacticalSetup["scenes"][number]) => void)[] = [
    (s) => s.objects.pop(),
    (s) => (s.underlay = []),
    (s) => (s.blocked[0] = 2),
    (s) => (s.opaque = []),
    (s) => (s.opaque = s.blocked.map(() => 2)),
    (s) => (s.secrets = [16]),
    (s) => (s.pictures = { 1: "data:image/png;base64,AAAA" }),
    (s) => (s.pictures = { 1: png.replace("AAAAEAAAAB", "AAAAgAAAAB") }),
  ];
  for (const mutate of invalid) {
    const data = fixture();
    mutate(data.scenes[0]);
    assert.equal(tacticalSetup.safeParse(data).success, false);
    const game = blankGame(host.policy);
    game.settings.enabled = true;
    assert.throws(() => apply(game, { op: "publish", scenes: data.scenes }, host), {
      status: 409,
      code: "TACTICAL_RULE",
    });
  }
  const data = fixture();
  data.scenes[0].pictures = { 1: png };
  data.scenes[0].secrets = [15];
  data.slots[0].scene = "unfinished";
  assert.ok(tacticalSetup.safeParse(data).success);
  assert.throws(() => validateSetup(data, host.policy), /场景不存在/);
  data.scenes[0].pawns![0].name = " ";
  assert.equal(tacticalSetup.safeParse(data).success, false);
});

test("only release and install require all tile references, scoped to the target scene", () => {
  const setup = fixture();
  const [hall, cell] = setup.scenes;
  hall.pictures = { 4097: png, 80000001: png };
  const prop = { op: "cell", scene: "cell", x: 0, y: 0, kind: "prop" } as const;
  const invalid: ((s: TacticalSetup) => void)[] = [
    (s) => (s.scenes[1].ground[0] = 4097),
    (s) => (s.scenes[1].objects[0] = oriented(4097, 2)),
    (s) => (s.scenes[1].rugs[0] = 100_000_000),
    (s) => (s.scenes[1].props[0] = 99_999_999),
    (s) => (s.scenes[1].underlay = cell.ground.map(() => 80_000_001)),
    (s) =>
      (fallback(s)[0] = {
        id: "table",
        kind: "tactical_action",
        action: { ...prop, tile: oriented(4097, 3) },
      }),
  ];
  const game = blankGame(host.policy);
  for (const mutate of invalid) {
    const draft = structuredClone(setup);
    mutate(draft);
    assert.ok(tacticalSetup.safeParse(draft).success);
    assert.throws(() => validateSetup(draft, host.policy), /图块|底图/);
    assert.throws(() => compileSetup(draft, bindings, game, host, 0), /图块|底图/);
    assert.deepEqual(game, blankGame(host.policy));
  }
  hall.ground[0] = oriented(4097, 7);
  hall.underlay = hall.ground.map(() => 80_000_001);
  fallback(setup)[0] = {
    id: "table",
    kind: "tactical_action",
    action: { ...prop, scene: "hall", tile: 4097 },
  };
  assert.doesNotThrow(() => validateSetup(setup, host.policy));
});

test("portable tile bounds match every bundled web tileset, including rotated tiles", () => {
  assert.deepEqual(bundledTileCounts, webTileCounts);
  const setup = fixture();
  for (const [slot, count] of bundledTileCounts) {
    const last = slot * sheetStride + count;
    setup.scenes[0].props[0] = oriented(last, 7);
    assert.doesNotThrow(() => validateSetup(setup, host.policy));
    setup.scenes[0].props[0] = last + 1;
    assert.throws(() => validateSetup(setup, host.policy), /图块/);
  }
});

test("grouped scene entry maps only distinct player slots and leaves the template unchanged", () => {
  const setup = fixture();
  const enter = { id: "entry", type: "enter_scene", scene: "cell" } as const;
  const triggers = setup.events[0].triggers;
  const game = blankGame(host.policy);
  for (const ids of [[], ["ally", "ally"], ["hero", "watch"], ["card-a"], ["missing"]]) {
    triggers[0] = { ...enter, ids };
    assert.throws(() => validateSetup(setup, host.policy));
    assert.throws(() => compileSetup(setup, bindings, game, host, 0));
  }
  for (const trigger of [enter, { ...enter, ids: ["hero", "ally"] }]) {
    triggers[0] = trigger;
    const snapshot = structuredClone(setup);
    validateSetup(setup, host.policy);
    const { events } = compileSetup(setup, bindings, game, host, 0);
    assert.deepEqual(
      events.definitions[0].triggers[0],
      "ids" in trigger ? { ...enter, ids: ["card-a", "card-b"] } : enter,
    );
    assert.deepEqual(setup, snapshot);
  }
});

test("preflight checks even inactive branches and installation never accepts ambient IDs", () => {
  assert.throws(() => validateSetup(fixture(), {}), /耗尽/);
  const free = blankGame(host.policy);
  free.settings.turn = "free";
  assert.throws(() => compileSetup(fixture(), bindings, free, host, 0), /自由行动/);
  const badSteps: TacticalEventStep[] = [
    { id: "x", kind: "tactical_action", action: { op: "portal", id: "card-a" } },
    { id: "x", kind: "tactical_action", action: { ...transfer, ids: ["slot:0"] } },
    {
      id: "x",
      kind: "tactical_action",
      action: { op: "move", id: "watch", scene: "hall", x: 4, y: 0 },
    },
    {
      id: "x",
      kind: "tactical_action",
      action: { op: "cell", kind: "wall", scene: "cell", x: 2, y: 4 },
    },
    { id: "x", kind: "variable", variable: "missing", operation: { type: "toggle" } },
  ];
  for (const bad of badSteps) {
    const setup = fixture();
    fallback(setup)[0] = bad;
    const snapshot = structuredClone(setup);
    const game = blankGame(host.policy);
    assert.throws(() => validateSetup(setup, host.policy));
    assert.throws(() => compileSetup(setup, bindings, game, host, 0));
    assert.deepEqual(setup, snapshot);
    assert.deepEqual(game, blankGame(host.policy));
  }
});

test("scene, token, group and coordinate checks run before release", () => {
  const invalid: ((data: TacticalSetup) => void)[] = [
    (s) => (s.scenes[1].id = "hall"),
    (s) => (s.scenes[1].pawns![0].id = "watch"),
    (s) => (s.slots[1].id = "watch"),
    (s) => (s.slots[1].id = "hero"),
    (s) => (s.slots[1].x = 0),
    (s) => (s.slots[1].x = 4),
    (s) => (s.slots[1].scene = "elsewhere"),
    (s) => (s.scenes[0].pawns![0].x = 4),
    (s) =>
      (s.scenes[0].portals = [
        { x: 3, y: 3, kind: "gate", name: "门", target: "cell", to: { x: -1, y: 0 } },
      ]),
    (s) => (s.events[0].audience = { kind: "scene", scene: "elsewhere" }),
    (s) => (s.scenes[1].spawns![1].x = 0),
    (s) => (s.scenes[1].blocked[8] = 1),
    (s) => (s.scenes[1].spawns = []),
    (s) => (s.events[0].audience = { kind: "witnesses", scene: "hall", x: 3.5, y: 1 }),
    (s) =>
      s.events[0].triggers.push({
        id: "zone",
        type: "enter_zone",
        scene: "hall",
        x: 1,
        y: 4,
        radius: 1,
      }),
  ];
  for (const mutate of invalid) {
    const setup = fixture();
    mutate(setup);
    assert.throws(() => validateSetup(setup, host.policy));
  }
  assert.throws(() => validateSetup(fixture({ ...transfer, ids: ["hero", "hero"] }), host.policy));
  const dynamic = fixture();
  dynamic.scenes[1].spawns!.pop();
  dynamic.events[0].steps.unshift({
    id: "create",
    kind: "tactical_action",
    action: { op: "cell", kind: "spawn", scene: "cell", x: 1, y: 2, group: "door" },
  });
  assert.doesNotThrow(() => validateSetup(dynamic, host.policy));
});

test("release and install enforce BSON budget including initialized variable values", () => {
  const setup = fixture();
  setup.variables = Array.from({ length: 66 }, (_, i) => ({
    id: `line-${i}`,
    name: "文本",
    scope: "global",
    type: "string",
    initialValue: "甲".repeat(4_000),
  }));
  assert.ok(Buffer.byteLength(JSON.stringify(setup)) < 1024 * 1024);
  const game = blankGame(host.policy);
  const full = { status: 413, code: "TACTICAL_FULL" };
  assert.throws(() => validateSetup(setup, host.policy), full);
  assert.throws(() => compileSetup(setup, bindings, game, host, 0), full);
  assert.deepEqual(game, blankGame(host.policy));
  setup.variables.length = 63;
  assert.doesNotThrow(() => validateSetup(setup, host.policy));
});
