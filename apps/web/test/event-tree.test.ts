import assert from "node:assert/strict";
import test from "node:test";
import { emptyScene } from "../src/platform/tactical-map/model.ts";
import { makeRoom } from "../src/platform/tactical-map/scenes.ts";
import {
  defaultAction,
  defaultStep,
  findStep,
  insertStep,
  isCycle,
  locateStep,
  moveStep,
  removeStep,
  replaceStep,
  rootSummary,
  stepDetail,
  stepLabel,
  stepSummary,
  stepTitles,
  walkSteps,
  type StepChoice,
} from "../src/platform/tactical-map/events/tree.ts";
import {
  emptyBook,
  type Book,
  type Script,
  type Step,
} from "../src/platform/tactical-map/events/types.ts";
import { parseBook } from "../src/platform/tactical-map/events/validation/parse.ts";

const root = { eventId: "door" };
const wait = (id: string): Step => ({ id, kind: "wait", durationMs: 100 });
const gate = (
  id: string,
  yes: Step[] = [],
  no: Step[] = [],
): Extract<Step, { kind: "condition" }> => ({
  id,
  kind: "condition",
  branches: [{ id: `${id}-yes`, condition: { op: "players_in_scene", scene: "hall" }, steps: yes }],
  else: { id: `${id}-no`, steps: no },
});
function script(...steps: Step[]): Script {
  return {
    id: root.eventId,
    title: "门后",
    home: "hall",
    triggers: [{ id: "start", type: "manual" }],
    audience: { kind: "scene", scene: "hall" },
    steps,
  };
}
const ids = (event: Script) => walkSteps(event.steps).map((step) => step.id);

test("root, branch and nested else inserts preserve successors and share untouched siblings", () => {
  const outer = gate("outer", [wait("a")], [gate("inner")]);
  const original = script(outer, wait("end"));
  const head = insertStep(original, root, wait("first"));
  const left = insertStep(head, { ...root, branchId: "outer-yes" }, wait("before"));
  const right = insertStep(left, { ...root, branchId: "inner-no" }, wait("else"));
  const next = insertStep(right, { ...root, after: "before" }, wait("between"));
  assert.deepEqual(ids(original), ["outer", "a", "inner", "end"]);
  assert.deepEqual(ids(next), ["first", "outer", "before", "between", "a", "inner", "else", "end"]);
  assert.equal(locateStep(next, "else")?.branchId, "inner-no");
  assert.equal(locateStep(next, "between")?.index, 1);
  assert.equal(findStep(next, "inner-no"), undefined);
  assert.equal(findStep(next, "a"), outer.branches[0].steps[0]);
  assert.equal(findStep(next, "inner"), findStep(right, "inner"));
  assert.equal(findStep(next, "end"), original.steps[1]);
});

test("moves re-resolve the predecessor, carry all children and keep graph positions", () => {
  const fork = gate("fork", [wait("a")], [wait("b")]);
  const event = script(wait("first"), fork, gate("dest"), wait("end"));
  event.positions = { "@root": { x: 2, y: 4 }, fork: { x: 2, y: 5 }, a: { x: -10, y: 30 } };
  const snapshot = structuredClone(event);
  const reordered = moveStep(event, "first", { ...root, after: "dest" });
  assert.deepEqual(ids(reordered), ["fork", "a", "b", "dest", "first", "end"]);
  assert.equal(moveStep(reordered, "fork", root), reordered);
  assert.equal(moveStep(reordered, "first", { ...root, after: "dest" }), reordered);
  const nested = moveStep(reordered, "fork", { ...root, branchId: "dest-no" });
  assert.equal(locateStep(nested, "fork")?.branchId, "dest-no");
  assert.equal(findStep(nested, "fork"), fork);
  const lifted = moveStep(nested, "a", { ...root, after: "dest" });
  assert.deepEqual(ids(lifted), ["dest", "fork", "b", "a", "first", "end"]);
  assert.equal(locateStep(lifted, "a")?.branchId, undefined);
  assert.equal(lifted.positions, event.positions);
  assert.deepEqual(event, snapshot);
});

test("remove and replace prune positions only for discarded descendants", () => {
  const event = script(gate("fork", [gate("child", [wait("a")])], [wait("b")]), wait("end"));
  event.positions = Object.fromEntries(["@root", ...ids(event)].map((k) => [k, { x: 0, y: 1 }]));
  const changed = replaceStep(event, { id: "child", kind: "presentation", text: "回声" });
  assert.equal(findStep(changed, "child")?.kind, "presentation");
  assert.deepEqual(Object.keys(changed.positions!), ["@root", "fork", "child", "b", "end"]);
  const removed = removeStep(changed, "fork");
  assert.deepEqual(ids(removed), ["end"]);
  assert.deepEqual(Object.keys(removed.positions!), ["@root", "end"]);
  assert.ok(event.positions.a);
});

test("invalid targets, cycles and ID collisions cannot detach existing steps", () => {
  const fork = gate("fork", [gate("nested", [wait("a")])]);
  const event = script(fork, wait("end"));
  const snapshot = structuredClone(event);
  for (const target of [{ after: "fork" }, { after: "a" }, { branchId: "nested-no" }]) {
    assert.ok(isCycle(fork, { ...root, ...target }));
    assert.throws(() => moveStep(event, "fork", { ...root, ...target }), /自身|分支/);
  }
  assert.throws(() => moveStep(event, "a", { eventId: "other" }), /跨事件/);
  assert.throws(() => moveStep(event, "end", { ...root, branchId: "fork-no", after: "a" }), /分支/);
  assert.throws(() => insertStep(event, { ...root, branchId: "unknown" }, wait("new")), /分支/);
  assert.throws(() => insertStep(event, { ...root, after: "unknown" }, wait("new")), /找不到/);
  assert.throws(() => replaceStep(event, wait("unknown")), /找不到/);
  assert.throws(() => removeStep(event, "unknown"), /找不到/);
  for (const id of ["a", "nested-no", "start"]) {
    assert.throws(() => insertStep(event, root, wait(id)), /重复/);
  }
  assert.deepEqual(event, snapshot);
});

test("moves and inserts respect the 64 per chain, 256 per event and 8 levels limits", () => {
  const fill = (prefix: string, length = 64) => Array.from({ length }, (_, i) => wait(prefix + i));
  const full = script(gate("left", fill("a"), fill("b")), gate("right", fill("c"), fill("d", 62)));
  assert.equal(ids(full).length, 256);
  assert.throws(() => insertStep(full, root, wait("new")), /256/);
  assert.throws(() => moveStep(full, "d1", { ...root, branchId: "left-yes" }), /64/);
  assert.equal(ids(moveStep(full, "a1", { ...root, after: "a63" })).length, 256);
  let deep = gate("level8");
  for (let i = 7; i > 0; --i) deep = gate(`level${i}`, [deep]);
  const target = { ...root, branchId: "level8-no" };
  const valid = insertStep(script(deep, gate("free")), target, wait("leaf"));
  assert.throws(() => moveStep(valid, "free", target), /8 层/);
  assert.throws(() => replaceStep(valid, gate("leaf")), /8 层/);
  const many = gate("many");
  many.branches = Array.from({ length: 17 }, (_, i) => gate(`g${i}`).branches[0]);
  assert.throws(() => insertStep(script(), root, many), /16/);
});

test("all menu defaults round trip and describe the selected map, pawn and scoped variable", () => {
  const scene = emptyScene("走廊", 4, 4);
  const pawn = {
    id: "npc",
    name: "门卫",
    x: 2,
    y: 1,
    portrait: 1,
    player: false,
    hidden: false,
    locked: false,
  };
  scene.pawns = [{ ...pawn, id: "other", x: 1 }, pawn];
  scene.weather = "rain";
  scene.spawns = [{ x: 0, y: 1, group: "楼梯" }];
  const project = { active: "hall", rooms: [makeRoom(scene, "hall")] };
  let event = script();
  event.binding = { kind: "interact", point: { x: 2, y: 1 }, pawnId: "npc", range: 1 };
  const book: Book = {
    ...emptyBook,
    variables: [
      { id: "open", scope: "global", name: "全局开关", type: "int", initialValue: 0 },
      {
        id: "open",
        scope: "scene",
        scene: "hall",
        name: "门已开",
        type: "boolean",
        initialValue: false,
      },
    ],
  };
  for (const key of Object.keys(stepTitles) as StepChoice[]) {
    const step = defaultStep(key, event, book, project);
    event = insertStep(event, root, step);
    assert.equal(stepLabel(step), stepTitles[key]);
    const detail = stepDetail(step, book, project);
    assert.ok(detail && !/undefined|失效/.test(detail));
    if (key === "variable") assert.match(detail, /地图 门已开 ← true/);
    if (key === "move") assert.match(detail, /门卫 → \(3, 1\)/);
    if (key === "cell") assert.match(detail, /\(2, 1\)/);
    if (key === "weather") assert.match(detail, /雨 · 闪光/);
    if (key === "transfer") assert.match(detail, /楼梯/);
  }
  assert.equal(ids(event).length, 12);
  const saved = { ...book, events: [event] };
  assert.deepEqual(parseBook(JSON.parse(JSON.stringify(saved))), saved);
});

test("a fresh project needs no variable for a scene condition and supports dynamic spawns", () => {
  const map = emptyScene("地窖", 4, 4);
  const project = { active: "hall", rooms: [makeRoom(map, "hall")] };
  const event = script();
  assert.throws(() => defaultStep("variable", event, emptyBook, project), /变量/);
  assert.throws(() => defaultAction("move", event, project), /棋子/);
  const step = defaultStep("condition", event, emptyBook, project);
  assert.ok(step.kind === "condition" && step.else);
  assert.deepEqual(step.branches[0].condition, { op: "players_in_scene", scene: "hall" });
  assert.match(stepDetail(step, emptyBook, project), /玩家在地窖/);
  map.pawns = [
    {
      id: "npc",
      name: "门卫",
      x: 0,
      y: 0,
      portrait: 1,
      player: false,
      hidden: false,
      locked: false,
    },
  ];
  const dynamic = insertStep(event, root, {
    id: "spawn",
    kind: "tactical_action",
    action: { op: "cell", kind: "spawn", x: 3, y: 3, group: "后门", scene: "hall" },
  });
  assert.deepEqual(defaultAction("transfer", dynamic, project), {
    op: "transfer",
    scene: "hall",
    group: "后门",
    ids: ["npc"],
  });
});

test("duplicated templates use the event home first and never choose an ambiguous actor", () => {
  const room = (id: string, name: string) => {
    const map = emptyScene(id, 2, 2);
    if (name)
      map.pawns.push({
        id: "clone",
        name,
        x: 1,
        y: 0,
        portrait: 1,
        player: false,
        hidden: false,
        locked: false,
      });
    return makeRoom(map, id);
  };
  const copies = [room("left", "左守卫"), room("right", "右守卫")];
  const event = script();
  const empty = { active: "hall", rooms: [...copies, room("hall", "")] };
  assert.throws(() => defaultAction("face", event, empty), /编号重复/);
  const movement = defaultStep("move", event, emptyBook, empty);
  assert.match(stepDetail(movement, emptyBook, empty), /左守卫/);
  const local = { active: "hall", rooms: [...copies, room("hall", "本地守卫")] };
  const pose = defaultStep("manage", event, emptyBook, local);
  assert.match(stepDetail(pose, emptyBook, local), /本地守卫 · 未设置变更/);
  assert.match(stepDetail(movement, emptyBook, local), /左守卫/);
});

test("variable and watcher badges come from typed operands, not punctuation inside names", () => {
  const project = { active: "hall", rooms: [] };
  const name = "箱子 = A · 剩 2 格";
  const book: Book = {
    ...emptyBook,
    variables: [
      { id: "label", scope: "scene", scene: "hall", name, type: "string", initialValue: "" },
    ],
  };
  const ref = { variable: "label", scene: "hall" };
  const value = "a ← b (3, 7)";
  const write: Step = { id: "set", kind: "variable", ...ref, operation: { type: "set", value } };
  assert.deepEqual(stepSummary(write, book, project), {
    scope: "地图",
    body: name,
    badge: `← "${value}"`,
  });
  assert.equal(stepDetail(write, book, project), `地图 ${name} ← "${value}"`);
  const watcher: Script = {
    ...script(),
    binding: { kind: "watch", condition: { op: "compare", ...ref, comparator: "ne", value } },
  };
  assert.deepEqual(rootSummary(watcher, book), {
    scope: "地图",
    body: name,
    badge: `≠ "${value}"`,
  });
  assert.deepEqual(rootSummary(watcher, emptyBook), { body: "变量已失效", badge: `≠ "${value}"` });
});

test("only real coordinates and trigger counts get badges, and interaction prompts use E", () => {
  const project = { active: "hall", rooms: [] };
  const cell: Step = {
    id: "a",
    kind: "tactical_action",
    action: { op: "cell", scene: "hall", kind: "spawn", x: 2, y: 3 },
  };
  assert.deepEqual(stepSummary(cell, emptyBook, project), { body: "设置集结点", badge: "(2, 3)" });
  const group = "入口 (2, 3)";
  const transfer: Step = {
    id: "b",
    kind: "tactical_action",
    action: { op: "transfer", scene: "hall", ids: ["npc"], group },
  };
  const summary = stepSummary(transfer, emptyBook, project);
  assert.ok(summary.body.endsWith(group));
  assert.equal(summary.badge, undefined);
  const event = script();
  event.triggers = [1, 2].map((x) => ({
    id: String(x),
    type: "enter_zone",
    radius: 0,
    x,
    y: 0,
    scene: "hall",
  }));
  assert.deepEqual(rootSummary(event, emptyBook), { body: "玩家踏入任一格", badge: "2 格" });
  event.binding = { kind: "interact", point: { x: 1, y: 0 }, range: 1 };
  assert.deepEqual(rootSummary(event, emptyBook), { body: "靠近后按 E", badge: "≤ 1 格" });
});
