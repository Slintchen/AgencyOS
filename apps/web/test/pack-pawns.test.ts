import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { createServer } from "vite";
import {
  nativeSlots,
  pawnLook,
  readLayers,
  readManifest,
  readRecipe,
  recipeLimit,
  writeRecipe,
  type PackLook,
} from "../../../packages/character-pack-format/character-pack-format.js";
import { unpack } from "../src/platform/character-packs/archive.ts";
import { outfitOf, packLibrary, wornLayers } from "../src/platform/character-packs/sheet.ts";
import type { Project } from "../src/platform/tactical-map/scenes.ts";

// Pawns of a map in the team's own art: what a map keeps of them, and that it comes back.

const webRoot = resolve(import.meta.dirname, "..");
const official = resolve(webRoot, "../server/assets/character-packs/agencyos-64px");
const manifest = readManifest(readFileSync(resolve(official, "manifest.json")));
const paths = readdirSync(resolve(official, "parts")).flatMap((group) =>
  readdirSync(resolve(official, "parts", group)).map((file) => `parts/${group}/${file}`),
);
const detective = "pack1:agencyos-64px:标准:body1.top3.hair4.hat1:.2c5aa8.b04a5a...";
const look: PackLook = {
  pack: "agencyos-64px",
  group: "标准",
  parts: { hat: 1, hair: 4, top: 3, body: 1 },
  colors: [undefined, "#2c5aa8", "#B04A5A", undefined, undefined, undefined],
};

test("a look is one short text that reads back the same, whatever order it was made in", () => {
  assert.equal(writeRecipe(look), detective);
  assert.deepEqual(readRecipe(detective), {
    ...look,
    colors: [undefined, "#2c5aa8", "#b04a5a", undefined, undefined, undefined],
  });
  const plain = writeRecipe({ ...look, parts: { ...look.parts, hat: 0 }, colors: Array(6) });
  assert.equal(plain, "pack1:agencyos-64px:标准:body1.top3.hair4");
  assert.deepEqual(readRecipe(plain)?.colors, Array(6).fill(undefined));
  // Parts in another order are the same look, and are written back in the usual one.
  const shuffled = readRecipe("pack1:agencyos-64px:标准:hat1.body1.hair4.top3");
  assert.equal(writeRecipe(shuffled!), "pack1:agencyos-64px:标准:body1.top3.hair4.hat1");
});

test("anything else is not a recipe", () => {
  for (const bad of [
    undefined,
    null,
    7,
    "",
    "pack1:",
    "pack2:agencyos-64px:标准:body1",
    "pack1:agencyos-64px:标准", // no parts
    "pack1:agencyos-64px:标准:top3", // nobody to wear them
    "pack1:agencyos-64px:标准:body0",
    "pack1:agencyos-64px:标准:body01",
    "pack1:agencyos-64px:标准:body10000",
    "pack1:agencyos-64px:标准:body1.body2",
    "pack1:agencyos-64px:标准:body1.sword1",
    "pack1:agencyos-64px:标准:body1.constructor1",
    "pack1:agencyos-64px:标准:body1.",
    "pack1:agencyos-64px:标准:body1:",
    "pack1:agencyos-64px:标准:body1:ffffff",
    "pack1:agencyos-64px:标准:body1:fff.....",
    "pack1:agencyos-64px:标准:body1:FFFFFF.....",
    "pack1:agencyos-64px:标准:body1:.....:x",
    "pack1:agencyos-64px:标 准:body1",
    "pack1:agencyos-64px:标|准:body1",
    "pack1:AgencyOS:标准:body1",
    detective + "\n",
    "lpc1:female:bob:cardigan:pants:boots:1:1:6:0",
    "mini1:0:0:0:0:0:0:0:0",
  ])
    assert.equal(readRecipe(bad), undefined, String(bad));
  // A pack that a GM or a browser added may be gone tomorrow, so maps do not refer to one.
  const other = "pack1:my-pack:标准:body1";
  assert.equal(readRecipe(other)?.pack, "my-pack");
  assert.equal(pawnLook(other), undefined);
  assert.deepEqual(pawnLook(detective), readRecipe(detective));
});

test("every look of the built-in pack fits, and maps find the parts they were made with", () => {
  const groups = new Map<string, Map<string, number[]>>();
  for (const { group, type, file, mask, hat } of readLayers(manifest, paths)) {
    if (mask || hat) continue;
    const slots = groups.get(group) ?? new Map<string, number[]>();
    const slot = Object.keys(nativeSlots).find((name) => nativeSlots[name] === type)!;
    slots.set(slot, [...(slots.get(slot) ?? []), Number(/_p(\d+)\.png$/.exec(file)![1])]);
    groups.set(group, slots);
  }
  for (const [group, slots] of groups) {
    const parts = Object.fromEntries([...slots].map(([slot, n]) => [slot, Math.max(...n)]));
    const longest = writeRecipe({
      pack: manifest.id,
      group,
      parts,
      colors: Array(6).fill("#ffffff"),
    });
    assert.ok(longest, `The full outfit of ${group} does not fit into ${recipeLimit} characters`);
    assert.deepEqual(pawnLook(longest)?.parts, parts);
  }
  // Maps name these parts by number. New art gets new numbers: never take one away or reuse it.
  const used = { body: 1, top: 6, hair: 6, hat: 1, accessory: 1, glasses: 1, cloak: 1 };
  for (const [slot, count] of Object.entries(used))
    for (let n = 1; n <= count; n++)
      assert.ok(groups.get("标准")?.get(slot)?.includes(n), `Maps lost ${slot}${n}`);
});

test("a pawn is drawn from the parts its recipe names and opens in the generator as it is", () => {
  const files = new Map(paths.map((path) => [path, new File([], path)]));
  const layers = packLibrary({ manifest, files }).get("标准")!;
  const names = (recipe: string) =>
    wornLayers(layers, readRecipe(recipe)!.parts).map(({ type, file }) => [type, file.name]);
  assert.deepEqual(names(detective), [
    ["Body", "TV_Body_p1.png"],
    ["Clothing1", "TV_Clothing1_p3.png"],
    ["FrontHair1", "TV_FrontHair1_p4.png"],
    ["Hat", "TV_Hat_p1.png"],
  ]);
  // A part from a later version of the pack is left out, the rest is still drawn.
  assert.deepEqual(names("pack1:agencyos-64px:标准:body1.hat99"), [["Body", "TV_Body_p1.png"]]);
  const outfit = outfitOf(readRecipe(detective)!);
  assert.equal(outfit.group, "标准");
  // Named explicitly, or the generator would put its default clothes and hair on.
  assert.equal(Object.keys(outfit.picked).length, Object.keys(nativeSlots).length);
  assert.deepEqual(
    Object.entries(outfit.picked).filter(([, number]) => number),
    [
      ["Body", 1],
      ["Clothing1", 3],
      ["FrontHair1", 4],
      ["Hat", 1],
    ],
  );
  assert.deepEqual(outfit.tinted, [false, true, true, false, false, false]);
  assert.deepEqual(outfit.colors.slice(1, 3), ["#2c5aa8", "#b04a5a"]);
});

// The map's own modules find their art through Vite, so it loads them here as well.
const vite = await createServer({
  root: webRoot,
  configFile: resolve(webRoot, "vite.config.ts"),
  appType: "custom",
  logLevel: "error",
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
});
after(() => vite.close());
type MapFiles = typeof import("../src/platform/tactical-map/projectFile.ts");
type Publishing = typeof import("../src/platform/tactical-map/publication.ts");
type Costumes = typeof import("../src/platform/tactical-map/costume.ts");

test("project files and published scenes keep the looks of their pawns", async (t) => {
  const stubs = {
    location: { search: "" },
    document: { createElement: () => ({ getContext: () => ({}) }) },
  };
  for (const [name, value] of Object.entries(stubs))
    Object.defineProperty(globalThis, name, { value, configurable: true });
  t.after(() => Object.keys(stubs).forEach((name) => Reflect.deleteProperty(globalThis, name)));
  const load = (path: string) => vite.ssrLoadModule("/src/platform/tactical-map/" + path);
  const { exportMap, parseMap } = (await load("projectFile.ts")) as MapFiles;
  const { publication } = (await load("publication.ts")) as Publishing;
  const { isCustomSprite, styleOf } = (await load("costume.ts")) as Costumes;
  const { oldInn } = await import("../src/platform/tactical-map/inn.ts");
  const { restoreProject } = await import("../src/platform/tactical-map/scenes.ts");

  const looks = [
    detective,
    "lpc1:female:bob:cardigan:pants:boots:1:1:6:0",
    "mini1:0:0:0:0:0:0:0:0",
    undefined,
  ];
  assert.deepEqual(looks.map(styleOf), ["AgencyOS-64px", "LPC", "Q 版像素", undefined]);
  assert.deepEqual(looks.map(isCustomSprite), [true, true, true, false]);
  const scene = oldInn();
  scene.pawns = looks.map((sprite, i) => ({
    ...scene.pawns[0],
    id: `p${i}`,
    player: false,
    sprite,
  }));
  const reopen = async (project: Project) => {
    const file = await exportMap(project, []);
    return parseMap(new File([file], "旧旅馆.agency-map.json"));
  };
  const saved = await reopen(restoreProject({ scene }));
  const sprites = (pawns: { sprite?: string }[]) => pawns.map((pawn) => pawn.sprite);
  assert.deepEqual(sprites(saved.project.rooms[0].history.scene.pawns), looks);
  const [published] = await publication(saved.project, saved);
  assert.deepEqual(sprites(published.pawns), looks);
  for (const sprite of ["pack1:my-pack:标准:body1", "pack1:agencyos-64px:标准:top3"]) {
    const broken = { ...scene, pawns: [{ ...scene.pawns[0], sprite }] };
    await assert.rejects(reopen(restoreProject({ scene: broken })), /角色外观无效/);
  }
});

test("the web client hands out the built-in pack itself, the same art as the server's", async (t) => {
  const server = createHttpServer(vite.middlewares).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((done) => server.once("listening", done));
  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}/character-packs/agencyos-64px.zip`);
  assert.equal(response.status, 200);
  const pack = unpack(new Uint8Array(await response.arrayBuffer()));
  assert.deepEqual(pack.manifest, manifest);
  assert.deepEqual(pack.parts.map((part) => part.path).sort(), [...paths].sort());
  for (const { path, bytes } of pack.parts)
    assert.deepEqual(Buffer.from(bytes), readFileSync(resolve(official, path)), path);
});
