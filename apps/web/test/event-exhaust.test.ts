import assert from "node:assert/strict";
import test from "node:test";
import { pawn } from "../src/platform/tactical-map/inn.ts";
import { emptyScene } from "../src/platform/tactical-map/model.ts";
import {
  activeRoom,
  makeRoom,
  restoreProject,
  serializeProject,
  type Project,
} from "../src/platform/tactical-map/scenes.ts";
import {
  emptyBook,
  type Action,
  type Book,
  type Step,
} from "../src/platform/tactical-map/events/types.ts";
import { stepDetail } from "../src/platform/tactical-map/events/tree.ts";
import { parseBook, validateBook } from "../src/platform/tactical-map/events/validation/index.ts";
import { applyAction } from "../src/platform/tactical-map/events/simulator/actions.ts";
import {
  isExhausted,
  simulate,
  startSimulation,
  type Simulation,
} from "../src/platform/tactical-map/events/simulator/index.ts";

const manage = { op: "manage", id: "scout" } as const;
const manual = { type: "manual", eventId: "ambush" } as const;
const move = { type: "move", id: "scout", to: { x: 2, y: 1 } } as const;
const portal = { type: "portal", id: "scout" } as const;
const scout = (s: Simulation) => activeRoom(s.project).run!.pawns.find((p) => p.id === "scout")!;

function fixture(...actions: Action[]) {
  const hall = emptyScene("前厅", 6, 6);
  const yard = emptyScene("庭院", 6, 6);
  hall.pawns.push(
    { ...pawn("scout", "斥候", 0, 1, 1), move: 5, remaining: 3 },
    pawn("archer", "弓手", 0, 1, 2),
  );
  hall.portals = [{ x: 1, y: 1, name: "出口", kind: "door", target: "yard", to: { x: 1, y: 1 } }];
  const steps = actions.map((action, i): Step => ({
    id: `s${i}`,
    kind: "tactical_action",
    action,
  }));
  const book: Book = {
    ...emptyBook,
    events: [
      {
        id: "ambush",
        title: "伏击",
        home: "hall",
        audience: { kind: "table" },
        triggers: [{ id: "go", type: "manual" }],
        steps,
      },
    ],
  };
  const project: Project = {
    active: "hall",
    rooms: [makeRoom(hall, "hall"), makeRoom(yard, "yard")],
    book,
  };
  return { project, book, steps };
}

test("manage exhaustion round-trips and appears in the summary only when enabled", () => {
  for (const flag of [{}, { exhaust: false }, { exhaust: true }]) {
    const { project, book, steps } = fixture({ ...manage, override: true, ...flag });
    assert.deepEqual(
      restoreProject(JSON.parse(JSON.stringify(serializeProject(project)))).book,
      book,
    );
    assert.deepEqual(validateBook(book, project), []);
    const summary = stepDetail(steps[0], book, project);
    assert.match(summary, /斥候.*倒地/);
    assert.equal(summary.includes("移动额度归零"), !!flag.exhaust);
    const run = simulate(startSimulation(project, book, 0, true), manual, 1);
    assert.equal(scout(run).remaining, flag.exhaust ? 0 : 3);
    assert.equal(scout(run).down, true);
  }
});

test("bad flags cannot be imported and remove/exhaust conflicts identify the offending step", () => {
  const { project, book } = fixture({ ...manage, exhaust: true, remove: true });
  for (const bad of [null, "true", 1]) {
    const raw = JSON.parse(JSON.stringify(book));
    raw.events[0].steps[0].action.exhaust = bad;
    assert.throws(() => parseBook(raw), /exhaust.*布尔值/);
  }
  const [issue] = validateBook(book, project);
  assert.equal(issue.eventId, "ambush");
  assert.equal(issue.stepId, "s0");
  assert.match(issue.path, /\.action\.exhaust$/);
  const run = simulate(startSimulation(project, book, 0), manual, 1);
  assert.equal(scout(run).remaining, 3);
  assert.ok(run.trace.some((t) => t.stepId === "s0" && t.status === "error"));
});

test("only the exhausted player's movement is blocked until a new round, including free coordinates", () => {
  for (const free of [false, true]) {
    const { project, book } = fixture({ ...manage, exhaust: true }, { ...manage, exhaust: false });
    activeRoom(project).free = free;
    const start = startSimulation(project, book, 0, true);
    const run = simulate(start, manual, 1);
    assert.equal(scout(run).remaining, 0);
    assert.equal(scout(run).down, undefined);
    assert.equal(scout(run).locked, false);
    assert.equal(scout(simulate(run, move, 2)).x, 1);
    assert.equal(simulate(run, portal, 2).project.active, "hall");
    assert.throws(() => applyAction(run, { op: "face", id: "scout", facing: 1 }), /已耗尽/);
    const other = simulate(run, { ...move, id: "archer" }, 2);
    assert.equal(activeRoom(other.project).run!.pawns[1].x, 2);
    const host = simulate({ ...run, player: false }, move, 2);
    assert.equal(scout(host).x, 2);
    assert.equal(scout(host).remaining, 0);
    assert.ok(isExhausted(scout(simulate(run, { type: "round", round: 0 }, 2))));
    const next = simulate(run, { type: "round" }, 3);
    assert.equal(scout(next).remaining, 5);
    assert.equal(scout(simulate(next, move, 4)).x, 2);
    assert.equal(simulate(next, portal, 4).project.active, "yard");
    assert.ok(isExhausted(scout(run)));
    assert.equal(scout(start).remaining, 3);
    assert.deepEqual(serializeProject(run.project), serializeProject(project));
  }
});

test("skipping settles exhaustion; scripted transfers, turns and movement retain it until reset", () => {
  const { project, book, steps } = fixture(
    { ...manage, exhaust: true, override: true },
    { op: "portal", id: "scout" },
    { op: "move", id: "scout", scene: "yard", x: 3, y: 2 },
    { op: "face", id: "scout", facing: 3 },
    { ...manage, id: "archer", exhaust: true },
  );
  steps.unshift({ id: "intro", kind: "presentation", text: "伏击！" });
  const run = simulate(startSimulation(project, book, 0, true), manual, 1);
  assert.equal(scout(run).remaining, 3);
  const skipped = simulate(run, { type: "skip" }, 2);
  assert.equal(skipped.project.active, "yard");
  assert.equal(scout(skipped).x, 3);
  assert.equal(scout(skipped).facing, 3);
  assert.equal(scout(skipped).remaining, 0);
  assert.equal(skipped.project.rooms[0].run!.pawns[0].remaining, 0);
  const next = simulate(skipped, { type: "round", round: 5 }, 3);
  assert.equal(scout(next).remaining, 5);
  assert.equal(scout(next).down, true);
  assert.equal(next.project.rooms[0].run!.pawns[0].remaining, undefined);
  assert.equal(scout(startSimulation(project, book, 4)).remaining, 3);
});
