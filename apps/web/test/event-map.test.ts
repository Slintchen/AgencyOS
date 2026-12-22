import assert from "node:assert/strict";
import test from "node:test";
import { bounds } from "../src/platform/tactical-map/editor.ts";
import { pawn } from "../src/platform/tactical-map/inn.ts";
import { emptyScene } from "../src/platform/tactical-map/model.ts";
import { makeRoom } from "../src/platform/tactical-map/scenes.ts";
import {
  emptyBook,
  type Book,
  type Editor,
  type Script,
} from "../src/platform/tactical-map/events/types.ts";
import {
  bindArea,
  bindPawn,
  createEvent,
  eraseCells,
  eventsAt,
  paintCells,
  resolveBindings,
  singleCell,
} from "../src/platform/tactical-map/events/map/bindings.ts";
import { mapMarkers } from "../src/platform/tactical-map/events/map/markers.ts";

function fixture() {
  const map = emptyScene("长廊", 16, 9);
  map.pawns = [pawn("watcher", "守卫", 1, 6, 3)];
  const project = {
    active: "hall",
    rooms: [makeRoom(map, "hall"), makeRoom(emptyScene("牢房", 9, 9), "cell")],
  };
  const event: Script = {
    id: "cross",
    title: "踏入",
    home: "hall",
    triggers: [],
    audience: { kind: "host" },
    steps: [{ kind: "wait", id: "pause", durationMs: 500 }],
    positions: { pause: { x: 8, y: 80 } },
  };
  const book: Book = { ...emptyBook, events: [event] };
  return { event, project, book, map };
}

test("a reverse drag creates one radius-zero trigger per cell and repainting is idempotent", () => {
  const { event, project } = fixture();
  const box = bounds({ x: 3, y: 2 }, { x: 1, y: 1 });
  const painted = paintCells(event, project, box);
  assert.deepEqual(
    painted.triggers.map((t) => t.type === "enter_zone" && [t.x, t.y]),
    [
      [1, 1],
      [2, 1],
      [3, 1],
      [1, 2],
      [2, 2],
      [3, 2],
    ],
  );
  assert.ok(
    painted.triggers.every((t) => t.type === "enter_zone" && t.radius === 0 && t.scene === "hall"),
  );
  assert.equal(new Set(painted.triggers.map((t) => t.id)).size, 6);
  assert.equal(paintCells(painted, project, box), painted);
  assert.equal(event.triggers.length, 0);
  assert.throws(() => paintCells(event, project, singleCell({ x: 16, y: 0 })), /地图内/);
});

test("the 32 trigger cap is atomic across overlapping strokes and other trigger types", () => {
  const { event, project } = fixture();
  const filled = paintCells(event, project, { x: 0, y: 0, width: 16, height: 2 });
  assert.equal(filled.triggers.length, 32);
  assert.throws(() => paintCells(filled, project, { x: 0, y: 1, width: 2, height: 2 }), /32/);
  assert.equal(filled.triggers.length, 32);
  const mixed: Script = {
    ...filled,
    triggers: [...filled.triggers.slice(1), { id: "other", type: "round", round: 2 }],
  };
  assert.throws(() => paintCells(mixed, project, singleCell({ x: 0, y: 0 })), /32/);
});

test("replacing a binding asks once and leaves the old chain, layout and unselected cells intact", () => {
  const { event, project, book, map } = fixture();
  const box = { x: 1, y: 1, width: 2, height: 1 };
  const three = paintCells(event, project, { ...box, width: 3 });
  book.events = [three];
  const second = paintCells({ ...event, id: "second" }, project, box);
  let asked = 0;
  assert.equal(
    resolveBindings(book, second, project, (message) => {
      asked++;
      assert.match(message, /2 个/);
      return false;
    }),
    undefined,
  );
  assert.equal(asked, 1);
  assert.deepEqual(book.events, [three]);
  const next = resolveBindings(book, second, project, () => true)!;
  assert.deepEqual(next.events[0].triggers, three.triggers.slice(2));
  assert.equal(next.events[0].steps, event.steps);
  assert.equal(next.events[0].positions, event.positions);
  assert.deepEqual(eventsAt(next, "hall", map, box), [second]);
  assert.deepEqual(eventsAt(next, "cell", map, box), []);
  const erased = eraseCells(next, project, box);
  assert.equal(erased.events[0], next.events[0]);
  assert.deepEqual(erased.events[1].triggers, [{ id: second.triggers[0].id, type: "manual" }]);
  assert.equal(eraseCells(erased, project, box), erased);
});

test("interaction hit testing, markers and erasure follow pawn id, never the stale saved point", () => {
  const { project, book, map, event } = fixture();
  const point = { x: 6, y: 3 };
  const interaction = paintCells(
    {
      ...event,
      binding: { kind: "interact", range: 2, point },
      triggers: [{ type: "manual", id: "click" }],
    },
    project,
    singleCell(point),
  );
  book.events = [interaction];
  assert.deepEqual(interaction.binding, { kind: "interact", range: 2, pawnId: "watcher", point });
  assert.throws(
    () => paintCells(interaction, project, { ...point, width: 2, height: 1 }),
    /一个格子/,
  );
  map.pawns[0].x++;
  const moved = { x: 7, y: 3 };
  assert.deepEqual(eventsAt(book, "hall", map, point), []);
  assert.deepEqual(eventsAt(book, "hall", map, moved), [interaction]);
  const editor = { book, project, markers: true, current: interaction } as Editor;
  assert.equal(mapMarkers(editor, map, false, true)[0].point.x, 7);
  assert.deepEqual(mapMarkers({ ...editor, markers: false }, map, false, true), []);
  assert.equal(eraseCells(book, project, singleCell(point)), book);
  const erased = eraseCells(book, project, singleCell(moved));
  assert.equal(erased.events[0].binding, undefined);
  assert.deepEqual(erased.events[0].triggers, interaction.triggers);
  map.pawns = [];
  assert.deepEqual(mapMarkers(editor, map, false, true), []);
});

test("area and pawn shortcuts reuse bindings; a watch is manual plus metadata scoped to the scene", () => {
  const { project, map } = fixture();
  map.pawns.unshift(pawn("bystander", "路人", 2, 6, 3));
  let selected = "";
  let entered = false;
  const editor = {
    book: {
      ...emptyBook,
      variables: [
        {
          id: "crossed",
          name: "过线",
          type: "boolean",
          scope: "scene",
          scene: "hall",
          initialValue: false,
        },
      ],
    },
    project,
    change(next: Book) {
      editor.book = next;
    },
    select({ eventId }: { eventId: string }) {
      selected = eventId;
    },
    setTool() {},
    enter() {
      entered = true;
    },
  } as Editor;
  const box = { x: 1, y: 2, width: 1, height: 3 };
  bindArea(editor, box);
  bindArea(editor, singleCell(box));
  assert.equal(selected, editor.book.events[0].id);
  bindPawn(editor, "watcher");
  bindPawn(editor, "watcher");
  assert.equal(editor.book.events[1].title, "守卫");
  assert.equal(entered, false);
  assert.equal(selected, editor.book.events[1].id);
  createEvent(editor, "watch");
  assert.equal(editor.book.events.length, 3);
  const watch = editor.book.events[2];
  assert.equal(watch.triggers[0].type, "manual");
  assert.deepEqual(watch.binding, {
    kind: "watch",
    condition: { op: "compare", scene: "hall", variable: "crossed", comparator: "eq", value: true },
  });
});
