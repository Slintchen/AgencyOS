import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { createServer } from "vite";
import { eventSample, eventSheets } from "../src/platform/tactical-map/events/samples/index.ts";
import {
  simulate,
  startSimulation,
  type Command,
  type Simulation,
} from "../src/platform/tactical-map/events/simulator/index.ts";
import { walkSteps } from "../src/platform/tactical-map/events/tree.ts";
import { validateBook } from "../src/platform/tactical-map/events/validation/index.ts";
import { sheetStride } from "../src/platform/tactical-map/model.ts";
import { activeRoom } from "../src/platform/tactical-map/scenes.ts";

test("each demo opens an editable west corridor with one trigger across all five lanes", () => {
  const project = eventSample();
  const map = activeRoom(project).history.scene;
  assert.equal(map.name, "旧旅馆 · 西侧长廊");
  assert.deepEqual([map.width, map.height], [25, 9]);
  const corridor = project.book!.events.filter((event) => event.home === project.active);
  assert.deepEqual(
    corridor.map((event) => event.title),
    ["长廊中线", "吊灯坠落", "守夜人"],
  );
  assert.deepEqual(
    corridor[0].triggers.map((t) => t.type === "enter_zone" && [t.x, t.y, t.radius]),
    [
      [12, 2, 0],
      [12, 3, 0],
      [12, 4, 0],
      [12, 5, 0],
      [12, 6, 0],
    ],
  );
  corridor[0].triggers.splice(0);
  map.pawns.splice(0);
  const opened = eventSample();
  assert.equal(opened.book!.events[0].triggers.length, 5);
  assert.equal(activeRoom(opened).history.scene.pawns.length, 2);
});

test("the sample covers all five triggers and eight state actions without placeholder module calls", () => {
  const project = eventSample();
  const { events, variables } = project.book!;
  assert.deepEqual(validateBook(project.book!, project), []);
  const triggers = events.flatMap((e) => e.triggers);
  const steps = events.flatMap((e) => walkSteps(e.steps));
  const branches = steps.flatMap((step) =>
    step.kind === "condition" ? [...step.branches, ...(step.else ? [step.else] : [])] : [],
  );
  const pawns = project.rooms.flatMap((r) => r.history.scene.pawns);
  const ids = [
    ...project.rooms,
    ...pawns,
    ...variables,
    ...events,
    ...triggers,
    ...steps,
    ...branches,
  ].map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(
    new Set(triggers.map((t) => t.type)),
    new Set(["manual", "enter_scene", "teleport", "enter_zone", "round"]),
  );
  assert.deepEqual(
    new Set(steps.flatMap((step) => (step.kind === "tactical_action" ? [step.action.op] : []))),
    new Set(["move", "manage", "portal", "transfer", "face", "emotion", "cell", "weather"]),
  );
  assert.equal(
    steps.some((step) => step.kind === "action"),
    false,
  );
});

test("?demo=events isolates the draft and exports a portable project with its two prop tiles", async (t) => {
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
  const key = "agencyos:tactical-map:local:v1";
  const store = new Map([
    [key, "original"],
    [key + ":demo", "other demo"],
  ]);
  // Only the browser APIs are stubbed; importPng still reads the actual PNG header.
  for (const [name, value] of Object.entries({
    location: { search: "?demo=events" },
    document: { createElement: () => ({ getContext: () => ({}) }) },
    localStorage: {
      getItem: (id: string) => store.get(id),
      setItem: (id: string, v: string) => store.set(id, v),
    },
    Image: class {
      async decode() {}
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
  const { loadDraft, saveDraft, sample } = (await load(
    "sheets.ts",
  )) as typeof import("../src/platform/tactical-map/sheets.ts");
  const { exportMap, parseMap } = (await load(
    "projectFile.ts",
  )) as typeof import("../src/platform/tactical-map/projectFile.ts");
  const draft = loadDraft();
  assert.deepEqual(draft.project, eventSample());
  assert.deepEqual(draft.sheets, [sample, ...eventSheets()]);
  draft.project.book!.events[0].title = "改名后保存";
  assert.equal(saveDraft(draft.project, draft.sheets), true);
  assert.deepEqual(loadDraft(), draft);
  assert.equal(store.get(key), "original");
  assert.equal(store.get(key + ":demo"), "other demo");
  const exported = await exportMap(draft.project, draft.sheets);
  const { project, sheets } = await parseMap(new File([exported], "events.agency-map.json"));
  assert.deepEqual({ project, sheets }, draft);
  assert.deepEqual(
    validateBook(project.book!, project, (tile) => {
      const sheet = sheets[Math.floor((tile - 1) / sheetStride)];
      return !!sheet && (tile - 1) % sheetStride < sheet.columns * sheet.rows;
    }),
    [],
  );
});

function start() {
  const project = eventSample();
  return startSimulation(project, project.book!, 0);
}

function play(state: Simulation, ...commands: Command[]) {
  const next = commands.reduce(
    (s, command) => simulate(s, command, s.active?.waitUntil ?? 0),
    state,
  );
  assert.deepEqual(
    next.log.filter((item) => item.status === "error"),
    [],
  );
  return next;
}

function scene(state: Simulation, id = state.project.active) {
  return state.project.rooms.find((r) => r.id === id)!.run!;
}

function checkDraft(state: Simulation) {
  assert.deepEqual(
    state.project.rooms.map((r) => r.history),
    eventSample().rooms.map((r) => r.history),
  );
}

test("the guard opens the door even on skip; crossing the line drops a lamp without changing the draft", () => {
  const talking = play(
    start(),
    { type: "move", id: "hero", to: { x: 6, y: 4 } },
    { type: "interact", id: "hero" },
  );
  assert.equal(talking.active?.step?.kind, "presentation");
  assert.equal(scene(talking).props[124], 39);
  const open = play(talking, { type: "skip" });
  assert.equal(scene(open).props[124], 0);
  assert.equal(open.values["/met_watcher"], true);
  const crossed = play(open, { type: "cross", id: "hero" });
  assert.equal(crossed.values["corridor/crossed"], true);
  assert.equal(scene(crossed).props[116], 4097);
  assert.equal(activeRoom(crossed.project).history.scene.props[116], 0);
});

test("the jail arrival locks the scene, knocks the investigator down and brings the guard into view", () => {
  const initial = start();
  assert.equal(initial.values["cell/hero_actions"], 1);
  const arrival = play(
    initial,
    { type: "scene", scene: "cell" },
    { type: "manual", eventId: "enter-cell" },
  );
  assert.ok(arrival.locked && arrival.active?.visible);
  assert.equal(scene(arrival).pawns.find((p) => p.id === "hero")?.down, true);
  const finished = play(arrival, { type: "skip" });
  assert.equal(finished.locked, false);
  assert.equal(finished.values["cell/hero_actions"], 0);
  const reset = startSimulation(finished.project, finished.book, 0);
  assert.equal(reset.values["cell/hero_actions"], 1);
  const guard = scene(finished).pawns.find((p) => p.id === "guard")!;
  assert.deepEqual([guard.hidden, guard.x, guard.y, guard.facing], [false, 7, 4, 1]);
  checkDraft(finished);
});

const openStudy: Command = { type: "manual", eventId: "enter-study" };

function checkCrime(state: Simulation, id: string) {
  const map = scene(state, id);
  assert.equal(map.pawns.find((p) => p.id === "victim")?.down, true);
  assert.equal(map.props[7 * map.width + 9], 4098);
  assert.equal(map.props[6 * map.width + 10], 4098);
  assert.equal(scene(state, "escape").pawns[0].id, "suspect");
  assert.equal(state.values["/case_happened"], true);
  checkDraft(state);
}

test("witnesses entering on round 19 lock the branch before a skip or a round change", () => {
  const witness = play(
    start(),
    { type: "scene", scene: "study" },
    { type: "round", round: 19 },
    openStudy,
  );
  assert.ok(witness.locked && witness.active?.visible);
  const skipped = play(witness, { type: "round", round: 20 }, { type: "skip" });
  checkCrime(skipped, "study");
  assert.equal(skipped.locked, false);
  assert.equal(scene(skipped, "aftermath").pawns.length, 0);

  let full = witness;
  while (full.active?.waitUntil !== undefined) full = play(full, { type: "tick" });
  assert.equal(full.active?.step?.kind, "presentation");
  const finished = play(full, { type: "advance" });
  checkCrime(finished, "study");
  assert.equal(finished.locked, false);
});

test("round 20 resolves the scene offstage; a late arrival sees only the aftermath", () => {
  const offstage = play(start(), { type: "round", round: 20 });
  checkCrime(offstage, "aftermath");
  assert.equal(offstage.project.active, "corridor");
  assert.equal(offstage.active, undefined);
  const late = play(offstage, { type: "scene", scene: "study" }, openStudy);
  assert.equal(late.project.active, "aftermath");
  assert.ok(late.locked && late.active?.visible);
  const finished = play(late, { type: "skip" });
  checkCrime(finished, "aftermath");
  const hero = scene(finished).pawns.find((p) => p.id === "hero")!;
  assert.deepEqual([hero.x, hero.y, hero.facing], [8, 6, 2]);
  assert.equal(
    finished.trace.some((t) => t.eventId === "witness"),
    false,
  );
  assert.equal(finished.locked, false);
});
