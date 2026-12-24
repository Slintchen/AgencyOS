import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { createServer } from "vite";
import { gridLayout, imageRect, pixelDistance } from "../src/platform/tactical-map/background.ts";
import { calibrate, previewFrame, sourcePoint } from "../src/platform/tactical-map/calibration.ts";
import { emptyScene, maxSide } from "../src/platform/tactical-map/model.ts";
import { makeRoom, restoreProject, serializeProject } from "../src/platform/tactical-map/scenes.ts";
import { publication } from "../src/platform/tactical-map/publication.ts";

test("offset, non-square source grid aligns at both near and far intersections", () => {
  const bg = {
    id: "photo",
    width: 4950,
    height: 3450,
    pitch: 164.5,
    pitchY: 165.25,
    offsetX: 153,
    offsetY: 147.75,
    zoom: 1,
  };
  const rect = imageRect(bg, 48);
  for (const [i, j] of [
    [0, 0],
    [29, 20],
  ]) {
    assert.ok(
      Math.abs(rect.x + ((11.5 + 164.5 * i) * rect.width) / bg.width - (1 + i) * 48) < 1e-8,
    );
    assert.ok(
      Math.abs(rect.y + ((17.5 + 165.25 * j) * rect.height) / bg.height - (1 + j) * 48) < 1e-8,
    );
  }
});

test("diagonal calibration survives zoom, pan, reversed selection and partial edge tiles", () => {
  const size = { width: 4950, height: 3450 };
  const a = { x: 11.5, y: 17.5 };
  const b = { x: 11.5 + 29 * 164.5, y: 17.5 + 20 * 165.25 };
  const spans = { x: 29, y: 20 };
  const expected = { pitch: 164.5, pitchY: 165.25, offsetX: -11.5, offsetY: -17.5 };
  assert.deepEqual(calibrate(size, b, a, spans), expected);
  const bg = { ...size, ...expected, zoom: 1, id: "photo" };
  const grid = gridLayout(bg);
  assert.equal(grid.cols, 32);
  assert.equal(grid.rows, 22);
  assert.ok(grid.width + grid.x <= grid.cols && grid.height + grid.y <= grid.rows);
  const frame = previewFrame(grid, { width: 320, height: 220 }, 16, { x: 29, y: -37 });
  const first = sourcePoint(grid, frame, size, {
    x: frame.x + frame.cell,
    y: frame.y + frame.cell,
  });
  assert.deepEqual(calibrate(size, first, b, spans), expected);
  assert.equal(pixelDistance(bg, { x: 0, y: 0 }, spans), Math.hypot(29 * 164.5, 20 * 165.25));
  assert.equal(pixelDistance(undefined, { x: 0, y: 0 }, { x: 3, y: 4 }), 240);
});

test("invalid pitches, margins, samples and extra partial tiles cannot exceed map limits", () => {
  const size = { width: maxSide * 10, height: 200 };
  const bg = { ...size, pitch: 10, id: "photo", zoom: 1 };
  assert.equal(gridLayout({ ...bg, offsetX: -10 }).cols, maxSide);
  for (const patch of [
    { pitchY: 0 },
    { pitchY: null },
    { pitch: NaN },
    { pitchY: Infinity },
    { pitch: 8193 },
    { offsetX: -1 },
    { offsetX: 1 },
    { offsetY: 8193 },
    { offsetY: null },
    { offsetY: "20" },
    { zoom: 0 },
  ]) {
    assert.throws(
      () =>
        restoreProject({
          scene: { ...emptyScene("test", 1, 1), background: { ...bg, ...patch } as typeof bg },
        }),
      /偏移|格距|缩放|最多/,
    );
  }
  const point = { x: 5, y: 10 };
  assert.throws(() => calibrate(size, point, { x: 5, y: 125 }, point), /斜对角/);
  assert.throws(() => calibrate(size, point, { x: 120, y: 125 }, { x: 1.2, y: 4 }), /整数/);
  assert.throws(() => calibrate(size, point, { x: 120, y: 225 }, point), /图内/);
});

test("calibration survives draft, export and import; published slices match the resized board", async (t) => {
  const root = resolve(import.meta.dirname, "..");
  const vite = await createServer({
    root,
    configFile: resolve(root, "vite.config.ts"),
    appType: "custom",
    logLevel: "error",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  t.after(() => vite.close());
  const bg = {
    id: crypto.randomUUID(),
    width: 194,
    height: 120,
    pitch: 40.25,
    pitchY: 39.5,
    offsetX: -8.5,
    offsetY: 3,
    zoom: 1.15,
  };
  const calls: number[][] = [];
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const ctx = {
    clearRect() {},
    drawImage: (_image: unknown, ...args: number[]) => calls.push(args),
  };
  for (const [name, value] of Object.entries({
    location: { search: "" },
    document: { createElement: () => ({ getContext: () => ctx, toDataURL: () => png }) },
    caches: { match: async () => ({ blob: () => new Blob([]) }) },
    FileReader: class {
      result = png;
      onload?: () => void;
      readAsDataURL() {
        this.onload?.();
      }
    },
    Image: class {
      naturalWidth = bg.width;
      naturalHeight = bg.height;
      async decode() {}
    },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const { exportMap, parseMap } = (await vite.ssrLoadModule(
    "/src/platform/tactical-map/projectFile.ts",
  )) as typeof import("../src/platform/tactical-map/projectFile.ts");
  const { cols, rows } = gridLayout(bg);
  const origin = { x: 1, y: -1 };
  const scene = { ...emptyScene("Map", cols + 1, rows - 1), background: bg, origin };
  const room = makeRoom(scene, "one");
  const draft = restoreProject(
    JSON.parse(JSON.stringify(serializeProject({ active: room.id, rooms: [room] }))),
  );
  assert.deepEqual(draft.rooms[0].history.scene.background, bg);
  const file = new File([await exportMap(draft, [])], "sample.agency-map.json");
  const data = await parseMap(file);
  const opened = data.project.rooms[0].history.scene.background!;
  assert.notEqual(opened.id, bg.id);
  assert.deepEqual(opened, { ...bg, id: opened.id });
  const [sceneData] = await publication(data.project, data);
  assert.equal("background" in sceneData, false);
  assert.equal(sceneData.underlay?.length, scene.width * scene.height);
  const rect = imageRect(bg, 41, origin);
  assert.equal(calls.length, scene.width * scene.height);
  calls.forEach((call, i) =>
    assert.deepEqual(call, [
      rect.x - (i % scene.width) * 41,
      rect.y - Math.floor(i / scene.width) * 41,
      rect.width,
      rect.height,
    ]),
  );
  const raw = JSON.parse(await file.text());
  raw.scenes[0].scene.background.offsetX = "bad";
  await assert.rejects(parseMap(new File([JSON.stringify(raw)], file.name)), /偏移/);
});
