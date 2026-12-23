import test from "node:test";
import assert from "node:assert/strict";
import { apply } from "../src/platform/tactical-actions.js";
import {
  completePendingAction,
  controlEvent,
  emptyTacticalEvents,
  hasPendingExhaust,
  hasPendingToken,
  isMovementLocked,
  makeTacticalEventDefinitions,
  nextPendingAction,
  nextWaitDelayMs,
  normalizeStoredTacticalEvents,
  projectDefinition,
  projectTacticalEvents,
  resetTacticalVariableValues,
  settleAutomaticTriggers,
  settleManualTrigger,
  settleNextLocalEventStep,
  tacticalEventDefinitions,
  validateTacticalEventConfiguration,
  type StoredTacticalEvents,
  type TacticalEventAudience,
} from "../src/platform/tactical-events.js";
import {
  actions,
  blankGame,
  type Action,
  type Context,
  type Game,
  type Token,
} from "../src/platform/tactical-model.js";

const gm: Context = {
  user: "gm",
  host: true,
  active: true,
  players: ["alice", "bob", "carol", "dave"],
  cards: [],
  policy: {},
};
const player = (user: string) => ({ ...gm, user, host: false });
const audience: TacticalEventAudience = { kind: "witnesses", scene: "cell", x: 2, y: 2 };
const intro = { id: "intro", kind: "presentation", text: "Private introduction" };
const outro = { id: "outro", kind: "presentation", text: "Private ending" };

function board(): Game {
  const game = blankGame({});
  game.settings.enabled = true;
  game.scenes = ["hall", "cell"].map((id) => ({
    id,
    name: id,
    width: 6,
    height: 6,
    ground: Array(36).fill(0),
    rugs: Array(36).fill(0),
    objects: Array(36).fill(0),
    props: Array(36).fill(0),
    blocked: Array(36).fill(0),
    spawns: [1, 3].map((x) => ({ x, y: 2, group: "party" })),
  }));
  game.tokens = ["alice", "bob", "carol"].map((id, i): Token => ({
    id,
    name: id,
    controller: id,
    scene: i === 0 ? "cell" : "hall",
    x: i + 1,
    y: 2,
    faction: "party",
    hidden: i === 2,
    locked: false,
    portrait: 0,
    facing: 0,
    remaining: 4,
  }));
  return game;
}

function configured(
  steps: unknown[],
  target = audience,
  trigger: unknown = { id: "go", type: "manual" },
) {
  return {
    ...emptyTacticalEvents(),
    definitions: tacticalEventDefinitions.parse([
      { id: "arrival", title: "Private scene", audience: target, triggers: [trigger], steps },
    ]),
  };
}

function start(game: Game, steps: unknown[], target: TacticalEventAudience = audience) {
  return settleManualTrigger(configured(steps, target), "arrival", "go", gm, game).state;
}

function visible(state: StoredTacticalEvents, game: Game, user = "alice") {
  return projectTacticalEvents(state, player(user), game).runs;
}

for (const fog of [false, true]) {
  test(`off-site, undeployed and hidden party members cannot witness dialogue (fog: ${fog})`, () => {
    const game = board();
    game.settings.fog = fog;
    game.tokens[2].scene = "cell";
    const state = start(game, [intro]);
    assert.deepEqual(state.runs[0].visibleTo, ["alice"]);
    assert.match(JSON.stringify(visible(state, game)), /Private introduction/);
    for (const user of ["bob", "carol", "dave"]) assert.deepEqual(visible(state, game, user), []);
  });
}

test("scene and faction recipients must still be present, visible and seated on every read", () => {
  const game = board();
  const scene = start(game, [intro], { kind: "scene", scene: "cell" });
  const faction = start(game, [intro], { kind: "faction", scene: "cell", faction: "party" });
  for (const state of [scene, faction]) {
    assert.deepEqual(state.runs[0].visibleTo, ["alice"]);
    assert.deepEqual(projectTacticalEvents(state, player("alice")).runs, []);
    assert.deepEqual(
      projectTacticalEvents(state, { ...player("alice"), players: [] }, game).runs,
      [],
    );
  }
  game.tokens[1].scene = "cell";
  game.tokens[0].faction = "other";
  assert.equal(visible(scene, game).length, 1);
  assert.deepEqual(visible(faction, game), []);
  assert.deepEqual(visible(scene, game, "bob"), []);
  assert.deepEqual(visible(faction, game, "bob"), []);
  game.tokens[0].hidden = true;
  assert.deepEqual(visible(scene, game), []);
});

test("witnesses need sight at trigger time even when the map has no fog", () => {
  const game = board();
  game.settings.fog = false;
  game.settings.vision = 0;
  const state = start(game, [intro]);
  assert.deepEqual(state.runs[0].visibleTo, []);
  game.settings.vision = 6;
  assert.deepEqual(visible(state, game), []);
});

const arrival = { id: "arrive", type: "enter_scene", scene: "cell", ids: ["alice", "bob"] };

test("enter_scene accepts only a bounded list of distinct existing pawns and preserves it for hosts", () => {
  const game = board();
  const { definitions } = configured([intro], audience, arrival);
  validateTacticalEventConfiguration(definitions, [], game);
  assert.deepEqual(projectDefinition(definitions[0]).triggers, [arrival]);
  for (const ids of [[], ["alice", "alice"], Array.from({ length: 129 }, (_, i) => `t${i}`)])
    assert.throws(() => configured([intro], audience, { ...arrival, ids }));
  game.tokens.splice(1, 1);
  assert.throws(() => validateTacticalEventConfiguration(definitions, [], game), /triggers.*bob/);
});

test("a third party or a partial arrival cannot consume a named party's one-shot entry", () => {
  const initial = configured([intro], audience, arrival);
  const hall = board();
  hall.tokens[0].scene = "hall";
  hall.tokens[2].hidden = false;
  function arrive(before: Game, id: string, x: number, context = gm) {
    const game = structuredClone(before);
    const action: Action = { op: "deploy", id, scene: "cell", x, y: 2 };
    apply(game, action, context);
    return { game, ...settleAutomaticTriggers(initial, before, game, action, context) };
  }
  assert.deepEqual(arrive(hall, "carol", 2).state, initial);
  const first = arrive(hall, "alice", 1);
  assert.deepEqual(first.state, initial);
  const hidden = structuredClone(first.game);
  hidden.tokens[0].hidden = true;
  assert.deepEqual(arrive(hidden, "bob", 3).state, initial);
  const absent = { ...gm, players: ["bob", "carol"] };
  assert.deepEqual(arrive(first.game, "bob", 3, absent).state, initial);
  const last = arrive(first.game, "bob", 3);
  assert.deepEqual(last.state.runs[0].visibleTo, ["alice", "bob"]);
  assert.deepEqual(arrive(last.game, "carol", 2).state, initial);
});

test("one transfer authorizes both arrivals after landing; downed witnesses stay, latecomers do not", () => {
  const before = board();
  before.settings.fog = true;
  before.tokens[0].scene = "hall";
  const action: Action = { op: "transfer", scene: "cell", group: "party", ids: ["alice", "bob"] };
  const game = structuredClone(before);
  apply(game, action, gm);
  const state = settleAutomaticTriggers(
    configured([intro], audience, arrival),
    before,
    game,
    action,
    gm,
  ).state;
  assert.equal(state.runs.length, 1);
  assert.deepEqual(state.runs[0].visibleTo, ["alice", "bob"]);
  game.tokens.forEach((t) => (t.override = true));
  assert.equal(visible(state, game).length, 1);
  game.tokens[2].hidden = false;
  game.tokens[2].scene = "cell";
  assert.deepEqual(visible(state, game, "carol"), []);
  game.tokens[0].scene = "hall";
  assert.deepEqual(visible(state, game), []);
});

test("skip and reconnect never return skipped or already performed private lines", () => {
  const game = board();
  const state = start(game, [intro, outro]);
  const next = controlEvent(state, "arrival", "advance");
  const current = JSON.stringify(visible(next, game));
  assert.match(current, /Private ending/);
  assert.doesNotMatch(current, /Private introduction/);
  const skipped = controlEvent(next, "arrival", "skip");
  assert.doesNotMatch(
    JSON.stringify(visible(skipped, game)),
    /Private introduction|Private ending/,
  );
});

test("a pending walk delays dialogue on reconnect and cannot re-run the committed action", () => {
  const game = board();
  const state = start(game, [
    {
      id: "walk",
      kind: "tactical_action",
      action: { op: "move", id: "alice", scene: "cell", x: 2, y: 2 },
    },
    intro,
  ]);
  const until = "2099-01-01T00:00:01.000Z";
  const walked = completePendingAction(state, "arrival", "walk", until)!;
  assert.equal(nextPendingAction(walked, "table"), undefined);
  assert.equal(completePendingAction(walked, "arrival", "walk"), null);
  assert.doesNotMatch(JSON.stringify(visible(walked, game)), /Private introduction/);
  assert.throws(() => controlEvent(walked, "arrival", "advance"));
  const ready = settleNextLocalEventStep(walked, game, gm, until)!;
  assert.match(JSON.stringify(visible(ready, game)), /Private introduction/);
});

test("a wait after a committed walk adds to the animation deadline exactly once", () => {
  const game = board();
  const state = start(game, [
    {
      id: "walk",
      kind: "tactical_action",
      action: { op: "move", id: "alice", scene: "cell", x: 2, y: 2 },
    },
    { id: "hold", kind: "wait", durationMs: 800 },
    intro,
  ]);
  const moved = completePendingAction(state, "arrival", "walk", new Date(600).toISOString())!;
  const reloaded = normalizeStoredTacticalEvents(moved);
  assert.equal(nextWaitDelayMs(reloaded, 600), 800);
  assert.equal(settleNextLocalEventStep(reloaded, game, gm, new Date(1399).toISOString()), null);
  const ready = settleNextLocalEventStep(reloaded, game, gm, new Date(1400).toISOString())!;
  assert.match(JSON.stringify(visible(ready, game)), /Private introduction/);
});

test("recovery advances a stale cursor without dispatching a previously committed action", () => {
  const game = board();
  const state = start(game, [{ id: "hook", kind: "action", action: "once" }, intro]);
  const saved = completePendingAction(state, "arrival", "hook")!;
  saved.runs[0].cursor = 0;
  const reloaded = normalizeStoredTacticalEvents(saved);
  assert.equal(nextPendingAction(reloaded, "table"), undefined);
  assert.equal(completePendingAction(reloaded, "arrival", "hook"), null);
  const ready = settleNextLocalEventStep(reloaded, game, gm)!;
  assert.match(JSON.stringify(visible(ready, game)), /Private introduction/);
  assert.ok(ready.revision > saved.revision);
});

test("pause persists the remaining time, and a paused presentation cannot advance", () => {
  const game = board();
  const state = start(game, [{ id: "hold", kind: "wait", durationMs: 800 }, intro]);
  const armed = settleNextLocalEventStep(state, game, gm, new Date(0).toISOString())!;
  const paused = controlEvent(armed, "arrival", "pause", 300);
  assert.equal(nextWaitDelayMs(paused), undefined);
  assert.equal(settleNextLocalEventStep(paused, game, gm, new Date(1000).toISOString()), null);
  assert.doesNotMatch(JSON.stringify(projectTacticalEvents(paused, gm)), /pausedWaitMs/);
  const resumed = controlEvent(normalizeStoredTacticalEvents(paused), "arrival", "resume", 2000);
  assert.equal(nextWaitDelayMs(resumed, 2000), 500);
  const ready = settleNextLocalEventStep(resumed, game, gm, new Date(2500).toISOString())!;
  const frozen = controlEvent(ready, "arrival", "pause");
  assert.match(JSON.stringify(visible(frozen, game)), /Private introduction/);
  assert.throws(() => controlEvent(frozen, "arrival", "advance"));
});

function branch(steps: unknown[], condition: unknown = { op: "players_in_scene", scene: "cell" }) {
  return { id: "decision", kind: "condition", branches: [{ id: "present", condition, steps }] };
}
const spend = {
  id: "spend",
  kind: "tactical_action",
  action: { op: "manage", id: "alice", exhaust: true },
};

test("skip across a branch hides dialogue immediately but commits authorized exhaustion exactly once", () => {
  const game = board();
  const pending = configured([branch([intro, spend, outro])]);
  assert.ok(hasPendingExhaust(pending));
  assert.throws(() => validateTacticalEventConfiguration(pending.definitions, [], game));
  const policy = { exhaust: true };
  game.settings.turn = "free";
  assert.throws(() => validateTacticalEventConfiguration(pending.definitions, [], game, policy));
  game.settings.turn = "shared";
  validateTacticalEventConfiguration(pending.definitions, [], game, policy);
  let state = settleManualTrigger(pending, "arrival", "go", gm, game).state;
  state = controlEvent(state, "arrival", "skip");
  state = settleNextLocalEventStep(state, game, gm)!;
  assert.doesNotMatch(JSON.stringify(visible(state, game)), /Private introduction|Private ending/);
  state = settleNextLocalEventStep(state, game, gm)!;
  assert.ok(hasPendingExhaust(state));
  const action = nextPendingAction(state, "table")!;
  assert.deepEqual(action.step, spend);
  assert.equal(action.step.kind, "tactical_action");
  apply(game, action.step.action, { ...gm, policy });
  state = completePendingAction(state, "arrival", "spend")!;
  assert.equal(game.tokens[0].remaining, 0);
  assert.equal(state.runs[0].status, "completed");
  assert.equal(hasPendingExhaust(state), false);
  assert.equal(nextPendingAction(normalizeStoredTacticalEvents(state), "table"), undefined);
  assert.equal(settleManualTrigger(state, "arrival", "go", gm, game).changed, false);
});

test("only unresolved budget actions prevent switching to free turns", () => {
  const game = board();
  const untaken = start(game, [
    branch([spend], { op: "compare", variable: "round", comparator: "gt", value: 0 }),
    intro,
  ]);
  assert.ok(hasPendingExhaust(untaken));
  assert.equal(hasPendingExhaust(settleNextLocalEventStep(untaken, game, gm)!), false);
  const acting = start(game, [spend, intro]);
  assert.ok(hasPendingExhaust(controlEvent(acting, "arrival", "pause")));
  assert.equal(hasPendingExhaust(completePendingAction(acting, "arrival", "spend")!), false);
});

test("only reachable entry or action references protect a pawn from removal", () => {
  const game = board();
  const waiting = configured([intro], audience, arrival);
  assert.equal(hasPendingToken(undefined, "bob"), false);
  assert.ok(hasPendingToken(waiting, "bob"));
  assert.equal(hasPendingToken(waiting, "carol"), false);
  const after = structuredClone(game);
  const action: Action = { op: "deploy", id: "bob", scene: "cell", x: 3, y: 2 };
  apply(after, action, gm);
  const fired = settleAutomaticTriggers(waiting, game, after, action, gm).state;
  assert.equal(hasPendingToken(fired, "bob"), false);

  const transfer = {
    id: "bring",
    kind: "tactical_action",
    action: { op: "transfer", ids: ["carol", "bob"], group: "party", scene: "cell" },
  };
  const state = start(game, [
    { ...branch([transfer]), else: { id: "fallback", steps: [spend] } },
    intro,
  ]);
  assert.ok(hasPendingToken(state, "alice"));
  const chosen = settleNextLocalEventStep(state, game, gm)!;
  assert.equal(hasPendingToken(chosen, "alice"), false);
  assert.ok(hasPendingToken(controlEvent(chosen, "arrival", "pause"), "bob"));
  assert.equal(hasPendingToken(completePendingAction(chosen, "arrival", "bring")!, "bob"), false);
});

test("overflow pauses just the failing run on a live table, but still throws in preview", () => {
  const game = board();
  const state = configured([
    { id: "increment", kind: "variable", variable: "count", operation: { type: "add", amount: 1 } },
  ]);
  state.definitions[0].lockMovement = true;
  const [another] = configured([branch([intro])]).definitions;
  state.definitions.push({ ...another, id: "other" });
  resetTacticalVariableValues(
    state,
    [
      {
        id: "count",
        name: "Count",
        type: "int",
        scope: "global",
        initialValue: Number.MAX_SAFE_INTEGER,
      },
    ],
    game,
  );
  validateTacticalEventConfiguration(state.definitions, state.variableDefinitions, game);
  const first = settleManualTrigger(state, "arrival", "go", gm, game).state;
  const both = settleManualTrigger(first, "other", "go", gm, game).state;
  assert.ok(isMovementLocked(both));
  assert.throws(() => settleNextLocalEventStep(both, game, gm), { code: "TACTICAL_EVENT_VALUE" });
  const failures: string[] = [];
  const paused = settleNextLocalEventStep(both, game, gm, undefined, (error, run) => {
    failures.push(`${run.eventId}:${error.code}`);
  })!;
  assert.deepEqual(failures, ["arrival:TACTICAL_EVENT_VALUE"]);
  assert.deepEqual(paused, controlEvent(both, "arrival", "pause"));
  assert.equal(paused.globalValues.count, Number.MAX_SAFE_INTEGER);
  assert.equal(isMovementLocked(paused), false);
  const progressed = settleNextLocalEventStep(paused, game, gm)!;
  assert.match(JSON.stringify(visible(progressed, game)), /Private introduction/);
});

test("portable schemas reject nested module actions and deep imports before recursive parsing", () => {
  const portable = makeTacticalEventDefinitions(actions, false);
  const [event] = configured([
    branch([{ id: "opaque", kind: "action", action: "hook" }]),
  ]).definitions;
  assert.equal(portable.safeParse([event]).success, false);
  let expression: unknown = { op: "players_in_scene", scene: "cell" };
  let step: unknown = intro;
  for (let i = 0; i < 5000; i++) {
    expression = { op: "not", condition: expression };
    step = branch([step]);
  }
  for (const schema of [portable, tacticalEventDefinitions]) {
    assert.equal(schema.safeParse([{ ...event, steps: [branch([], expression)] }]).success, false);
    assert.equal(schema.safeParse([{ ...event, steps: [step] }]).success, false);
  }
});

test("nested host projection does not copy internal operation or tactical action fields", () => {
  const [event] = configured([
    branch([
      spend,
      { id: "flag", kind: "variable", variable: "seen", operation: { type: "toggle" } },
    ]),
  ]).definitions;
  const decision = event.steps[0];
  assert.equal(decision.kind, "condition");
  const [action, variable] = decision.branches[0].steps;
  assert.equal(action.kind, "tactical_action");
  assert.equal(variable.kind, "variable");
  Object.assign(action.action, { internal: "server-only" });
  Object.assign(variable.operation, { internal: "server-only" });
  const json = JSON.stringify(projectDefinition(event));
  assert.match(json, /"exhaust":true/);
  assert.doesNotMatch(json, /server-only/);
});
