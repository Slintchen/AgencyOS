import test from "node:test";
import assert from "node:assert/strict";
import {
  completePendingAction,
  controlEvent,
  emptyTacticalEvents,
  nextPendingAction,
  projectTacticalEvents,
  projectTacticalVariables,
  resetTacticalVariableValues,
  settleAutomaticTriggers,
  settleNextLocalEventStep,
  settleManualTrigger,
  tacticalEventDefinitions,
  tacticalVariableDefinitions,
  validateTacticalEventConfiguration,
  type StoredTacticalEvents,
} from "../src/platform/tactical-events.js";
import { blankGame, type Context, type Token } from "../src/platform/tactical-model.js";

const context: Context = {
  user: "host",
  host: true,
  active: true,
  players: ["alice", "bob"],
  cards: [],
  policy: {},
};

function eventState(definitions: unknown[]): StoredTacticalEvents {
  return {
    ...emptyTacticalEvents(),
    definitions: tacticalEventDefinitions.parse(definitions),
  };
}

function token(scene: string, x: number, y: number): Token {
  return {
    id: "pawn-a",
    scene,
    x,
    y,
    name: "Pawn",
    faction: "party",
    hidden: false,
    locked: false,
    portrait: 0,
    facing: 0,
    remaining: 0,
  };
}

test("round, teleport, and zone entry triggers are persisted once", () => {
  const definition = (id: string, condition: unknown) => ({
    id,
    title: id,
    audience: { kind: "table" },
    triggers: [condition],
    steps: [{ id: "text", kind: "presentation", text: id }],
  });
  const base = blankGame({});
  base.scenes = [
    {
      id: "hall",
      name: "Hall",
      width: 10,
      height: 10,
      ground: Array(100).fill(0),
      rugs: Array(100).fill(0),
      objects: Array(100).fill(0),
      props: Array(100).fill(0),
      blocked: Array(100).fill(0),
    },
  ];
  base.tokens = [token("hall", 1, 1)];

  const beforeRound = structuredClone(base);
  beforeRound.round = 19;
  const afterRound = structuredClone(beforeRound);
  afterRound.round = 20;
  const roundState = eventState([
    definition("round-event", { id: "round-20", type: "round", round: 20 }),
  ]);
  const roundResult = settleAutomaticTriggers(
    roundState,
    beforeRound,
    afterRound,
    { op: "round" },
    context,
    "t1",
  );
  assert.deepEqual(
    roundResult.state.runs.map((run) => run.eventId),
    ["round-event"],
  );
  assert.equal(
    settleAutomaticTriggers(
      roundResult.state,
      beforeRound,
      afterRound,
      { op: "round" },
      context,
      "t2",
    ).changed,
    false,
  );

  const teleported = structuredClone(base);
  teleported.tokens[0] = token("loft", 2, 2);
  const teleportState = eventState([
    definition("teleport-event", { id: "portal", type: "teleport" }),
  ]);
  const teleportResult = settleAutomaticTriggers(
    teleportState,
    base,
    teleported,
    { op: "portal", id: "pawn-a" },
    context,
    "t3",
  );
  assert.deepEqual(
    teleportResult.state.runs.map((run) => run.eventId),
    ["teleport-event"],
  );

  const moved = structuredClone(base);
  moved.tokens[0] = token("hall", 5, 5);
  const zoneState = eventState([
    definition("zone-event", {
      id: "doorway",
      type: "enter_zone",
      scene: "hall",
      x: 5,
      y: 5,
      radius: 1,
    }),
  ]);
  const zoneResult = settleAutomaticTriggers(
    zoneState,
    base,
    moved,
    { op: "move", id: "pawn-a", scene: "hall", x: 5, y: 5 },
    context,
    "t4",
  );
  assert.deepEqual(
    zoneResult.state.runs.map((run) => run.eventId),
    ["zone-event"],
  );
});

test("the first branch trigger wins and the round fallback cannot overwrite it", () => {
  const state = eventState([
    {
      id: "witness",
      title: "Witnessed",
      branchGroup: "rescue",
      audience: { kind: "table" },
      triggers: [{ id: "arrival", type: "enter_zone", scene: "hall", x: 3, y: 3, radius: 1 }],
      steps: [],
    },
    {
      id: "aftermath",
      title: "Aftermath",
      branchGroup: "rescue",
      audience: { kind: "table" },
      triggers: [{ id: "round-20", type: "round", round: 20 }],
      steps: [],
    },
  ]);
  const before = blankGame({});
  before.tokens = [token("hall", 1, 1)];
  const arrived = structuredClone(before);
  arrived.tokens[0] = token("hall", 3, 3);
  const witnessed = settleAutomaticTriggers(
    state,
    before,
    arrived,
    { op: "move", id: "pawn-a", scene: "hall", x: 3, y: 3 },
    context,
    "t5",
  );
  const beforeFallback = structuredClone(arrived);
  beforeFallback.round = 19;
  const afterFallback = structuredClone(beforeFallback);
  afterFallback.round = 20;
  const settled = settleAutomaticTriggers(
    witnessed.state,
    beforeFallback,
    afterFallback,
    { op: "round" },
    context,
    "t6",
  );
  assert.equal(settled.state.branches['["rescue"]'], "witness");
  assert.deepEqual(
    settled.state.runs.map((run) => run.eventId),
    ["witness"],
  );
  const fallback = settleAutomaticTriggers(
    eventState([
      {
        id: "witness",
        title: "Witnessed",
        branchGroup: "rescue",
        audience: { kind: "table" },
        triggers: [{ id: "arrival", type: "enter_zone", scene: "hall", x: 3, y: 3, radius: 1 }],
        steps: [],
      },
      {
        id: "aftermath",
        title: "Aftermath",
        branchGroup: "rescue",
        audience: { kind: "table" },
        triggers: [{ id: "round-20", type: "round", round: 20 }],
        steps: [],
      },
    ]),
    beforeFallback,
    afterFallback,
    { op: "round" },
    context,
    "t7",
  );
  assert.equal(fallback.state.branches['["rescue"]'], "aftermath");
  assert.deepEqual(
    fallback.state.runs.map((run) => run.eventId),
    ["aftermath"],
  );
});

test("manual trigger, skip, pause, and resume keep action steps durable", () => {
  const state = eventState([
    {
      id: "arrival",
      title: "Arrival",
      audience: { kind: "table" },
      triggers: [{ id: "manual", type: "manual" }],
      steps: [
        { id: "intro", kind: "presentation", text: "The door opens." },
        { id: "mark-state", kind: "action", action: "set-condition", payload: { value: "awake" } },
        { id: "outro", kind: "presentation", text: "The room goes quiet." },
      ],
    },
  ]);
  const manual = settleManualTrigger(state, "arrival", "manual", context, blankGame({}), "t7");
  assert.equal(manual.changed, true);
  const paused = controlEvent(manual.state, "arrival", "pause");
  assert.equal(paused.runs[0].status, "paused");
  const resumed = controlEvent(paused, "arrival", "resume");
  const skipped = controlEvent(resumed, "arrival", "skip");
  assert.equal(skipped.runs[0].stepStatus['["intro"]'], "skipped");
  const pending = nextPendingAction(skipped, "table-a");
  assert.equal(pending?.step.id, "mark-state");
  assert.equal(pending?.idempotencyKey, '["table-a","arrival","mark-state"]');
  const complete = completePendingAction(skipped, "arrival", "mark-state");
  assert.equal(complete?.runs[0].status, "completed");
  assert.equal(complete?.runs[0].stepStatus['["outro"]'], "skipped");
  assert.equal(completePendingAction(complete!, "arrival", "mark-state"), null);
});

test("player event views omit untriggered definitions, host notes, and action payloads", () => {
  const state = eventState([
    {
      id: "secret",
      title: "Unseen secret",
      secretNotes: "keeper-only note",
      audience: { kind: "host" },
      triggers: [{ id: "manual", type: "manual" }],
      steps: [{ id: "change", kind: "action", action: "set-secret", payload: { token: "hidden" } }],
    },
    {
      id: "public",
      title: "Open event",
      audience: { kind: "table" },
      triggers: [{ id: "manual", type: "manual" }],
      steps: [{ id: "text", kind: "presentation", text: "A lantern lights." }],
    },
  ]);
  const triggered = settleManualTrigger(
    state,
    "public",
    "manual",
    context,
    blankGame({}),
    "t8",
  ).state;
  const player = projectTacticalEvents(triggered, { ...context, user: "alice", host: false });
  const encoded = JSON.stringify(player);
  assert(encoded.includes("Open event"));
  assert(!encoded.includes("Unseen secret"));
  assert(!encoded.includes("keeper-only note"));
  assert(!encoded.includes("hidden"));
  assert.equal(
    projectTacticalEvents(triggered, { ...context, user: "bob", host: false }).runs.length,
    1,
  );
});

test("event state is independent for separate table instances", () => {
  const firstTable = eventState([
    {
      id: "door",
      title: "Door",
      audience: { kind: "table" },
      triggers: [{ id: "manual", type: "manual" }],
      steps: [],
    },
  ]);
  const secondTable = structuredClone(firstTable);
  const first = settleManualTrigger(firstTable, "door", "manual", context, blankGame({}), "t9");
  assert.equal(first.state.runs.length, 1);
  assert.equal(secondTable.runs.length, 0);
});

test("trigger keys cannot collide when identifiers contain separators", () => {
  const state = eventState([
    {
      id: "a:b",
      title: "First",
      audience: { kind: "table" },
      triggers: [{ id: "c", type: "manual" }],
      steps: [],
    },
    {
      id: "a",
      title: "Second",
      audience: { kind: "table" },
      triggers: [{ id: "b:c", type: "manual" }],
      steps: [],
    },
  ]);
  const first = settleManualTrigger(state, "a:b", "c", context, blankGame({}), "t9");
  const second = settleManualTrigger(first.state, "a", "b:c", context, blankGame({}), "t10");
  assert.deepEqual(
    second.state.runs.map((run) => run.eventId),
    ["a:b", "a"],
  );
});

test("reserved object property names remain safe in branch and step identifiers", () => {
  const state = eventState([
    {
      id: "outcome",
      title: "Outcome",
      branchGroup: "__proto__",
      audience: { kind: "table" },
      triggers: [{ id: "manual", type: "manual" }],
      steps: [{ id: "__proto__", kind: "presentation", text: "Resolved." }],
    },
  ]);
  const started = settleManualTrigger(state, "outcome", "manual", context, blankGame({}), "t11");
  const skipped = controlEvent(started.state, "outcome", "skip");
  const branch = JSON.stringify(["__proto__"]);
  const step = JSON.stringify(["__proto__"]);
  assert.equal(Object.hasOwn(skipped.branches, branch), true);
  assert.equal(skipped.branches[branch], "outcome");
  assert.equal(skipped.runs[0].stepStatus[step], "skipped");
});

test("witness visibility is fixed at trigger time for late-arriving members", () => {
  const game = blankGame({});
  game.settings.fog = true;
  game.settings.enabled = true;
  game.scenes = [
    {
      id: "hall",
      name: "Hall",
      width: 5,
      height: 5,
      ground: Array(25).fill(0),
      rugs: Array(25).fill(0),
      objects: Array(25).fill(0),
      props: Array(25).fill(0),
      blocked: Array(25).fill(0),
    },
  ];
  game.tokens = [token("hall", 2, 2)];
  const atTrigger = {
    ...context,
    players: ["alice"],
    cards: [{ id: "pawn-a", owner: "alice", name: "Alice", vision: 2, movement: 4 }],
  };
  const state = eventState([
    {
      id: "sighting",
      title: "A figure appears",
      audience: { kind: "witnesses", scene: "hall", x: 2, y: 2 },
      triggers: [
        { id: "manual", type: "manual" },
        { id: "zone", type: "enter_zone", scene: "hall", x: 2, y: 2, radius: 1 },
      ],
      steps: [{ id: "text", kind: "presentation", text: "A figure appears." }],
    },
  ]);
  const triggered = settleManualTrigger(state, "sighting", "manual", atTrigger, game, "t10").state;
  assert.deepEqual(triggered.runs[0].visibleTo, ["alice"]);
  const newcomer = projectTacticalEvents(triggered, {
    ...atTrigger,
    user: "bob",
    players: ["alice", "bob"],
    host: false,
  });
  assert.deepEqual(newcomer.runs, []);
});

test("typed variables retain their declaration, scope values per map, and calculate offset time on the server", () => {
  const variables = tacticalVariableDefinitions.parse([
    { id: "score", name: "Score", scope: "global", type: "int", initialValue: 0 },
    {
      id: "seen",
      name: "Seen",
      scope: "scene",
      scene: "hall",
      type: "boolean",
      initialValue: false,
    },
    {
      id: "seen",
      name: "Seen",
      scope: "scene",
      scene: "loft",
      type: "boolean",
      initialValue: true,
    },
    { id: "weight", name: "Weight", scope: "global", type: "float", initialValue: 1.23456789 },
    { id: "precise", name: "Precise", scope: "global", type: "double", initialValue: 0.1 },
    { id: "note", name: "Note", scope: "global", type: "string", initialValue: "start" },
    { id: "__proto__", name: "Reserved key", scope: "global", type: "int", initialValue: 4 },
  ]);
  assert.throws(() =>
    tacticalVariableDefinitions.parse([
      {
        id: "bad",
        name: "Bad",
        scope: "global",
        type: "int",
        initialValue: Number.MAX_SAFE_INTEGER + 1,
      },
    ]),
  );
  assert.throws(() =>
    tacticalVariableDefinitions.parse([
      { id: "bad", name: "Bad", scope: "global", type: "boolean", initialValue: "true" },
    ]),
  );

  const game = blankGame({});
  game.round = 20;
  game.scenes = ["hall", "loft"].map((id) => ({
    id,
    name: id,
    width: 1,
    height: 1,
    ground: [0],
    rugs: [0],
    objects: [0],
    props: [0],
    blocked: [0],
  }));
  const state = emptyTacticalEvents();
  state.utcOffsetMinutes = 480;
  resetTacticalVariableValues(state, variables, game);
  state.sceneValues.hall.seen = true;
  const view = projectTacticalVariables(state, game, "2026-01-01T00:00:00.000Z");
  assert.equal(view.globalValues.score, 0);
  assert.equal(view.globalValues.weight, Math.fround(1.23456789));
  assert.equal(view.globalValues["__proto__"], 4);
  assert.equal(view.sceneValues.hall.seen, true);
  assert.equal(view.sceneValues.loft.seen, true);
  assert.equal(view.builtins.round, 20);
  assert.equal(view.builtins.current_time, "2026-01-01T08:00:00+08:00");
  state.utcOffsetMinutes = -300;
  assert.equal(
    projectTacticalVariables(state, game, "2026-01-01T00:00:00.000Z").builtins.current_time,
    "2025-12-31T19:00:00-05:00",
  );
});

test("nested branches resolve in order, commit variable steps once, and keep variables out of player views", () => {
  const game = blankGame({});
  game.scenes = [
    {
      id: "hall",
      name: "Hall",
      width: 5,
      height: 5,
      ground: Array(25).fill(0),
      rugs: Array(25).fill(0),
      objects: Array(25).fill(0),
      props: Array(25).fill(0),
      blocked: Array(25).fill(0),
    },
    {
      id: "after",
      name: "After",
      width: 5,
      height: 5,
      ground: Array(25).fill(0),
      rugs: Array(25).fill(0),
      objects: Array(25).fill(0),
      props: Array(25).fill(0),
      blocked: Array(25).fill(0),
    },
  ];
  game.round = 19;
  game.tokens = [token("hall", 2, 2)];
  const gm = { ...context, cards: [{ id: "pawn-a", name: "Alice", owner: "alice" }] };
  const state = eventState([
    {
      id: "incident",
      title: "Incident",
      audience: { kind: "table" },
      triggers: [{ id: "manual", type: "manual" }],
      steps: [
        {
          id: "presence",
          kind: "condition",
          branches: [
            {
              id: "witnessed",
              condition: { op: "players_in_scene", scene: "hall" },
              steps: [
                {
                  id: "deadline",
                  kind: "condition",
                  branches: [
                    {
                      id: "before-deadline",
                      condition: { op: "compare", variable: "round", comparator: "lte", value: 20 },
                      steps: [
                        {
                          id: "count-witness",
                          kind: "variable",
                          variable: "witnesses",
                          operation: { type: "add", amount: 1 },
                        },
                        { id: "flash", kind: "presentation", text: "A flash." },
                      ],
                    },
                  ],
                  else: {
                    id: "after-deadline",
                    steps: [{ id: "aftermath", kind: "presentation", text: "The scene is quiet." }],
                  },
                },
              ],
            },
          ],
          else: {
            id: "empty-room",
            steps: [{ id: "empty", kind: "presentation", text: "No one is here." }],
          },
        },
      ],
    },
  ]);
  state.variableDefinitions = tacticalVariableDefinitions.parse([
    { id: "witnesses", name: "Witnesses", scope: "global", type: "int", initialValue: 0 },
  ]);
  resetTacticalVariableValues(state, state.variableDefinitions, game);
  validateTacticalEventConfiguration(state.definitions, state.variableDefinitions, game);
  const laterGame = structuredClone(game);
  laterGame.round = 21;
  let later = settleManualTrigger(
    state,
    "incident",
    "manual",
    gm,
    laterGame,
    "2026-01-01T00:00:00.000Z",
  ).state;
  later = settleNextLocalEventStep(later, laterGame, gm) ?? later;
  later = settleNextLocalEventStep(later, laterGame, gm) ?? later;
  assert.deepEqual(later.runs[0].plan.slice(later.runs[0].cursor), ["aftermath"]);
  let running = settleManualTrigger(
    state,
    "incident",
    "manual",
    gm,
    game,
    "2026-01-01T00:00:00.000Z",
  ).state;
  running = settleNextLocalEventStep(running, game, gm) ?? running;
  running = settleNextLocalEventStep(running, game, gm) ?? running;
  assert.deepEqual(running.runs[0].plan.slice(running.runs[0].cursor), ["count-witness", "flash"]);
  running = settleNextLocalEventStep(running, game, gm) ?? running;
  assert.equal(running.globalValues.witnesses, 1);
  const skipped = controlEvent(running, "incident", "skip");
  running = settleNextLocalEventStep(skipped, game, gm) ?? skipped;
  assert.equal(running.runs[0].stepStatus['["flash"]'], "skipped");
  assert.equal(settleNextLocalEventStep(running, game, gm), null);
  const playerView = JSON.stringify(
    projectTacticalEvents(running, { ...gm, user: "alice", host: false }),
  );
  assert(!playerView.includes("witnesses"));
  assert(!playerView.includes("globalValues"));
});

test("configuration validation locates missing and wrongly typed references", () => {
  const game = blankGame({});
  game.scenes = [
    {
      id: "hall",
      name: "Hall",
      width: 2,
      height: 2,
      ground: Array(4).fill(0),
      rugs: Array(4).fill(0),
      objects: Array(4).fill(0),
      props: Array(4).fill(0),
      blocked: Array(4).fill(0),
    },
  ];
  const definitions = tacticalEventDefinitions.parse([
    {
      id: "bad",
      title: "Bad",
      audience: { kind: "host" },
      triggers: [{ id: "manual", type: "manual" }],
      steps: [
        { id: "set", kind: "variable", variable: "flag", operation: { type: "set", value: 1 } },
      ],
    },
  ]);
  const variables = tacticalVariableDefinitions.parse([
    { id: "flag", name: "Flag", scope: "global", type: "boolean", initialValue: false },
  ]);
  assert.throws(
    () => validateTacticalEventConfiguration(definitions, variables, game),
    /events\[0\]\.steps\[0\]\.operation\.value/,
  );
});

test("a waiting presentation does not block local steps in later event runs", () => {
  const state = eventState([
    {
      id: "waiting",
      title: "Waiting",
      audience: { kind: "table" },
      triggers: [{ id: "manual", type: "manual" }],
      steps: [{ id: "dialogue", kind: "presentation", text: "The first event waits." }],
    },
    {
      id: "pending-module-action",
      title: "Pending module action",
      audience: { kind: "table" },
      triggers: [{ id: "manual", type: "manual" }],
      steps: [{ id: "action", kind: "action", action: "set-condition", payload: {} }],
    },
    {
      id: "pending-tactical-action",
      title: "Pending tactical action",
      audience: { kind: "table" },
      triggers: [{ id: "manual", type: "manual" }],
      steps: [
        {
          id: "action",
          kind: "tactical_action",
          action: { op: "weather", scene: "hall", weather: "clear", effect: "none" },
        },
      ],
    },
    {
      id: "counter",
      title: "Counter",
      audience: { kind: "table" },
      triggers: [{ id: "manual", type: "manual" }],
      steps: [
        {
          id: "increase",
          kind: "variable",
          variable: "count",
          operation: { type: "add", amount: 1 },
        },
      ],
    },
  ]);
  state.variableDefinitions = tacticalVariableDefinitions.parse([
    { id: "count", name: "Count", scope: "global", type: "int", initialValue: 0 },
  ]);
  const game = blankGame({});
  game.scenes = [
    {
      id: "hall",
      name: "Hall",
      width: 1,
      height: 1,
      ground: [0],
      rugs: [0],
      objects: [0],
      props: [0],
      blocked: [0],
    },
  ];
  resetTacticalVariableValues(state, state.variableDefinitions, game);
  const first = settleManualTrigger(state, "waiting", "manual", context, game).state;
  const second = settleManualTrigger(first, "pending-module-action", "manual", context, game).state;
  const third = settleManualTrigger(
    second,
    "pending-tactical-action",
    "manual",
    context,
    game,
  ).state;
  const fourth = settleManualTrigger(third, "counter", "manual", context, game).state;
  const progressed = settleNextLocalEventStep(fourth, game, context);

  assert.equal(progressed?.globalValues.count, 1);
  assert.equal(progressed?.runs[0].cursor, 0);
  assert.equal(progressed?.runs[1].cursor, 0);
  assert.equal(progressed?.runs[2].cursor, 0);
  assert.equal(progressed?.runs[3].status, "completed");
});

test("witness audiences accept manual triggers and float equality uses the declared precision", () => {
  const game = blankGame({});
  game.scenes = [
    {
      id: "hall",
      name: "Hall",
      width: 1,
      height: 1,
      ground: [0],
      rugs: [0],
      objects: [0],
      props: [0],
      blocked: [0],
    },
  ];
  const definitions = tacticalEventDefinitions.parse([
    {
      id: "precision",
      title: "Precision",
      audience: { kind: "witnesses", scene: "hall", x: 0, y: 0 },
      triggers: [{ id: "manual", type: "manual" }],
      steps: [
        {
          id: "check",
          kind: "condition",
          branches: [
            {
              id: "equal",
              condition: { op: "compare", variable: "weight", comparator: "eq", value: 0.1 },
              steps: [{ id: "match", kind: "presentation", text: "Equal." }],
            },
          ],
        },
      ],
    },
  ]);
  const variables = tacticalVariableDefinitions.parse([
    { id: "weight", name: "Global weight", scope: "global", type: "float", initialValue: 0.1 },
    {
      id: "weight",
      name: "Map weight",
      scope: "scene",
      scene: "hall",
      type: "float",
      initialValue: 0.2,
    },
  ]);
  validateTacticalEventConfiguration(definitions, variables, game);
  const state = emptyTacticalEvents();
  state.definitions = definitions;
  state.variableDefinitions = variables;
  resetTacticalVariableValues(state, variables, game);
  const started = settleManualTrigger(state, "precision", "manual", context, game).state;
  const resolved = settleNextLocalEventStep(started, game, context);
  assert.deepEqual(resolved?.runs[0].plan, ["match"]);

  const invalidAmount = tacticalEventDefinitions.parse([
    {
      id: "invalid-amount",
      title: "Invalid amount",
      audience: { kind: "host" },
      triggers: [{ id: "manual", type: "manual" }],
      steps: [
        {
          id: "increase",
          kind: "variable",
          variable: "count",
          operation: { type: "add", amount: 1.5 },
        },
      ],
    },
  ]);
  assert.throws(
    () =>
      validateTacticalEventConfiguration(
        invalidAmount,
        tacticalVariableDefinitions.parse([
          ...variables,
          { id: "count", name: "Count", scope: "global", type: "int", initialValue: 0 },
        ]),
        game,
      ),
    /safe integer for int variables/,
  );
});
