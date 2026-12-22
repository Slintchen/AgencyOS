import test from "node:test";
import assert from "node:assert/strict";
import type { Script, Step } from "../src/platform/tactical-map/events/types.ts";
import {
  diagram,
  keyOf,
  moveCard,
  visibleEdges,
  width,
} from "../src/platform/tactical-map/events/graph/layout.ts";
import { fit, reveal, world, zoom } from "../src/platform/tactical-map/events/graph/viewport.ts";

const event = (id: string, steps: Step[] = []): Script => ({
  id,
  steps,
  title: id,
  home: "hall",
  audience: { kind: "host" },
  triggers: [{ id: "start", type: "manual" }],
});
const wait = (id: string): Step => ({ id, kind: "wait", durationMs: 500 });
const write = (id: string): Step => ({
  id,
  kind: "variable",
  variable: "flag",
  scene: "hall",
  operation: { type: "set", value: true },
});
const condition = {
  op: "compare",
  variable: "flag",
  comparator: "eq",
  value: true,
  scene: "hall",
} as const;
const watch = (id: string, steps: Step[] = []): Script => ({
  ...event(id, steps),
  binding: { kind: "watch", condition },
});

test("a terminal variable and its watcher share a lane, with scoped, non-executable signal edges", () => {
  const events = [
    event("walk", [write("set")]),
    watch("drop", [wait("delay")]),
    event("talk", [wait("say"), wait("open"), write("done")]),
  ];
  const graph = diagram(events, "hall");
  assert.deepEqual(graph.bounds, { x: 0, y: 0, width: 892, height: 187 });
  assert.equal(graph.cards[2].code, "E02");
  assert.equal(graph.cards[2].x, 472);
  assert.equal(graph.cards[4].y, 109);
  assert.equal(graph.cards[1].outputs[0].connected, false);
  assert.equal(graph.edges.length, 5);
  const signal = visibleEdges(graph, new Set([graph.cards[2]])).filter((e) => !e.port);
  assert.deepEqual(
    signal.map((e) => e.from.step?.id),
    ["set", "done"],
  );
  assert.ok(signal.every((e) => e.to.event.id === "drop"));
  const other = { ...events[1], home: "cellar" };
  const scoped: Script = {
    ...events[1],
    id: "global",
    binding: { kind: "watch", condition: { ...condition, scene: undefined } },
  };
  const local = diagram([other, events[0], scoped], "hall");
  assert.equal(local.cards.length, 4);
  assert.equal(local.cards[0].code, "E02");
  assert.equal(
    visibleEdges(local, new Set(local.cards)).some((e) => !e.port),
    false,
  );
});

test("self-watch and mutually watching roots are placed once even with repeated step IDs", () => {
  const drawing = diagram([watch("a", [write("set")]), watch("b", [write("set")])], "hall");
  assert.equal(drawing.nodes.size, 4);
  assert.notEqual(
    drawing.nodes.get(keyOf({ eventId: "a", stepId: "set" })),
    drawing.nodes.get(keyOf({ eventId: "b", stepId: "set" })),
  );
  assert.equal(visibleEdges(drawing, new Set(drawing.cards)).length, 6);
});

test("nested conditions expose distinct branch-start and continuation ports, without overlapping cards", () => {
  const branch = (id: string, steps: Step[]) => ({ id, condition, steps });
  const nested: Step = {
    kind: "condition",
    id: "nested",
    branches: [branch("b2", [wait("deep")])],
  };
  const step: Step = {
    kind: "condition",
    id: "if",
    branches: [branch("empty", []), branch("b1", [nested, wait("tail")])],
    else: { id: "no", steps: [wait("other")] },
  };
  const graph = diagram([event("a", [step, wait("resume")]), event("b")], "hall");
  const [root, first, inner, deep, tail, other, resume] = graph.cards;
  assert.deepEqual(root.outputs[0].target, { eventId: "a" });
  assert.deepEqual(
    first.outputs.map((p) => p.target),
    [
      { eventId: "a", after: "if" },
      { eventId: "a", branchId: "empty" },
      { eventId: "a", branchId: "b1" },
      { eventId: "a", branchId: "no" },
    ],
  );
  assert.deepEqual(
    first.outputs.map((p) => p.connected),
    [true, false, true, true],
  );
  assert.equal(resume.y, root.y);
  assert.equal(tail.y, inner.y);
  assert.ok(deep.y >= inner.y + inner.height && deep.y < other.y);
  assert.equal(resume.number, 6);
  for (const [i, a] of graph.cards.entries())
    for (const b of graph.cards.slice(i + 1)) {
      assert.ok(Math.abs(a.x - b.x) >= width || b.y >= a.y + a.height || a.y >= b.y + b.height);
    }
});

test("manual positions are immutable, keyed by event and step, and reserve slots after insertion", () => {
  const script = event("a", [wait("__proto__"), wait("constructor")]);
  const [root, card] = diagram([script], "hall").cards;
  const moved = moveCard(card, { x: 472, y: 0 });
  assert.equal(script.positions, undefined);
  const next = diagram([moved], "hall");
  assert.equal(next.cards[1].x, 472);
  assert.equal(next.cards[1].y, 0);
  assert.ok(next.cards[2].y >= next.cards[1].height);
  assert.equal(next.cards[2].x, 472);
  assert.deepEqual(moveCard(root, { x: -100.4, y: 2_000_000 }).positions, {
    "@root": { x: -100, y: 1_000_000 },
  });
});

test("viewport fits the prototype, preserves a cursor anchor and reveals off-screen selections on phones", () => {
  const bounds = { x: 0, y: 0, width: 892, height: 187 };
  const desktop = fit(bounds, { width: 864, height: 284 });
  assert.equal(Math.round(desktop.scale * 100), 91);
  const size = { width: 375, height: 215 };
  const narrow = fit(bounds, size);
  assert.equal(narrow.scale, 0.83);
  const point = { x: 80, y: 33 };
  const zoomed = zoom(narrow, 100, point);
  assert.equal(zoomed.scale, 2.25);
  assert.equal(zoom(narrow, 0, point).scale, 0.28);
  assert.ok(Math.abs(world(narrow, point).x - world(zoomed, point).x) < 1e-8);
  const graph = diagram([event("a", [wait("a"), wait("b"), wait("c")])], "hall");
  assert.equal(reveal(narrow, size, graph.cards[0], graph.bounds), narrow);
  const target = graph.cards[3];
  const view = reveal(narrow, size, target, graph.bounds);
  assert.ok(
    view.x + target.x * view.scale > 0 && view.x + (target.x + width) * view.scale < size.width,
  );
});

test("following a long rehearsal keeps adjacent steps visible at both ends of the lane", () => {
  const steps = Array.from({ length: 9 }, (_, i) => wait(`beat-${i}`));
  const { cards, bounds } = diagram([event("scene", steps)], "hall");
  const size = { width: 1152, height: 290 };
  const initial = fit(bounds, size);
  const end = reveal(initial, size, cards.at(-1)!, bounds);
  assert.equal(end.y, initial.y);
  assert.ok(end.x + bounds.width * end.scale >= size.width - 28);
  assert.ok(end.x + bounds.width * end.scale <= size.width - 10);
  assert.equal(reveal(end, size, cards[8], bounds), end);
  const start = reveal(end, size, cards[0], bounds);
  assert.ok(start.x >= 10 && start.x <= 28);
  assert.equal(start.scale, initial.scale);
});
