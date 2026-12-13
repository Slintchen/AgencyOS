import test from "node:test";
import assert from "node:assert/strict";
import { oldInn } from "../src/platform/tactical-map/inn.ts";
import {
  activeRoom,
  editRoom,
  updateRoom,
  addRoom,
  removeCurrent,
  restoreProject,
  serializeProject,
} from "../src/platform/tactical-map/scenes.ts";
import { emptyScene, paint, single } from "../src/platform/tactical-map/model.ts";

test("scene histories, layer locks and rehearsal states do not cross rooms", () => {
  const inn = oldInn();
  const start = restoreProject({ scene: inn });
  const first = updateRoom(start, "first", (r) => ({
    ...r,
    run: { ...inn, pawns: [] },
    locked: { props: true },
    hidden: { ground: true },
  }));
  const second = addRoom(first, emptyScene("cellar", 8, 8), "second");
  const point = { x: 1, y: 1 };
  const edited = editRoom(
    second,
    "second",
    paint(activeRoom(second).history.scene, "objects", "brush", single(17), point, point),
  );
  assert.equal(activeRoom(edited).history.scene.objects[9], 17);
  assert.equal(activeRoom(editRoom(edited, "second", "undo")).history.scene.objects[9], 0);
  assert.equal(edited.rooms[0].run?.pawns.length, 0);
  const restored = restoreProject(JSON.parse(JSON.stringify(serializeProject(edited))));
  assert.equal(restored.active, "second");
  assert.equal(activeRoom(restored).history.scene.objects[9], 17);
  assert.equal(restored.rooms[0].run, null);
  assert.deepEqual(restored.rooms[0].locked, { props: true });
  assert.deepEqual(restored.rooms[0].hidden, {});
  assert.deepEqual(restored.rooms[0].history.scene, inn);
  const last = removeCurrent(restored);
  assert.equal(last.active, "first");
  assert.equal(removeCurrent(last), last);
});

test("copying a scene creates a unique name and separate history", () => {
  const inn = oldInn();
  const project = addRoom(restoreProject({ scene: inn }), structuredClone(inn), "copy");
  assert.notEqual(activeRoom(project).history.scene.name, inn.name);
  assert.notEqual(activeRoom(project).history.scene.objects, inn.objects);
  assert.equal(activeRoom(project).history.past.length, 0);
});
