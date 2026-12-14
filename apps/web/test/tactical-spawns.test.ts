import test from "node:test";
import assert from "node:assert/strict";
import {
  byColor,
  placeSpawn,
  sceneSpawnColors,
  spawnColorBook,
  spawnGroups,
  spawnPalette,
} from "../src/platform/tactical-map/spawnGroups.ts";

const spawns = [
  { x: 1, y: 1, group: "入口" },
  { x: 2, y: 1, group: "后门" },
  { x: 3, y: 1, group: "入口" },
];

test("rally point groups are listed in first-seen order with counts", () => {
  assert.deepEqual(spawnGroups(spawns), [
    { name: "入口", count: 2 },
    { name: "后门", count: 1 },
  ]);
  // A group with no points yet is the current choice and goes last.
  assert.deepEqual(spawnGroups(spawns, "侧门").at(-1), { name: "侧门", count: 0 });
  assert.equal(spawnGroups(spawns, "后门").length, 2);
  assert.deepEqual(spawnGroups(undefined, "入口"), [{ name: "入口", count: 0 }]);
});

test("placing a rally point adds, regroups in place or removes", () => {
  assert.deepEqual(placeSpawn(spawns, { x: 4, y: 2 }, "后门", false)?.at(-1), {
    x: 4,
    y: 2,
    group: "后门",
  });
  assert.deepEqual(placeSpawn(spawns, { x: 1, y: 1 }, "后门", false), [
    { x: 1, y: 1, group: "后门" },
    spawns[1],
    spawns[2],
  ]);
  assert.equal(placeSpawn(spawns, { x: 1, y: 1 }, "入口", false), null);
  assert.deepEqual(placeSpawn(spawns, { x: 2, y: 1 }, "入口", true), [spawns[0], spawns[2]]);
  assert.equal(placeSpawn(spawns, { x: 9, y: 9 }, "入口", true), null);
  assert.deepEqual(placeSpawn(undefined, { x: 0, y: 0 }, "入口", false), [
    { x: 0, y: 0, group: "入口" },
  ]);
});

test("group colours stay put while points move, and survive renames and undo", () => {
  const colors = spawnColorBook();
  const names = (list: Parameters<typeof spawnGroups>[0], pending?: string) =>
    spawnGroups(list, pending).map((g) => g.name);
  const first = colors(names(spawns, "侧门"));
  assert.deepEqual(
    [...first],
    [
      ["入口", spawnPalette[0]],
      ["后门", spawnPalette[1]],
      ["侧门", spawnPalette[2]],
    ],
  );
  // Moving 入口's first point to 后门 puts 后门 first in the list, but no colour changes.
  const moved = placeSpawn(spawns, { x: 1, y: 1 }, "后门", false)!;
  assert.deepEqual(names(moved), ["后门", "入口"]);
  const after = colors(names(moved, "侧门"));
  for (const [name, color] of after) assert.equal(color, first.get(name));
  assert.deepEqual([...after.keys()], ["入口", "后门", "侧门"]);
  // A renamed group takes over the colour its old name had.
  const renamed = moved.map((p) => (p.group === "后门" ? { ...p, group: "北门" } : p));
  assert.equal(colors(names(renamed, "侧门")).get("北门"), first.get("后门"));
  // Deleting 入口 frees its colour; undo brings it back with the same one.
  colors(
    names(
      renamed.filter((p) => p.group !== "入口"),
      "侧门",
    ),
  );
  assert.equal(colors(names(renamed, "侧门")).get("入口"), first.get("入口"));
});

test("each scene keeps its own group colours, in the editor and the table room", () => {
  const colors = sceneSpawnColors();
  const hall = [...colors("hall", spawns)];
  assert.deepEqual(hall, [
    ["入口", spawnPalette[0]],
    ["后门", spawnPalette[1]],
  ]);
  // Another scene starts from the first colour, as it does when opened afresh.
  assert.deepEqual(
    [...colors("yard", [{ x: 0, y: 0, group: "后门" }])],
    [["后门", spawnPalette[0]]],
  );
  // The server regroups a point by moving it to the end of the list, so 后门 now comes
  // first. Neither group changes colour, and the groups stay in colour order.
  const regrouped = [spawns[1], spawns[2], { ...spawns[0], group: "后门" }];
  assert.deepEqual(spawnGroups(regrouped)[0].name, "后门");
  const after = colors("hall", regrouped);
  assert.deepEqual([...after], hall);
  assert.deepEqual(
    byColor(spawnGroups(regrouped), after).map((g) => g.name),
    ["入口", "后门"],
  );
  // The editor's group with no points yet takes the next colour.
  assert.equal(colors("hall", spawns, "侧门").get("侧门"), spawnPalette[2]);
});
