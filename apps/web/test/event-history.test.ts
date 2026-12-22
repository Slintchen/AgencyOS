import assert from "node:assert/strict";
import test from "node:test";
import { resizeScene } from "../src/platform/tactical-map/editor.ts";
import {
  deleteActiveRoom,
  record,
  startJournal,
  stepHistory,
  type Journal,
} from "../src/platform/tactical-map/events/history.ts";
import { emptyBook, type Book } from "../src/platform/tactical-map/events/types.ts";
import { validateBook } from "../src/platform/tactical-map/events/validation/index.ts";
import { emptyScene } from "../src/platform/tactical-map/model.ts";
import {
  activeRoom,
  makeRoom,
  restoreProject,
  serializeProject,
} from "../src/platform/tactical-map/scenes.ts";

function begin(book?: Book) {
  const rooms = ["a", "b"].map((id) => makeRoom(emptyScene(id, 12, 9), id));
  return startJournal({ active: "a", rooms, book });
}
function switchTo(j: Journal, active: string): Journal {
  return { ...j, project: { ...j.project, active } };
}
const scene = (j: Journal) => activeRoom(j.project).history.scene;
const undo = (j: Journal) => stepHistory(j, "undo");
const redo = (j: Journal) => stepHistory(j, "redo");

test("map and book undo follow edit order across rooms, including the first book edit", () => {
  const initial = begin();
  const first = record(initial, { ...scene(initial), name: "hall" });
  const written = record(switchTo(first, "b"), emptyBook);
  const last = record(written, { ...scene(written), name: "door" });
  const back = undo(switchTo(last, "a"));
  assert.equal(scene(back).name, "b");
  assert.equal(back.project.book, emptyBook);
  assert.equal(undo(back).project.book, undefined);
  assert.equal(scene(undo(undo(back))).name, "a");
  assert.deepEqual(redo(redo(redo(undo(undo(back))))), last);
  const fork = record(switchTo(back, "a"), { ...emptyBook, utcOffsetMinutes: 480 });
  assert.equal(redo(fork), fork);
  assert.equal(fork.project.rooms[1].history.future.length, 0);
});

test("resize rebases nested cross-room targets, witnesses and bindings as one map edit", () => {
  const point = { x: 1, y: 2 };
  const book: Book = {
    ...emptyBook,
    events: [
      {
        id: "gate",
        home: "a",
        title: "Gate",
        steps: [],
        triggers: [{ id: "open", type: "manual" }],
        audience: { kind: "host" },
        binding: { kind: "interact", range: 1, point },
      },
      {
        id: "cross",
        home: "b",
        title: "Cross",
        triggers: [{ id: "zone", type: "enter_zone", scene: "a", radius: 0, ...point }],
        audience: { kind: "witnesses", scene: "a", ...point },
        positions: { "@root": point },
        steps: [
          {
            id: "fork",
            kind: "condition",
            branches: [
              {
                id: "here",
                condition: { op: "players_in_scene", scene: "a" },
                steps: [
                  {
                    id: "wall",
                    kind: "tactical_action",
                    action: { op: "cell", scene: "a", kind: "wall", ...point },
                  },
                ],
              },
            ],
            else: {
              id: "away",
              steps: [
                {
                  id: "keep",
                  kind: "tactical_action",
                  action: { op: "cell", scene: "b", kind: "passage", ...point },
                },
              ],
            },
          },
        ],
      },
    ],
  };
  const original = begin(book);
  const resized = record(original, resizeScene(scene(original), 16, 11, 8));
  const [gate, cross] = resized.project.book!.events;
  const shifted = { x: 5, y: 4 };
  assert.deepEqual(gate.binding, { kind: "interact", range: 1, point: shifted });
  assert.deepEqual(cross.triggers[0], { ...book.events[1].triggers[0], ...shifted });
  assert.deepEqual(cross.audience, { ...book.events[1].audience, ...shifted });
  assert.deepEqual(cross.positions, { "@root": point });
  const fork = cross.steps[0];
  assert.ok(fork.kind === "condition");
  assert.deepEqual(fork.branches[0].steps[0], {
    id: "wall",
    kind: "tactical_action",
    action: { op: "cell", scene: "a", kind: "wall", ...shifted },
  });
  assert.deepEqual(fork.else?.steps[0], {
    id: "keep",
    kind: "tactical_action",
    action: { op: "cell", scene: "b", kind: "passage", ...point },
  });
  assert.equal(undo(resized).project.book, book);
  assert.deepEqual(redo(undo(resized)), resized);
  const cropped = record(resized, resizeScene(scene(resized), 8, 8, 8));
  const restored = restoreProject(JSON.parse(JSON.stringify(serializeProject(cropped.project))));
  const issues = validateBook(restored.book!, restored);
  assert.ok(issues.some((issue) => issue.stepId === "wall"));
  assert.ok(issues.some((issue) => issue.eventId === "gate"));
  assert.deepEqual(validateBook(resized.project.book!, resized.project), []);
});

test("removing a room keeps unrelated undo and redo without resurrecting old references", () => {
  const initial = begin();
  const linked = record(initial, {
    ...emptyBook,
    variables: [
      {
        id: "at_b",
        name: "flag",
        scope: "scene",
        scene: "b",
        type: "boolean",
        initialValue: false,
      },
    ],
  });
  const protectedRoom = switchTo(linked, "b");
  assert.equal(deleteActiveRoom(protectedRoom), protectedRoom);
  const clean = record(protectedRoom, emptyBook);
  const renamed = record(switchTo(clean, "a"), { ...scene(initial), name: "hall" });
  const offset = record(switchTo(renamed, "b"), { ...emptyBook, utcOffsetMinutes: -120 });
  const deleted = deleteActiveRoom(undo(offset));
  assert.equal(scene(deleted).name, "hall");
  assert.equal(redo(deleted).project.book?.utcOffsetMinutes, -120);
  const oldest = undo(deleted);
  assert.equal(scene(oldest).name, "a");
  assert.equal(undo(oldest), oldest);
  assert.deepEqual(oldest.project.book, emptyBook);
  const discarded = deleteActiveRoom(switchTo(undo(linked), "b"));
  assert.equal(redo(discarded), discarded);
});

test("the 60-edit limit releases unreachable native history entries in other rooms", () => {
  const initial = begin();
  const edited = record(initial, { ...scene(initial), name: "retained" });
  let journal = switchTo(edited, "b");
  for (let i = 1; i <= 60; i++) journal = record(journal, { ...emptyBook, utcOffsetMinutes: i });
  assert.equal(journal.past.length, 60);
  assert.equal(journal.project.rooms[0].history.past.length, 0);
  for (let i = 0; i < 60; i++) journal = undo(journal);
  assert.equal(undo(journal), journal);
  assert.equal(journal.project.rooms[0].history.scene.name, "retained");
});
