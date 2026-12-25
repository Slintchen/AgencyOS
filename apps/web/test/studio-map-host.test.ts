import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { eventSample, eventSheets } from "../src/platform/tactical-map/events/samples/index.ts";
import { emptyScene } from "../src/platform/tactical-map/model.ts";
import { makeRoom, serializeProject } from "../src/platform/tactical-map/scenes.ts";

test("Studio map exchange uses only session bytes and the original design", async (t) => {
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
  let broken = false;
  let width = 64;
  const storage: PropertyKey[] = [];
  const forbidden = new Proxy(
    {},
    {
      get(_, key) {
        storage.push(key);
        throw Error("unexpected access");
      },
    },
  );
  for (const [name, value] of Object.entries({
    location: { search: "?demo=events" },
    window: { devicePixelRatio: 1 },
    document: { createElement: () => ({ getContext: () => ({}) }) },
    localStorage: forbidden,
    indexedDB: forbidden,
    caches: forbidden,
    Image: class {
      naturalWidth = width;
      naturalHeight = 32;
      async decode() {
        if (broken) throw Error("decode");
      }
    },
    FileReader: class {
      result = "";
      onload?: () => void;
      async readAsDataURL(blob: Blob) {
        this.result = `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`;
        this.onload?.();
      }
    },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const load = (name: string) => vite.ssrLoadModule("/src/platform/tactical-map/" + name);
  const { openMapSource, readMapSource, packMapSource, parseStudioMap, removedSheet, parseMap } =
    (await load("projectFile.ts")) as typeof import("../src/platform/tactical-map/projectFile.ts");
  const { memoryBackgrounds } = (await load(
    "mapSession.ts",
  )) as typeof import("../src/platform/tactical-map/mapSession.ts");
  const id = crypto.randomUUID();
  const url = eventSheets()[0].url;
  const project = eventSample();
  const bg = {
    id,
    width: 64,
    height: 32,
    pitch: 16.5,
    pitchY: 15.5,
    offsetX: -1.25,
    offsetY: 3,
    zoom: 1.2,
  };
  for (const room of project.rooms.slice(0, 2)) room.history.scene.background = bg;
  const source = {
    format: "agencyos.map.v1" as const,
    ...serializeProject(project),
    sheets: [...eventSheets(), removedSheet],
    images: { [id]: url },
  };
  const file = (value: unknown) => new File([JSON.stringify(value)], "map.agency-map.json");
  const before = JSON.parse(JSON.stringify(source));
  await t.test(
    "the shared board starts from the supplied session, not a local or demo draft",
    async () => {
      const { MapEditor } = (await load(
        "MapEditor.tsx",
      )) as typeof import("../src/platform/tactical-map/MapEditor.tsx");
      const { Files } = (await load(
        "MapDialogs.tsx",
      )) as typeof import("../src/platform/tactical-map/MapDialogs.tsx");
      const initial = await openMapSource(source);
      initial.project.rooms[0].history.scene.name = "剧本专用地图";
      const html = renderToStaticMarkup(
        createElement(MapEditor, {
          embedded: true,
          session: {
            initial,
            backgrounds: memoryBackgrounds(initial.images),
            busy: true,
            actions: (design) => {
              assert.equal(design.project, initial.project);
              return createElement(Files, {
                ...design,
                close() {},
                install() {},
                unreadable: false,
              });
            },
          },
        }),
      );
      assert.match(html, /剧本专用地图/);
      assert.match(html, /inert=""/);
      assert.match(html, /导出完整工程/);
      assert.doesNotMatch(html, /本机已保存|示例独立保存|云同步|打开我的本地草稿/);
    },
  );
  await t.test(
    "shared originals, event-only sprites, deleted slots and private notes round trip",
    async () => {
      const data = await openMapSource(source);
      assert.equal(data.images.size, 1);
      const [first, second] = data.project.rooms;
      const local = first.history.scene.background!.id;
      assert.notEqual(local, id);
      assert.equal(second.history.scene.background!.id, local);
      const pool = memoryBackgrounds(data.images);
      first.hidden.rugs = true;
      first.run = emptyScene("本次试跑", 2, 2);
      const packed = await packMapSource(data.project, data.sheets, pool.readBlob);
      assert.deepEqual(packed, JSON.parse(JSON.stringify(before).replaceAll(id, local)));
      assert.deepEqual(await readMapSource(file(source)), before);
      const standalone = await parseMap(file(packed));
      assert.deepEqual(standalone.project.book, project.book);
      first.history.scene.ground[0] = 999;
      assert.deepEqual(JSON.parse(JSON.stringify(source)), before);
      assert.deepEqual(packed, JSON.parse(JSON.stringify(before).replaceAll(id, local)));
    },
  );
  await t.test(
    "replacing, deleting or losing an image never consults the independent library",
    async () => {
      const data = await parseStudioMap(file(source));
      const first = memoryBackgrounds(data.images),
        second = memoryBackgrounds(data.images);
      const [local] = data.images.keys();
      await first.removeBackground(local);
      await assert.rejects(packMapSource(data.project, data.sheets, first.readBlob), /缺少底图/);
      await first.storeBackground(local, data.images.get(local)!.blob);
      assert.equal((await first.readBackground(local)).naturalWidth, 64);
      first.replace(new Map());
      await assert.rejects(first.readBlob(local));
      assert.equal((await second.readBackground(local)).naturalHeight, 32);
    },
  );
  await t.test(
    "strict import rejects live fields, decoder errors, and mismatched image dimensions",
    async () => {
      const live = structuredClone(source);
      live.scenes[0].scene.fog = [];
      await assert.rejects(readMapSource(file(live)));
      await assert.rejects(parseStudioMap(file(live)));
      broken = true;
      await assert.rejects(readMapSource(file(source)), /PNG 解码失败/);
      broken = false;
      width = 32;
      await assert.rejects(openMapSource(source), /图集尺寸/);
      const room = makeRoom({ ...emptyScene("底图", 5, 3), background: bg }, "one");
      const single = {
        ...source,
        ...serializeProject({ active: room.id, rooms: [room] }),
        book: undefined,
        sheets: [],
      };
      await assert.rejects(readMapSource(file(single)), /底图尺寸/);
      width = 64;
    },
  );
  await t.test("portal destinations are relative to the target canvas origin", async () => {
    const one = makeRoom(emptyScene("门", 4, 4), "one");
    const two = makeRoom({ ...emptyScene("目的地", 4, 4), origin: { x: 1, y: 0 } }, "two");
    one.history.scene.portals = [
      { x: 0, y: 0, kind: "door", name: "门", target: two.id, to: { x: -1, y: 0 } },
    ];
    const design = { active: one.id, rooms: [one, two] };
    const migrated = await packMapSource(design, [], memoryBackgrounds(new Map()).readBlob);
    assert.deepEqual((await openMapSource(migrated)).project, design);
  });
  assert.deepEqual(storage, []);
});
