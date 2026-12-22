import assert from "node:assert/strict";
import test from "node:test";
import {
  at,
  emptyScene,
  pawnPosition,
  visibleScene,
  type Pawn,
} from "../src/platform/tactical-map/model.ts";
import { makeRoom, activeRoom, type Project } from "../src/platform/tactical-map/scenes.ts";
import {
  emptyBook,
  variableKey,
  type Action,
  type Book,
  type Script,
  type Step,
  type Trigger,
} from "../src/platform/tactical-map/events/types.ts";
import {
  approach,
  nearby,
  simulate,
  startSimulation,
  type Simulation,
} from "../src/platform/tactical-map/events/simulator/index.ts";

const now = Date.UTC(2026, 0, 1, 23, 59, 59);
const hero: Pawn = {
  id: "hero",
  name: "Hero",
  x: 1,
  y: 2,
  player: true,
  hidden: false,
  locked: false,
  portrait: 0,
};
const current = (s: Simulation) => activeRoom(s.project).run!;
const presentation: Step = { kind: "presentation", id: "text", text: "Hello" };
const manual = { type: "manual", eventId: "start" } as const;
const wait: Step = { kind: "wait", id: "delay", durationMs: 500 };
const zone = (x: number, y = 2): Trigger => ({
  type: "enter_zone",
  scene: "hall",
  x,
  y,
  radius: 0,
  id: "zone",
});
function event(id: string, trigger: Trigger, steps: Step[] = [presentation]): Script {
  return { id, home: "hall", title: id, triggers: [trigger], audience: { kind: "table" }, steps };
}
const launch = (...steps: Step[]) => event("start", { type: "manual", id: "go" }, steps);
const action = (action: Action, id = action.op as string): Step => ({
  id,
  kind: "tactical_action",
  action,
});
const add: Step = {
  id: "add",
  kind: "variable",
  variable: "count",
  operation: { type: "add", amount: 1 },
};
const value = (s: Simulation, variable = "count", scene?: string) =>
  s.values[variableKey({ variable, scene })];
function maps(): Project {
  const hall = emptyScene("Hall", 12, 5),
    study = emptyScene("Study", 6, 6);
  hall.pawns.push({ ...hero });
  return { active: "hall", rooms: [makeRoom(hall, "hall"), makeRoom(study, "study")] };
}
function book(...events: Script[]): Book {
  return {
    ...emptyBook,
    events,
    variables: [{ id: "count", name: "Count", type: "int", scope: "global", initialValue: 0 }],
  };
}

test("grid walks cross zones in path order; obstacles and rejected destinations cannot fire a trigger", () => {
  const project = maps();
  const map = project.rooms[0].history.scene;
  map.blocked[at(map, { x: 4, y: 2 })] = 1;
  const start = startSimulation(
    project,
    book(
      event("last", zone(7, 1)),
      event("blocked", zone(4)),
      event("first", zone(2)),
      event("detour", zone(4, 1)),
    ),
    now,
  );
  const blocked = simulate(start, { type: "move", id: hero.id, to: { x: 4, y: 2 } }, now);
  assert.equal(blocked.active, undefined);
  assert.equal(blocked.log.at(-1)?.status, "error");
  const moved = simulate(start, { type: "move", id: hero.id, to: { x: 9, y: 2 } }, now);
  assert.equal(moved.active?.eventId, "first");
  assert.deepEqual(
    moved.queue.map((j) => j.eventId),
    ["detour", "last"],
  );
  assert.equal(current(moved).pawns[0].x, 9);
  assert.deepEqual(current(moved).pawns[0].from, { x: 1, y: 2 });
  assert.deepEqual(current(start).pawns[0], hero);
  assert.deepEqual(map.pawns[0], hero);
});

test("free movement checks the continuous path and keeps fractional offsets", () => {
  const near = event("near", {
    type: "enter_zone",
    scene: "hall",
    id: "circle",
    x: 4,
    y: 3,
    radius: 1,
  });
  const start = simulate(
    startSimulation(maps(), book(event("point", zone(6)), near, event("beyond", zone(9))), now),
    { type: "free", free: true },
    now,
  );
  const to = { x: 8.25, y: 2 };
  const end = simulate(start, { type: "move", id: hero.id, to }, now);
  assert.equal(end.active?.eventId, "near");
  assert.deepEqual(
    end.queue.map((j) => j.eventId),
    ["point"],
  );
  assert.deepEqual(pawnPosition(current(end).pawns[0], true), to);
});

test("witnesses are frozen at the crossed cell, not at the destination or dialogue time", () => {
  for (const free of [false, true]) {
    const project = maps();
    const hall = project.rooms[0];
    hall.free = free;
    hall.history.scene.pawns[0].vision = 1;
    const seen: Script = {
      ...event("seen", zone(3)),
      audience: { kind: "witnesses", scene: "hall", x: 3, y: 2 },
    };
    const hidden: Script = {
      ...event("hidden", zone(4), [presentation, add]),
      audience: { kind: "witnesses", scene: "hall", x: 10, y: 2 },
    };
    const s = startSimulation(project, book(seen, hidden), now, true);
    const end = simulate(s, { type: "move", id: hero.id, to: { x: 10, y: 2 } }, now);
    assert.equal(end.active?.visible, true);
    assert.equal(end.active?.eventId, "seen");
    assert.equal(end.queue[0].visible, false);
    const after = simulate(end, { type: "advance" }, now);
    assert.equal(after.active, undefined);
    assert.equal(value(after), 1);
  }
});

test("tiny free moves do not intersect distant zero-radius zones or re-trigger the starting point", () => {
  const project = maps();
  project.rooms[0].free = true;
  const start = startSimulation(
    project,
    book(event("origin", zone(1)), event("miss", zone(1, 3))),
    now,
  );
  const next = simulate(start, { type: "move", id: hero.id, to: { x: 1.000001, y: 2 } }, now);
  assert.equal(next.active, undefined);
  assert.equal(next.fired.size, 0);
});

test("interaction follows an unhidden pawn, respects range and never guides a player to a hidden target", () => {
  const project = maps();
  const npc = { ...hero, id: "guard", player: false, x: 7 };
  project.rooms[0].history.scene.pawns.push(npc);
  const talk: Script = {
    ...launch(presentation),
    once: false,
    binding: { kind: "interact", pawnId: "guard", point: { x: 1, y: 2 }, range: 1 },
  };
  const s = startSimulation(project, book(talk), now);
  assert.deepEqual(nearby(s, hero.id), []);
  assert.deepEqual(approach(s, hero.id), { x: 6, y: 2 });
  const near = simulate(s, { type: "move", id: hero.id, to: approach(s, hero.id)! }, now);
  const interact = { type: "interact", id: hero.id } as const;
  assert.equal(simulate(near, interact, now).active?.eventId, talk.id);
  const hidden = simulate(
    near,
    {
      type: "roster",
      scene: { ...current(near), pawns: [current(near).pawns[0], { ...npc, hidden: true }] },
    },
    now,
  );
  assert.deepEqual(nearby(hidden, hero.id), []);
  assert.equal(approach(hidden, hero.id), undefined);
  assert.equal(simulate(hidden, interact, now).active, undefined);
});

test("scene transitions use origin-relative portal destinations, trigger teleport and arrival once, and keep authoring histories intact", () => {
  const project = maps();
  const study = project.rooms[1].history.scene;
  project.rooms[0].history.scene.portals = [
    { x: hero.x, y: hero.y, to: { x: 2, y: 3 }, target: "study", name: "door", kind: "door" },
  ];
  study.origin = { x: 2, y: 1 };
  const entry = event("enter", { type: "enter_scene", scene: "study", id: "arrive" }, [add]);
  entry.triggers.push(zone(4, 4));
  const scripts = book(
    entry,
    event("jump", { type: "teleport", id: "jump" }, [add]),
    event("land", { type: "enter_zone", id: "desk", scene: "study", x: 4, y: 4, radius: 0 }),
  );
  const snapshot = structuredClone(project);
  const initial = startSimulation(project, scripts, now);
  const entered = simulate(initial, { type: "portal", id: hero.id }, now);
  assert.equal(entered.project.active, "study");
  assert.equal(entered.project.rooms[0].run!.pawns.length, 0);
  assert.deepEqual(pawnPosition(current(entered).pawns[0], false), { x: 4, y: 4 });
  assert.equal(value(entered), 2);
  assert.equal(entered.active?.eventId, "land");
  assert.deepEqual(project, snapshot);
  assert.deepEqual(
    entered.project.rooms.map((r) => r.history),
    project.rooms.map((r) => r.history),
  );
  assert.equal(value(initial), 0);
  assert.deepEqual(initial.queue, []);
  assert.equal(startSimulation(entered.project, scripts, now).active, undefined);
});

test("the host can browse occupied rooms without consuming their arrival events or branch locks", () => {
  const project = maps();
  const study = project.rooms[1].history.scene;
  study.pawns.push({ ...hero, id: "resident" });
  study.spawns = [{ group: "door", x: 3, y: 2 }];
  const opening = event("opening", { type: "enter_scene", id: "open", scene: "hall" }, [add]);
  const arrival = event("arrival", { type: "enter_scene", id: "arrive", scene: "study" }, [add]);
  const scripts = book(
    { ...opening, once: false },
    { ...arrival, branchGroup: "visit" },
    launch(action({ op: "transfer", ids: [hero.id], scene: "study", group: "door" })),
  );
  const initial = startSimulation(project, scripts, now);
  assert.equal(value(initial), 1);
  const viewed = simulate(initial, { type: "scene", scene: "study" }, now);
  assert.equal(viewed.project.active, "study");
  const back = simulate(viewed, { type: "scene", scene: "hall" }, now);
  assert.deepEqual(back, initial);
  const entered = simulate(back, manual, now);
  assert.equal(entered.project.active, "study");
  assert.equal(value(entered), 2);
  assert(entered.groups.has("visit") && entered.fired.has("arrival"));
});

test("portal and batch transfers reject resident ID conflicts before moving anyone or running later steps", () => {
  const project = maps();
  const hall = project.rooms[0].history.scene;
  const study = project.rooms[1].history.scene;
  hall.pawns.push({ ...hero, id: "friend", x: 2 });
  hall.portals = [
    { x: hero.x, y: hero.y, name: "door", target: "study", to: { x: 3, y: 2 }, kind: "door" },
  ];
  study.pawns.push({ ...hero, name: "Resident", player: false, hidden: true });
  study.spawns = [
    { group: "door", x: 3, y: 2 },
    { group: "door", x: 4, y: 2 },
  ];
  // Free mode permits overlapping positions, not ambiguous pawn references.
  project.rooms[1].free = true;
  const batch = action({ op: "transfer", ids: ["friend", hero.id], scene: "study", group: "door" });
  const portal = action({ op: "portal", id: hero.id });
  const followUp = action({ op: "manage", id: hero.id, remove: true });
  const scripts = book(
    launch(batch, followUp),
    { ...launch(portal, followUp), id: "scripted" },
    event("jump", { type: "teleport", id: "jumped" }, [add]),
  );
  const s = startSimulation(project, scripts, now);
  const projectWithRuns = structuredClone(s.project);
  for (const cmd of [
    manual,
    { type: "manual", eventId: "scripted" },
    { type: "portal", id: hero.id },
  ] as const) {
    const rejected = simulate(s, cmd, now);
    assert.deepEqual(rejected.project, projectWithRuns);
    assert.equal(value(rejected), 0);
    assert(!rejected.fired.has("jump"));
    assert(!rejected.trace.some((t) => t.stepId === followUp.id));
    assert.match(
      rejected.log.find((l) => l.status === "error")!.message,
      /Study.*同 ID.*Resident.*hero/,
    );
  }
});

test("a local relocation does not conflict with itself or remove a same-ID pawn in another room", () => {
  const project = maps();
  const hall = project.rooms[0].history.scene;
  hall.spawns = [{ group: "door", x: 3, y: 2 }];
  project.rooms[1].history.scene.pawns.push(hall.pawns[0]);
  const move = action({ op: "transfer", ids: [hero.id], scene: "hall", group: "door" });
  const s = simulate(startSimulation(project, book(launch(move, add)), now), manual, now);
  assert.equal(value(s), 1);
  assert.equal(current(s).pawns[0].x, 3);
  assert.deepEqual(s.project.rooms[1].run!.pawns, [hero]);
});

test("manual skip skips presentation only: nested first-match branch, float equality, local shadow and module notice", () => {
  const branch: Step = {
    id: "choose",
    kind: "condition",
    branches: [
      {
        id: "yes",
        condition: {
          op: "all",
          conditions: [
            { op: "players_in_scene", scene: "hall" },
            { op: "not", condition: { op: "players_in_scene", scene: "study" } },
            {
              op: "any",
              conditions: [
                { op: "compare", comparator: "eq", variable: "count", scene: "hall", value: 0.1 },
              ],
            },
          ],
        },
        steps: [
          wait,
          add,
          { kind: "action", action: "apply", payload: { ignored: true }, id: "hint" },
        ],
      },
      { id: "later", condition: { op: "players_in_scene", scene: "hall" }, steps: [presentation] },
    ],
  };
  const scripts = book(launch(presentation, branch, { ...add, id: "after", scene: "hall" }));
  scripts.variables.push({
    id: "count",
    type: "float",
    scope: "scene",
    scene: "hall",
    initialValue: 0.1,
    name: "Local",
  });
  const start = simulate(startSimulation(maps(), scripts, now), manual, now);
  assert.equal(start.active?.step?.id, "text");
  const skipped = simulate(start, { type: "skip" }, now);
  assert.equal(skipped.active, undefined);
  assert.equal(value(skipped), 1);
  assert.equal(value(skipped, "count", "hall"), Math.fround(1.1));
  assert.equal(skipped.trace.find((t) => t.stepId === "delay")?.status, "skipped");
  assert(skipped.log.some((l) => l.message.includes("不结算规则")));
  assert.equal(simulate(skipped, manual, now).active, undefined);
  assert.equal(start.active?.step?.id, "text");
  assert.equal(value(start), 0);
});

test("scripted movement uses route length and speed before the next step; pause freezes waiting and releases the lock", () => {
  const walk = action({ op: "move", id: hero.id, scene: "hall", speed: 2, x: 4, y: 2 });
  const e = { ...launch(walk, wait, add), lockMovement: true };
  const s = simulate(startSimulation(maps(), book(e, event("crossed", zone(2))), now), manual, now);
  assert.equal(s.locked, true);
  assert.equal(s.active?.waitUntil, now + 520);
  assert.equal(current(s).pawns[0].moveSpeed, 2);
  assert.equal(s.queue[0].eventId, "crossed");
  assert.equal(current(simulate(s, { type: "cross", id: hero.id }, now)).pawns[0].x, 4);
  const waiting = simulate(s, { type: "tick" }, now + 520);
  assert.equal(waiting.active?.waitUntil, now + 1020);
  const paused = simulate(waiting, { type: "pause" }, now + 750);
  assert.equal(paused.locked, false);
  assert.equal(paused.active?.waitUntil, undefined);
  const resumed = simulate(paused, { type: "resume" }, now + 2000);
  assert.equal(resumed.active?.waitUntil, now + 2270);
  assert.equal(value(simulate(resumed, { type: "tick" }, now + 2269)), 0);
  const done = simulate(resumed, { type: "tick" }, now + 2270);
  assert.equal(value(done), 1);
  assert.equal(done.active?.eventId, "crossed");
  assert.equal(done.locked, false);
});

test("round threshold, event exclusivity and the empty-room fallback remain permanent until reset", () => {
  const arrival = { ...event("arrival", zone(4)), branchGroup: "clock" };
  const fallback = {
    ...event("late", { id: "limit", type: "round", round: 20 }, [add]),
    branchGroup: "clock",
  };
  const s = startSimulation(maps(), book(arrival, fallback), now);
  const early = simulate(s, { type: "cross", id: hero.id }, now);
  const advanced = simulate(early, { type: "advance" }, now);
  assert.equal(value(simulate(advanced, { type: "round", round: 20 }, now)), 0);
  const empty = simulate(s, { type: "scene", scene: "study" }, now);
  assert.deepEqual(current(empty).pawns, []);
  const late = simulate(empty, { type: "round", round: 21 }, now);
  assert.equal(value(late), 1);
  assert.equal(value(late, "round"), 21);
  assert.equal(value(simulate(late, { type: "round" }, now)), 1);
  assert.equal(simulate(late, { type: "preview", eventId: arrival.id }, now).active, undefined);
});

test("watch uses false-to-true edges including initialization and built-in clock ticks; recursive writes cannot loop", () => {
  const watch = (target: number, id: string, next: number): Script => ({
    ...launch({
      id: "set",
      kind: "variable",
      variable: "count",
      operation: { type: "set", value: next },
    }),
    id,
    once: false,
    binding: {
      kind: "watch",
      condition: { op: "compare", comparator: "eq", variable: "count", value: target },
    },
  });
  const clock: Script = {
    ...launch(presentation),
    id: "time",
    binding: {
      kind: "watch",
      condition: {
        op: "compare",
        comparator: "eq",
        variable: "current_time",
        value: "2026-01-02T08:00:00+08:00",
      },
    },
  };
  const scripts = book(watch(0, "a", 1), watch(1, "b", 0), clock);
  scripts.utcOffsetMinutes = 480;
  const start = startSimulation(maps(), scripts, now);
  assert.equal(value(start), 0);
  assert(start.log.some((l) => l.message.includes("阻止")));
  assert.equal(start.trace.length, 4);
  const same = simulate(start, { type: "set", ref: { variable: "count" }, value: 0 }, now);
  assert.equal(same.trace.length, start.trace.length);
  const triggered = simulate(start, { type: "tick" }, now + 1000);
  assert.equal(triggered.active?.eventId, "time");
  const reject = simulate(start, { type: "set", ref: { variable: "round" }, value: 11 }, now);
  assert.equal(value(reject, "round"), 0);
  assert.equal(reject.log.at(-1)?.status, "error");
});

test("cell, weather, emotion, face and management actions mutate only disposable run layers", () => {
  const cell = { op: "cell", scene: "hall", x: 5, y: 3 } as const;
  const scripts = book(
    launch(
      action({ ...cell, kind: "wall" }, "wall"),
      action({ ...cell, kind: "spawn", group: "door" }, "spawn"),
      action({ ...cell, kind: "light", range: 8 }, "lit"),
      action({ ...cell, kind: "prop", tile: 41 }, "tile"),
      action({ ...cell, kind: "private", user: "not-connected" }, "private"),
      action({ op: "face", id: hero.id, facing: 3 }),
      action({ op: "emotion", id: hero.id, icon: "!", jump: true }),
      action({ op: "manage", id: hero.id, locked: true, override: true, faction: "friends" }),
      action({ op: "weather", scene: "hall", weather: "rain", effect: "flash", durationMs: 440 }),
      presentation,
      action({ ...cell, kind: "reveal" }, "shown"),
      action({ op: "manage", id: hero.id, remove: true }, "remove"),
    ),
  );
  const project = maps();
  const snapshot = structuredClone(project);
  const first = startSimulation(project, scripts, now);
  const s = simulate(first, manual, now);
  const scene = current(s),
    i = at(scene, cell);
  assert.equal(scene.opaque?.[i], 1);
  assert.equal(scene.blocked[i], 0);
  assert.equal(scene.spawns?.[0].group, "door");
  assert.equal(scene.lights?.[0].range, 8);
  assert.equal(scene.props[i], 41);
  assert.equal(visibleScene(scene, "player").props[i], 0);
  assert.equal(scene.pawns[0].facing, 3);
  assert.equal(scene.pawns[0].icon, "!");
  assert.equal(scene.pawns[0].down, true);
  assert.equal(scene.pawns[0].locked, true);
  assert.equal(scene.pawns[0].faction, "friends");
  assert.ok(scene.pawns[0].jumpId);
  assert.equal(scene.weather, "rain");
  assert.equal(scene.effectDurationMs, 440);
  assert.ok(scene.effectId);
  const revealed = current(simulate(s, { type: "advance" }, now));
  assert.notEqual(revealed.effectId, scene.effectId);
  assert.equal(visibleScene(revealed, "player").props[i], 41);
  assert.equal(revealed.pawns.length, 0);
  assert.deepEqual(project, snapshot);
  assert.deepEqual(current(first), project.rooms[0].history.scene);
});

test("transfer is all-or-nothing and a failed action stops only its own script", () => {
  const project = maps();
  const study = project.rooms[1].history.scene;
  study.spawns = [{ x: 2, y: 2, group: "table" }];
  project.rooms[0].history.scene.pawns.push({ ...hero, id: "other", x: 2 });
  const transfer = action({
    op: "transfer",
    scene: "study",
    ids: [hero.id, "other"],
    group: "table",
  });
  const scripts = book(
    launch(transfer, add),
    event("entrance", { id: "entry", type: "enter_scene", scene: "study" }),
  );
  const fail = simulate(startSimulation(project, scripts, now), manual, now);
  assert.equal(fail.project.active, "hall");
  assert.equal(current(fail).pawns.length, 2);
  assert.equal(value(fail), 0);
  assert.equal(fail.trace.find((t) => t.stepId === "transfer")?.status, "error");
  project.rooms[1].history.scene = {
    ...study,
    spawns: [...study.spawns, { x: 3, y: 2, group: "table" }],
  };
  const pass = simulate(startSimulation(project, scripts, now), manual, now);
  assert.equal(pass.project.active, "study");
  assert.deepEqual(
    current(pass).pawns.map((p) => p.x),
    [2, 3],
  );
  assert.equal(pass.active?.eventId, "entrance");
  assert.equal(value(pass), 1);
});

test("player rehearsal suppresses private presentation without suppressing state; witness visibility accounts for walls", () => {
  const project = maps();
  const hall = project.rooms[0].history.scene;
  const hidden: Script = { ...launch(presentation, wait, add), audience: { kind: "host" } };
  const s = simulate(startSimulation(project, book(hidden), now, true), manual, now);
  assert.equal(s.active, undefined);
  assert.equal(value(s), 1);
  assert(!s.log.some((l) => l.message.includes("Hello")));
  const witness: Script = { ...hidden, audience: { kind: "witnesses", scene: "hall", x: 5, y: 2 } };
  const seen = simulate(startSimulation(project, book(witness), now), manual, now);
  assert.equal(seen.active?.visible, true);
  hall.opaque = hall.blocked.slice();
  hall.opaque[at(hall, { x: 3, y: 2 })] = 1;
  const blocked = simulate(startSimulation(project, book(witness), now), manual, now);
  assert.equal(blocked.active?.visible, false);
});

test("host-only interactions have no player hint, but a blind E can still change the map", () => {
  const secret: Script = {
    ...launch(presentation, add),
    audience: { kind: "host" },
    binding: { kind: "interact", point: { x: 2, y: 2 }, range: 1 },
  };
  const s = startSimulation(maps(), book(secret), now, true);
  assert.deepEqual(nearby(s, hero.id), []);
  assert.equal(approach(s, hero.id), undefined);
  const acted = simulate(s, { type: "interact", id: hero.id }, now);
  assert.equal(value(acted), 1);
  assert.equal(acted.active, undefined);
});

test("a temporary walker is only for an initial interactive map without a player and never covers a hidden pawn", () => {
  const project = maps();
  const hall = project.rooms[0].history.scene;
  hall.pawns = [{ ...hero, hidden: true, x: 0, y: 0 }];
  assert.equal(current(startSimulation(project, emptyBook, now)).pawns.length, 1);
  const walker = startSimulation(project, book(event("zone", zone(4))), now);
  assert.equal(current(walker).pawns.length, 2);
  assert.equal(current(walker).pawns[1].x, 1);
  assert.equal(hall.pawns.length, 1);
});

test("invalid values preserve the last state; the step budget aborts a burst and releases the lock", () => {
  const events = Array.from({ length: 17 }, (_, i) => ({
    ...event(
      `batch-${i}`,
      { type: "round", id: "trigger", round: 1 },
      Array.from({ length: 64 }, (_, j) => ({ ...add, id: `count-${j}` })),
    ),
    lockMovement: true,
  }));
  const s = startSimulation(maps(), book(...events), now);
  const invalid = simulate(
    s,
    { type: "set", ref: { variable: "count" }, value: Number.MAX_SAFE_INTEGER + 1 },
    now,
  );
  assert.equal(value(invalid), 0);
  assert.equal(invalid.log.at(-1)?.status, "error");
  const burst = simulate(s, { type: "round" }, now);
  assert.equal(value(burst), 1024);
  assert(burst.log.some((l) => l.status === "error" && l.message.includes("1024")));
  assert.equal(burst.active, undefined);
  assert.equal(burst.locked, false);
  assert.equal(burst.queue.length, 0);
  assert.equal(value(s), 0);
});
