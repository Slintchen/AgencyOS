import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { createServer } from "vite";
import { eventSample, eventSheets } from "../src/platform/tactical-map/events/samples/index.ts";
import { blood } from "../src/platform/tactical-map/events/samples/props.ts";
import type { Script, Step } from "../src/platform/tactical-map/events/types.ts";
import { pawn } from "../src/platform/tactical-map/inn.ts";
import { emptyScene, sheetStride } from "../src/platform/tactical-map/model.ts";
import { makeRoom } from "../src/platform/tactical-map/scenes.ts";
import {
  isTacticalSetup,
  jailSetup,
  setupFromMap,
  setupIssues,
} from "../src/platform/tactical-map/setup/index.ts";
import { oriented } from "../src/platform/tactical-map/transform.ts";

function draft() {
  const hall = emptyScene("大厅", 4, 4);
  const yard = emptyScene("前庭", 4, 4);
  yard.origin = { x: 1, y: -1 };
  hall.portals = [{ name: "门", x: 1, y: 2, to: { x: 0, y: 1 }, target: "yard", kind: "door" }];
  hall.pawns = [pawn("player", "旅客", 0, 1, 1), pawn("innkeeper", "店主", 2, 3, 0)];
  const script: Script = {
    home: "hall",
    id: "wake",
    once: true,
    title: "开店",
    positions: { "@root": { x: 100, y: 150 } },
    audience: { kind: "host" },
    triggers: [{ id: "start", type: "manual" }],
    steps: [{ id: "speak", kind: "presentation", text: "天亮了。" }],
  };
  const rooms = [makeRoom(hall, "hall"), makeRoom(yard, "yard")];
  const book = { events: [script], variables: [], utcOffsetMinutes: 480 };
  return { project: { rooms, active: "hall", book }, sheets: [], images: new Map() };
}

test("built-in jail is portable and transfers the whole party before locking its witness audience", () => {
  const setup = jailSetup();
  assert.equal(isTacticalSetup(JSON.parse(JSON.stringify(setup))), true);
  assert.deepEqual(JSON.parse(JSON.stringify(setup)), setup);
  assert.deepEqual(setupIssues(setup), []);
  assert.deepEqual(
    setup.slots.map((p) => p.id),
    ["hero", "ally"],
  );
  const [enter, wake] = setup.events;
  assert.deepEqual(enter.triggers, [{ id: "send-to-cell", type: "manual" }]);
  assert.deepEqual(enter.audience, { kind: "host" });
  assert.deepEqual(enter.steps, [
    {
      id: "imprison",
      kind: "tactical_action",
      action: {
        op: "transfer",
        scene: "cell",
        group: "牢房内",
        ids: ["hero", "ally"],
      },
    },
  ]);
  assert.deepEqual(wake.triggers, [
    { id: "arrived", type: "enter_scene", scene: "cell", ids: ["hero", "ally"] },
  ]);
  assert.deepEqual(wake.audience, { kind: "witnesses", scene: "cell", x: 4, y: 4 });
  assert.ok(enter.lockMovement && wake.lockMovement);
  const order = wake.steps.map((step) =>
    step.kind === "tactical_action" ? step.action.op : step.kind,
  );
  assert.deepEqual(order, [
    "manage",
    "manage",
    "variable",
    "wait",
    "weather",
    "manage",
    "wait",
    "move",
    "wait",
    "face",
    "wait",
    "presentation",
  ]);
  for (const [i, id] of ["hero", "ally"].entries()) {
    const step = wake.steps[i];
    assert.ok(step.kind === "tactical_action");
    assert.deepEqual(step.action, { op: "manage", id, override: true, exhaust: true });
  }
  const room = setup.scenes[1];
  assert.equal(room.pawns![0].hidden, true);
  for (const y of [6, 5, 4]) assert.equal(room.blocked[room.width * y + 7], 0);
  room.spawns!.pop();
  assert.match(setupIssues(setup).join(), /落点不足/);
  assert.deepEqual(setupIssues(jailSetup()), []);
});

test("arrival filters accept only distinct player slots and keep unfiltered legacy triggers", async () => {
  const setup = jailSetup();
  const trigger = setup.events[1].triggers[0];
  assert.ok(trigger.type === "enter_scene");
  delete trigger.ids;
  assert.deepEqual(setupIssues(setup), []);
  for (const ids of [
    [],
    ["hero", "hero"],
    ["not a key"],
    Array.from({ length: 129 }, (_, i) => `p${i}`),
  ]) {
    trigger.ids = ids;
    assert.equal(isTacticalSetup(setup), false);
    assert.ok(setupIssues(setup).length);
  }
  for (const id of ["guard", "missing"]) {
    trigger.ids = [id];
    assert.match(setupIssues(setup).join(), /铁门后的脚步.*玩家/);
  }
  const data = draft();
  const script = data.project.book.events[0];
  script.triggers = [{ id: "arrive", type: "enter_scene", scene: "yard", ids: ["player"] }];
  assert.deepEqual((await setupFromMap(data)).events[0].triggers, script.triggers);
  data.project.rooms[0].history.scene.pawns[0].player = false;
  await assert.rejects(setupFromMap(data), /开店.*玩家/);
});

test("only design-time fields travel; original project and derived template do not share state", async () => {
  const data = draft();
  const room = data.project.rooms[0];
  room.run = emptyScene("试跑机密", 1, 1);
  const hall = room.history.scene;
  hall.pawns[0].owner = "private-player";
  Object.assign(hall.pawns[1], { owner: "private-npc", controller: "private-user", remaining: 2 });
  Object.assign(hall.portals![0].to, { annotation: "private-door" });
  hall.lights = [{ x: 1, y: 1, range: 3, angle: 360, facing: 0, on: true }];
  Object.assign(hall.lights[0], { owner: "private-light" });
  const before = structuredClone(data);
  const setup = await setupFromMap(data);
  assert.deepEqual(data, before);
  assert.deepEqual(JSON.parse(JSON.stringify(setup)), setup);
  assert.deepEqual(setup.slots, [{ id: "player", name: "旅客", scene: "hall", x: 1, y: 1 }]);
  assert.deepEqual(
    setup.scenes[0].pawns!.map((p) => p.id),
    ["innkeeper"],
  );
  assert.deepEqual(setup.scenes[0].portals![0].to, { x: 1, y: 0 });
  assert.doesNotMatch(
    JSON.stringify(setup),
    /private-|试跑机密|home|once|positions|remaining|owner|controller/,
  );
  setup.scenes[0].ground[1] = 1;
  setup.events[0].steps.pop();
  assert.deepEqual(data, before);
});

function nested(step: Step): Step {
  return {
    id: "if",
    kind: "condition",
    branches: [{ id: "yes", condition: { op: "players_in_scene", scene: "hall" }, steps: [] }],
    else: { id: "no", steps: [step] },
  };
}

test("unsupported rehearsal semantics and private actions are diagnosed, including in else branches", async () => {
  await assert.rejects(
    setupFromMap({ project: eventSample(), sheets: [], images: new Map() }),
    /吊灯坠落.*变量监听/,
  );
  const data = draft();
  const script = data.project.book.events[0];
  script.home = "deleted";
  await assert.rejects(setupFromMap(data), /所属场景不存在/);
  script.home = "hall";
  script.once = false;
  await assert.rejects(setupFromMap(data), /重复触发/);
  script.once = true;
  script.binding = { kind: "interact", point: { x: 0, y: 1 }, range: 1 };
  await assert.rejects(setupFromMap(data), /交互触发/);
  delete script.binding;
  const person = data.project.rooms[0].history.scene.pawns[0];
  person.hidden = true;
  await assert.rejects(setupFromMap(data), /玩家占位.*隐藏/);
  person.hidden = false;
  person.offset = { x: 0.2, y: 0 };
  await assert.rejects(setupFromMap(data), /整格/);
  delete person.offset;
  script.steps = [nested({ id: "send", kind: "action", action: "tell", payload: {} })];
  await assert.rejects(setupFromMap(data), /通用模块动作/);
  script.steps = [
    nested({
      id: "give",
      kind: "tactical_action",
      action: { op: "manage", id: "player", controller: "host" },
    }),
  ];
  await assert.rejects(setupFromMap(data), /控制者/);
  script.steps = [
    nested({
      id: "hide",
      kind: "tactical_action",
      action: { op: "cell", scene: "hall", kind: "private", x: 0, y: 0, user: "host" },
    }),
  ];
  await assert.rejects(setupFromMap(data), /私有格/);
});

test("setup shape rejects extra runtime fields, untrusted assets and malformed nested types", () => {
  const setup = jailSetup();
  assert.equal(isTacticalSetup({ ...setup, progress: {} }), false);
  for (const [obj, field, value] of [
    [setup.scenes[0], "background", { id: "local" }],
    [setup.scenes[0], "pictures", { 1: "data:image/png;base64,AAAA" }],
    [setup.scenes[1].pawns![0], "sprite", "https://example.invalid/pack"],
    [setup.slots[0], "owner", "seat"],
    [setup.events[0], "once", false],
    [setup.events[0].steps[0], "progress", true],
    [setup.variables[0], "initialValue", "1"],
  ] as const) {
    const original = Object.getOwnPropertyDescriptor(obj, field);
    Object.assign(obj, { [field]: value });
    assert.equal(isTacticalSetup(setup), false, field);
    if (original) Object.defineProperty(obj, field, original);
    else Reflect.deleteProperty(obj, field);
  }
  assert.equal(isTacticalSetup(setup), true);
});

test("issues include cross-scene references, occupied slots, blocked landings and invalid tiles", () => {
  const setup = jailSetup();
  setup.scenes[0].pawns![0].id = "hero";
  setup.slots[1].x = setup.slots[0].x;
  const cell = setup.scenes[1];
  cell.blocked[4 * cell.width + 4] = 1;
  cell.props[0] = oriented(10001 * sheetStride + 145, 3);
  setup.events[1].steps.push({
    id: "missing",
    kind: "tactical_action",
    action: { op: "portal", id: "gone" },
  });
  setup.variables = [];
  const issues = setupIssues(setup).join("；");
  for (const pattern of [/唯一/, /占用/, /落点不足/, /图块/, /存在且编号有效的棋子/, /变量/])
    assert.match(issues, pattern);
});

test("Vite loads the atlas registry; a rotated event prop is cut once in its target scene only", async (t) => {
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
  const calls: number[][] = [];
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const ctx = { drawImage: (_image: unknown, ...args: number[]) => calls.push(args) };
  for (const [name, value] of Object.entries({
    location: { search: "" },
    document: { createElement: () => ({ getContext: () => ctx, toDataURL: () => png }) },
    Image: class {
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
  const load = (name: string) => vite.ssrLoadModule("/src/platform/tactical-map/" + name);
  const { library } = (await load(
    "library.ts",
  )) as typeof import("../src/platform/tactical-map/library.ts");
  for (const entry of library.values()) assert.ok(entry.url, entry.name);
  const { exportMap, parseMap } = (await load(
    "projectFile.ts",
  )) as typeof import("../src/platform/tactical-map/projectFile.ts");
  const { project } = draft();
  const file = new File([await exportMap(project, [])], "hall.agency-map.json");
  const data = await parseMap(file);
  data.project.book!.events[0].steps = [
    nested({
      id: "prop",
      kind: "tactical_action",
      action: {
        op: "cell",
        kind: "prop",
        scene: "yard",
        x: 1,
        y: 1,
        tile: oriented(blood, 3),
      },
    }),
  ];
  await assert.rejects(setupFromMap(data), /自定义图块.*不存在/);
  data.sheets.push(...eventSheets());
  const setup = await setupFromMap(data);
  assert.deepEqual(calls, [[32, 0, 32, 32, 0, 0, 32, 32]]);
  assert.deepEqual(setup.scenes[0].pictures, {});
  assert.deepEqual(setup.scenes[1].pictures, { [blood]: png });
  assert.ok(!JSON.stringify(setup).includes(data.sheets[1].url));
  assert.deepEqual(setupIssues(setup), []);
});
