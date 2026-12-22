import type { Point } from "../../model";
import {
  variableKey,
  type Branch,
  type Chain,
  type Insert,
  type Script,
  type Selection,
  type Step,
} from "../types";

export const width = 184;
export const height = 78;
export const branchHeight = 30;
const column = width + 52;
const gap = 31;

export type Port = {
  target: Insert;
  offset: number;
  connected: boolean;
  branch?: Branch | Chain;
};
export type Card = Point & {
  key: string;
  event: Script;
  code: string;
  step?: Step;
  number: number;
  height: number;
  outputs: Port[];
};
export type Edge = { from: Card; to: Card; port?: Port };
export type Box = Point & { width: number; height: number };

export const keyOf = (s: Selection) => JSON.stringify([s.eventId, s.stepId]);
export const selectionOf = (card: Card): Selection => ({
  eventId: card.event.id,
  stepId: card.step?.id,
});
const branches = (step: Step) =>
  step.kind !== "condition" ? [] : step.else ? [...step.branches, step.else] : step.branches;

// A saved card takes precedence over automatic slots, including after an insertion or reorder.
// Group obstacles by grid column so a manual change needn't scan every pair of cards.
function placeCards(cards: Card[]): Box {
  const pinned = new Map<number, Card[]>();
  const columns = new Map<number, Card[]>();
  function register(groups: Map<number, Card[]>, x: number, card: Card) {
    if (!groups.has(x)) groups.set(x, []);
    groups.get(x)!.push(card);
  }
  for (const card of cards) {
    const positions = card.event.positions;
    const id = card.step?.id ?? "@root";
    if (!positions || !Object.hasOwn(positions, id)) {
      register(columns, card.x, card);
      continue;
    }
    const { x, y } = positions[id];
    card.x = x;
    card.y = y;
    for (let gx = Math.floor(x / column) * column; gx <= x + width + 18; gx += column) {
      if (gx + width + 18 >= x) register(pinned, gx, card);
    }
  }
  for (const [x, stack] of columns) {
    const obstacles = pinned.get(x);
    if (!obstacles) continue;
    obstacles.sort((a, b) => a.y - b.y);
    let index = 0,
      next = -Infinity;
    for (const card of stack.sort((a, b) => a.y - b.y)) {
      card.y = Math.max(card.y, next);
      while (index < obstacles.length && obstacles[index].y < card.y + card.height + 8) {
        const obstacle = obstacles[index++];
        if (obstacle.y + obstacle.height + 8 > card.y) card.y = obstacle.y + obstacle.height + gap;
      }
      next = card.y + card.height + gap;
    }
  }
  let x = Infinity,
    y = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const card of cards) {
    x = Math.min(x, card.x);
    y = Math.min(y, card.y);
    right = Math.max(right, card.x + width);
    bottom = Math.max(bottom, card.y + card.height);
  }
  return cards.length
    ? { x, y, width: right - x, height: bottom - y }
    : { x: 0, y: 0, width, height };
}

// The ordered step tree is authoritative. A normal output continues the current list;
// each branch output owns a separate child list, never an implicit goto.
export function diagram(events: Script[], scene: string) {
  const cards: Card[] = [];
  const edges: Edge[] = [];
  const nodes = new Map<string, Card>();
  const watches = new Map<string, Script[]>();
  const codes = new Map<string, string>();
  const local = events.filter((event, i) => {
    codes.set(event.id, `E${String(i + 1).padStart(2, "0")}`);
    return event.home === scene;
  });
  for (const event of local) {
    if (event.binding?.kind !== "watch") continue;
    const key = variableKey(event.binding.condition);
    if (!watches.has(key)) watches.set(key, []);
    watches.get(key)!.push(event);
  }

  function arrange(event: Script, x: number, y: number): number {
    let number = 0;
    function makeCard(x: number, y: number, step?: Step): Card {
      const key = keyOf({ eventId: event.id, stepId: step?.id });
      const card: Card = {
        x,
        y,
        key,
        event,
        step,
        code: codes.get(event.id)!,
        number: number++,
        height,
        outputs: [
          {
            offset: height / 2,
            connected: false,
            target: step ? { eventId: event.id, after: step.id } : { eventId: event.id },
          },
        ],
      };
      cards.push(card);
      nodes.set(key, card);
      return card;
    }

    function lane(source: Card, port: Port, steps: Step[], y: number) {
      // Reserve enough space below the *whole* row before placing its nested lanes.
      let bottom =
        y +
        height +
        gap +
        branchHeight * Math.max(0, ...steps.map((step) => branches(step).length));
      let from = source;
      for (const step of steps) {
        const to = makeCard(from.x + column, y, step);
        port.connected = true;
        edges.push({ from, to, port });
        for (const branch of branches(step)) {
          const child = {
            branch,
            target: { eventId: event.id, branchId: branch.id },
            offset: to.height + branchHeight / 2,
            connected: false,
          };
          to.outputs.push(child);
          to.height += branchHeight;
          if (branch.steps.length) bottom = lane(to, child, branch.steps, bottom);
        }
        from = to;
        port = to.outputs[0];
      }
      return bottom;
    }

    const root = makeCard(x, y);
    const bottom = lane(root, root.outputs[0], event.steps, y);
    const last = event.steps.at(-1);
    // A terminal variable assignment and its listener read naturally left to right.
    // Already placed listeners (including a self-watch) still get a dashed signal.
    if (last?.kind === "variable" && !event.steps.some((step) => step.kind === "condition")) {
      const listener = watches
        .get(variableKey(last))
        ?.find((e) => !nodes.has(keyOf({ eventId: e.id })));
      if (listener) return arrange(listener, x + column * (event.steps.length + 1), y);
    }
    return bottom;
  }

  let top = 0;
  for (const event of [...local.filter((e) => e.binding?.kind !== "watch"), ...local]) {
    if (!nodes.has(keyOf({ eventId: event.id }))) top = arrange(event, 0, top);
  }
  const bounds = placeCards(cards);
  return { cards, nodes, edges, bounds, watches };
}

export type Diagram = ReturnType<typeof diagram>;

// Only materialise signals near the viewport. An assignment can wake many listeners;
// expanding that cross-product for an entire large book would dwarf the step tree.
export function visibleEdges(graph: Diagram, visible: Set<Card>): Edge[] {
  const edges = graph.edges.filter((edge) => visible.has(edge.from) || visible.has(edge.to));
  const incoming = new Map<string, Card[]>();
  for (const root of visible) {
    if (root.step || root.event.binding?.kind !== "watch") continue;
    const key = variableKey(root.event.binding.condition);
    if (!incoming.has(key)) incoming.set(key, []);
    incoming.get(key)!.push(root);
  }
  for (const from of graph.cards) {
    if (from.step?.kind !== "variable") continue;
    const key = variableKey(from.step);
    if (visible.has(from)) {
      for (const event of graph.watches.get(key) ?? []) {
        edges.push({ from, to: graph.nodes.get(keyOf({ eventId: event.id }))! });
      }
    } else {
      for (const to of incoming.get(key) ?? []) edges.push({ from, to });
    }
  }
  return edges;
}

export function moveCard(card: Card, point: Point): Script {
  const coordinate = (n: number) => Math.round(Math.max(-1_000_000, Math.min(n, 1_000_000)));
  const position = { x: coordinate(point.x), y: coordinate(point.y) };
  return {
    ...card.event,
    positions: { ...card.event.positions, [card.step?.id ?? "@root"]: position },
  };
}
