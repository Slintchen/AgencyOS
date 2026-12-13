import test from "node:test";
import assert from "node:assert/strict";
import {
  decodeMini,
  miniPresets,
  miniRecipe,
  miniOptions,
} from "../src/platform/tactical-map/mini.ts";
import { oldInn } from "../src/platform/tactical-map/inn.ts";
import { movePawn } from "../src/platform/tactical-map/model.ts";
import {
  activeRoom,
  restoreProject,
  serializeProject,
} from "../src/platform/tactical-map/scenes.ts";

test("the original six mini presets and all eight part choices round-trip independently of LPC", () => {
  assert.equal(miniPresets.length, 6);
  assert.deepEqual(
    miniOptions.map((options) => options.length),
    [4, 4, 4, 4, 6, 10, 10, 10],
  );
  assert.equal(new Set(miniPresets.map(miniRecipe)).size, 6);
  for (const preset of miniPresets) assert.deepEqual(decodeMini(miniRecipe(preset)), preset);
  for (const bad of [
    "lpc1:0:0:0:0:0:0:0:0",
    "skeleton.png",
    "mini1:1:2",
    "mini1:0:0:0:0:6:0:0:0",
    "mini1:0:0:0:0:0:0:0:10",
    "mini1::0:0:0:0:0:0:0",
  ])
    assert.equal(decodeMini(bad), undefined);
});

test("Q and LPC pawns share a scene without losing their appearance or facing", () => {
  const scene = oldInn();
  scene.pawns[0].sprite = miniRecipe(miniPresets[3]);
  scene.pawns[1].sprite = "lpc1:female:bob:cardigan:pants:boots:1:1:6:0";
  const moved = movePawn(scene, "1", { x: 13, y: 8 }, "player", false);
  const project = restoreProject({ scene: moved });
  const restored = activeRoom(restoreProject(JSON.parse(JSON.stringify(serializeProject(project)))))
    .history.scene;
  assert.equal(restored.pawns[0].facing, 2);
  assert.deepEqual(decodeMini(restored.pawns[0].sprite), miniPresets[3]);
  assert.equal(restored.pawns[1].sprite, scene.pawns[1].sprite);
});
