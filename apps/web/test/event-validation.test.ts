import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { createServer } from "vite";
import { pawn } from "../src/platform/tactical-map/inn.ts";
import { emptyScene } from "../src/platform/tactical-map/model.ts";
import {
  addRoom,
  makeRoom,
  removeCurrent,
  restoreProject,
  serializeProject,
  type Project,
} from "../src/platform/tactical-map/scenes.ts";
import type {
  Action,
  Book,
  Condition,
  Script,
  Step,
} from "../src/platform/tactical-map/events/types.ts";
import {
  checkStepTree,
  parseBook,
  sceneInUse,
  validateBook,
} from "../src/platform/tactical-map/events/validation/index.ts";

const at = { x: 1, y: 2 };
function fixture(overrides?: Partial<Script>): Book {
  return {
    utcOffsetMinutes: 480,
    variables: [
      {
        id: "key",
        name: "钥匙",
        scope: "scene",
        scene: "inn",
        type: "boolean",
        initialValue: false,
      },
      { id: "key", name: "钥匙", scope: "global", type: "int", initialValue: 0 },
    ],
    events: [
      {
        id: "find",
        home: "inn",
        title: "寻找钥匙",
        once: false,
        audience: { kind: "witnesses", scene: "inn", ...at },
        triggers: [{ id: "start", type: "manual" }],
        binding: { kind: "interact", point: at, pawnId: "host", range: 1.5 },
        steps: [{ id: "line", kind: "presentation", text: "桌上放着一封信。" }],
        ...overrides,
      },
    ],
  };
}
function project(book?: Book): Project {
  const inn = emptyScene("旧旅馆", 8, 6);
  inn.pawns = [pawn("host", "店主", 1, 1, 2)];
  const hall = emptyScene("长廊", 9, 7);
  hall.pawns = [pawn("host", "门卫", 1, 1, 2), pawn("fox", "狐狸", 2, 2, 2)];
  return { active: "inn", rooms: [makeRoom(inn, "inn"), makeRoom(hall, "hall")], book };
}
function actions(...actions: Action[]): Step[] {
  return actions.map((action, i) => ({ id: `a${i}`, kind: "tactical_action", action }));
}
const byRound: Condition = { op: "compare", variable: "round", comparator: "gte", value: 2 };
function branch(steps: Step[], condition: Condition = byRound): Step {
  return {
    id: "check",
    kind: "condition",
    branches: [{ id: "yes", condition, steps }],
    else: { id: "no", steps: [] },
  };
}

test("legacy projects stay unchanged; partial event drafts survive scene operations and JSON", () => {
  const legacy = restoreProject({ scene: emptyScene("旧图", 8, 6) });
  assert.equal(Object.hasOwn(serializeProject(legacy), "book"), false);
  const book = fixture({
    title: "",
    triggers: [],
    binding: { kind: "interact", point: { ...at, x: -4 }, range: 1 },
    positions: { "@root": { x: -3.5, y: 21.5 }, line: at },
    steps: [{ id: "line", kind: "presentation", text: "" }],
  });
  const next = addRoom(project(book), emptyScene("花园", 6, 6), "garden");
  assert.equal(next.book, book);
  assert.equal(removeCurrent(next).book, book);
  const saved = serializeProject(next);
  const copy = restoreProject(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(copy.book, book);
  assert.throws(() => restoreProject({ ...saved, book: fixture({ home: "lost" }) }), /所属场景/);
  assert.deepEqual(
    validateBook(copy.book!, copy).map((issue) => issue.path),
    [
      "events[0].title",
      "events[0].triggers",
      "events[0].binding",
      "events[0].binding.point.x",
      "events[0].steps[0].text",
    ],
  );
});

test("deletion protects nested scene and unique pawn references, not unrelated copies", () => {
  const own = fixture({ steps: actions({ op: "manage", id: "host", hidden: true }) });
  const p = project(own);
  assert.equal(removeCurrent(p), p);
  assert.equal(sceneInUse(own, "hall", p), false);
  assert.deepEqual(
    validateBook(
      fixture({
        binding: { kind: "interact", point: { ...at, x: -10 }, pawnId: "host", range: 1 },
      }),
      p,
    ),
    [],
  );
  const nested = fixture({
    steps: [branch([], { op: "not", condition: { op: "players_in_scene", scene: "hall" } })],
  });
  assert.equal(sceneInUse(nested, "hall"), true);
  const used = fixture({ steps: [branch(actions({ op: "face", id: "fox", facing: 3 }))] });
  const active = { ...p, active: "hall", book: used };
  assert.equal(removeCurrent(active), active);
  const copy = addRoom(p, structuredClone(p.rooms[1].history.scene), "copy");
  assert.deepEqual(validateBook(own, copy), []);
  assert.match(validateBook(used, copy)[0].message, /同编号/);
  assert.deepEqual(
    validateBook(
      fixture({ steps: actions({ op: "move", id: "fox", scene: "hall", ...at }) }),
      copy,
    ),
    [],
  );
});

test("import rejects malformed shapes, duplicate editor identities and unbounded structures", () => {
  const book = fixture();
  for (const invalid of [
    null,
    [],
    {},
    { ...book, utcOffsetMinutes: Infinity },
    { ...book, utcOffsetMinutes: 1e200 },
    { ...book, events: [...book.events, ...book.events] },
    { ...book, variables: [...book.variables, ...book.variables] },
    fixture({ id: "a/b" }),
    fixture({ positions: { line: { x: 1_000_001, y: 0 } } }),
    fixture({ positions: { line: { x: 0, y: NaN } } }),
    fixture({ triggers: [{ id: "line", type: "manual" }] }),
    fixture({ steps: [{ id: "bad", kind: "action", action: "x", payload: { bad: Infinity } }] }),
    fixture({ steps: [branch([{ id: "yes", kind: "wait", durationMs: 50 }])] }),
    fixture({ steps: actions({ op: "move", id: "host", scene: "inn", x: 1, y: Infinity }) }),
    { ...book, events: [{ ...book.events[0], steps: [{ id: "x", kind: "missing" }] }] },
    { ...book, events: [{ ...book.events[0], binding: { kind: "interact", point: at } }] },
    {
      ...book,
      events: [{ ...book.events[0], triggers: [{ id: "x", type: "manual", extra: "x" }] }],
    },
    { ...book, events: Array(129).fill(book.events[0]) },
    { ...book, variables: Array(257).fill(book.variables[0]) },
  ])
    assert.throws(() => parseBook(invalid), /事件工程/);

  const recursive: Record<string, unknown> = {};
  recursive.self = recursive;
  assert.throws(
    () =>
      parseBook(
        fixture({ steps: [{ id: "a", kind: "action", action: "ok", payload: recursive }] }),
      ),
    /模块参数/,
  );
  let nested: Condition = byRound;
  for (let i = 0; i < 8; i++) nested = { op: "not", condition: nested };
  assert.doesNotThrow(() => parseBook(fixture({ steps: [branch([], nested)] })));
  assert.throws(
    () => parseBook(fixture({ steps: [branch([], { op: "not", condition: nested })] })),
    /8 层/,
  );
  const pages = (n: number): Step[] =>
    Array.from({ length: n }, (_, i) => ({ id: `p${i}`, kind: "wait", durationMs: 100 }));
  assert.throws(() => checkStepTree(fixture({ steps: pages(65) }).events[0]), /64 步/);
  const branches = Array.from({ length: 4 }, (_, i) => ({
    id: `b${i}`,
    condition: byRound,
    steps: pages(64).map((s) => ({ ...s, id: `${i}_${s.id}` })),
  }));
  const many = fixture({ steps: [{ kind: "condition", id: "if", branches }] });
  assert.throws(() => parseBook(many), /256 步/);
  branches[3].steps.pop();
  assert.doesNotThrow(() => parseBook(many));
});

test("valid EVT-01 books round-trip reserved keys and all action types without resolving runtime state", () => {
  const book = fixture({
    positions: { ["__proto__"]: at },
    triggers: [
      { id: "m", type: "manual" },
      { id: "r", type: "round", round: 100_000 },
      { id: "t", type: "teleport" },
      { id: "s", type: "enter_scene", scene: "hall" },
      { id: "z", type: "enter_zone", scene: "inn", ...at, radius: 64 },
    ],
    binding: {
      kind: "watch",
      condition: { op: "compare", variable: "current_time", comparator: "gte", value: "12:00" },
    },
    steps: [
      ...actions(
        { op: "cell", scene: "hall", ...at, kind: "spawn" },
        { op: "manage", id: "host", hidden: true, controller: null, override: false },
        { op: "move", scene: "inn", ...at, id: "host", speed: 0.25 },
        { op: "portal", id: "host" },
        { op: "face", id: "host", facing: 3 },
        { op: "emotion", id: "host", icon: "?", jump: true },
        { op: "weather", scene: "inn", weather: "rain", effect: "thunder", durationMs: 50 },
        { op: "transfer", scene: "hall", group: "入口", ids: ["host"] },
      ),
      branch([
        { id: "inc", kind: "variable", variable: "key", operation: { type: "add", amount: -1 } },
      ]),
      {
        id: "__proto__",
        kind: "action",
        action: "module:key",
        payload: { ["__proto__"]: [true, null] },
      },
    ],
  });
  const copy = parseBook(JSON.parse(JSON.stringify(book)));
  assert.deepEqual(copy, book);
  assert.deepEqual(validateBook(copy, project()), []);
});

test("variable types, scope, built-ins and nested diagnostics identify their owning step", () => {
  const book = fixture({
    steps: [
      branch(
        [
          { id: "inc", kind: "variable", variable: "key", operation: { type: "add", amount: 0.3 } },
          {
            id: "bool",
            kind: "variable",
            variable: "key",
            scene: "inn",
            operation: { type: "set", value: 1 },
          },
          { id: "time", kind: "variable", variable: "round", operation: { type: "toggle" } },
        ],
        {
          op: "all",
          conditions: [
            { op: "compare", variable: "key", scene: "inn", comparator: "gt", value: true },
            { op: "compare", variable: "key", scene: "hall", comparator: "eq", value: true },
            { op: "compare", variable: "current_time", comparator: "eq", value: 10 },
          ],
        },
      ),
    ],
  });
  book.variables.push(
    { id: "temp", name: "浮点", type: "float", scope: "global", initialValue: 1e40 },
    { id: "round", name: "只读", type: "int", scope: "global", initialValue: 1 },
    { id: "desc", name: "钥匙", type: "string", scope: "global", initialValue: "x".repeat(4001) },
  );
  book.utcOffsetMinutes = 841;
  const issues = validateBook(parseBook(book), project());
  assert.deepEqual(
    issues.filter((i) => !i.eventId).map((i) => i.path),
    [
      "variables[2].initialValue",
      "variables[3].id",
      "variables[4].name",
      "variables[4].initialValue",
      "utcOffsetMinutes",
    ],
  );
  const event = issues.filter((i) => i.eventId === "find");
  assert.deepEqual(
    event.map((i) => i.stepId),
    ["check", "check", "check", "inc", "bool", "time"],
  );
  assert.equal(event[0].path, "events[0].steps[0].branches[0].condition.conditions[0].comparator");
  assert.equal(event[4].path, "events[0].steps[0].branches[0].steps[1].operation.value");
});

test("invalid board parameters and references are editable but block rehearsal", () => {
  const book = fixture({
    audience: { kind: "scene", scene: "lost" },
    binding: { kind: "interact", point: at, range: -1, pawnId: "fox" },
    steps: actions(
      { op: "move", scene: "inn", id: "host", x: -0.5, y: 3.5, speed: 5 },
      { op: "cell", scene: "inn", x: 8, y: 4, kind: "private" },
      { op: "cell", scene: "inn", ...at, kind: "prop", tile: 12 },
      { op: "transfer", ids: ["lost", "lost"], scene: "hall", group: "不存在" },
      { op: "weather", scene: "inn", weather: "fog", effect: "fade", durationMs: 5001 },
    ),
  });
  const p = project();
  const inspect = () => validateBook(parseBook(book), p, () => false);
  assert.deepEqual(
    inspect()
      .filter((i) => i.stepId === "a0")
      .map((i) => i.path.split(".").pop()),
    ["x", "y", "speed"],
  );
  p.rooms[0].free = true;
  const issues = inspect();
  assert.equal(issues.filter((i) => i.stepId === "a0").length, 1);
  assert.ok(issues.some((i) => i.stepId === "a2" && i.path.endsWith(".tile")));
  assert.ok(issues.some((i) => i.stepId === "a3" && i.path.endsWith(".group")));
  assert.ok(issues.some((i) => i.stepId === "a3" && i.message.includes("重复")));
  assert.ok(issues.some((i) => i.path.endsWith(".pawnId")));
});

test("real map files and local drafts retain events; a broken import cannot replace a good draft", async (t) => {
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
  const store = new Map<string, string>();
  for (const [name, value] of Object.entries({
    location: { search: "" },
    document: { createElement: () => ({ getContext: () => ({}) }) },
    localStorage: {
      getItem: (key: string) => store.get(key),
      setItem: (key: string, value: string) => store.set(key, value),
    },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const { saveDraft, loadDraft, sample } = (await vite.ssrLoadModule(
    "/src/platform/tactical-map/sheets.ts",
  )) as typeof import("../src/platform/tactical-map/sheets.ts");
  const { exportMap, parseMap } = (await vite.ssrLoadModule(
    "/src/platform/tactical-map/projectFile.ts",
  )) as typeof import("../src/platform/tactical-map/projectFile.ts");
  const book = fixture({
    title: "",
    steps: [branch(actions({ op: "manage", id: "host", hidden: true }))],
  });
  const p = project(book);
  assert.equal(saveDraft(p, [sample]), true);
  assert.deepEqual(loadDraft().project.book, book);
  const saved = await exportMap(p, [sample]);
  const file = new File([saved], "inn.agency-map.json");
  assert.deepEqual((await parseMap(file)).project.book, book);
  const raw = JSON.parse(await file.text());
  raw.book = fixture({ positions: { line: { x: NaN, y: 0 } } });
  await assert.rejects(parseMap(new File([JSON.stringify(raw)], file.name)), /事件工程/);
  assert.equal(saveDraft(project(raw.book), [sample]), false);
  assert.deepEqual(loadDraft().project.book, book);
  store.set([...store.keys()][0], JSON.stringify(raw));
  assert.equal(loadDraft().unreadable, true);
});
