import assert from "node:assert/strict";
import test from "node:test";
import { pawn } from "../src/platform/tactical-map/inn.ts";
import { emptyScene } from "../src/platform/tactical-map/model.ts";
import {
  makeRoom,
  removeCurrent,
  restoreProject,
  serializeProject,
  type Project,
} from "../src/platform/tactical-map/scenes.ts";
import { simulate, startSimulation } from "../src/platform/tactical-map/events/simulator/index.ts";
import { rootSummary } from "../src/platform/tactical-map/events/tree.ts";
import {
  emptyBook,
  type Action,
  type Book,
  type Script,
  type Trigger,
} from "../src/platform/tactical-map/events/types.ts";
import { parseBook, validateBook } from "../src/platform/tactical-map/events/validation/index.ts";

const entry = (id: string, ids?: string[]): Trigger => ({
  id,
  type: "enter_scene",
  scene: "yard",
  ...(ids && { ids }),
});

function fixture(...triggers: Trigger[]) {
  const hall = emptyScene("前厅", 8, 8);
  const yard = emptyScene("庭院", 8, 8);
  hall.pawns.push(
    pawn("scout", "斥候", 0, 1, 1),
    pawn("archer", "弓手", 0, 2, 1),
    pawn("visitor", "访客", 0, 3, 1),
    pawn("guide", "向导", 1, 4, 1),
  );
  hall.portals = hall.pawns.map(({ x, y }) => ({
    x,
    y,
    name: "出口",
    kind: "door",
    target: "yard",
    to: { x, y },
  }));
  yard.spawns = hall.pawns.map(({ x }) => ({ x, y: 3, group: "gate" }));
  const arrival: Script = {
    id: "arrival",
    home: "yard",
    title: "会合",
    branchGroup: "meet",
    triggers,
    audience: { kind: "table" },
    steps: [{ id: "say", kind: "presentation", text: "人齐了。" }],
  };
  const book: Book = { ...emptyBook, events: [arrival] };
  const project: Project = {
    active: "hall",
    rooms: [makeRoom(hall, "hall"), makeRoom(yard, "yard")],
    book,
  };
  return { project, book, hall, yard, arrival };
}

function manual(id: string, ...actions: Action[]): Script {
  return {
    id,
    home: "hall",
    title: id,
    audience: { kind: "table" },
    triggers: [{ id: "go", type: "manual" }],
    steps: actions.map((action, i) => ({ id: `s${i}`, kind: "tactical_action", action })),
  };
}
const transfer = (...ids: string[]): Action => ({
  op: "transfer",
  scene: "yard",
  group: "gate",
  ids,
});
const pair = () => entry("pair", ["scout", "archer"]);

test("entry groups survive save/load, protect their source room and compare independent of order", () => {
  const { project, book, arrival } = fixture(pair());
  assert.deepEqual(
    restoreProject(JSON.parse(JSON.stringify(serializeProject(project)))).book,
    book,
  );
  assert.deepEqual(rootSummary(arrival, book), { body: "指定玩家到齐", badge: "2 人" });
  assert.equal(removeCurrent(project), project);
  arrival.triggers.push(entry("single", ["archer"]), entry("any"));
  assert.deepEqual(validateBook(book, project), []);
  arrival.triggers.push(entry("duplicate", ["archer", "scout"]));
  const original = structuredClone(book);
  const [issue] = validateBook(book, project);
  assert.equal(issue.path, "events[0].triggers[3]");
  assert.deepEqual(book, original);
});

test("malformed arrays are rejected and empty, repeated, missing, NPC or ambiguous slots are diagnosed", () => {
  const { project, book, arrival, yard } = fixture(pair());
  for (const bad of [null, "scout", [1], Array(129).fill("scout")]) {
    const raw = JSON.parse(JSON.stringify(book));
    raw.events[0].triggers[0].ids = bad;
    assert.throws(() => parseBook(raw), /triggers\[0\]\.ids/);
  }
  for (const ids of [[], ["archer", "archer"], ["missing"], ["guide"]]) {
    arrival.triggers = [entry("group", ids)];
    const [issue] = validateBook(book, project);
    assert.equal(issue.eventId, "arrival");
    assert.match(issue.path, /triggers\[0\]\.ids/);
  }
  yard.pawns.push(pawn("scout", "重名棋子", 0, 1, 2));
  arrival.triggers = [pair()];
  assert.match(validateBook(book, project)[0].message, /编号唯一/);
});

test("a visitor and a partial arrival leave the one-shot and branch available until the final portal crossing", () => {
  const { project, book } = fixture(pair());
  let run = startSimulation(project, book, 0, true);
  for (const id of ["visitor", "scout", "archer"]) {
    run = simulate(run, { type: "scene", scene: "hall" }, 1);
    run = simulate(run, { type: "portal", id }, 2);
    assert.equal(run.project.active, "yard");
    assert.equal(run.fired.has("arrival"), id === "archer");
    assert.equal(run.groups.has("meet"), id === "archer");
  }
  assert.equal(run.active?.eventId, "arrival");
  assert.equal(run.active?.visible, true);
});

test("a batch transfer checks all final visible players before reserving the event", () => {
  for (const hidden of [false, true]) {
    const { project, book, hall } = fixture(pair());
    hall.pawns[1].hidden = hidden;
    book.events.push(manual("send", transfer("scout", "archer")));
    const run = simulate(startSimulation(project, book, 0), { type: "manual", eventId: "send" }, 1);
    assert.equal(run.fired.has("arrival"), !hidden);
    assert.equal(run.groups.has("meet"), !hidden);
    assert.deepEqual(run.queue, []);
  }
});

test("group presence alone never counts as arrival, while legacy openings still run", () => {
  const { project, book, hall, yard, arrival } = fixture(pair());
  yard.pawns.push(...hall.pawns.splice(0, 2));
  project.active = "yard";
  book.events.push(
    { ...arrival, id: "legacy", triggers: [entry("all")], steps: [], branchGroup: undefined },
    manual("send", transfer("visitor", "scout", "archer")),
  );
  const opening = startSimulation(project, book, 0);
  assert.deepEqual([...opening.fired], ["legacy"]);
  const run = simulate(opening, { type: "manual", eventId: "send" }, 1);
  assert.equal(run.project.rooms[1].run!.pawns.length, 3);
  assert.equal(run.groups.size, 0);
  assert.equal(run.fired.has("arrival"), false);
});
