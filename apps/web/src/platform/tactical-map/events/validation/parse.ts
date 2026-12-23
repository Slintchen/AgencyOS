import { variableKey, variableRef, type Book } from "../types";
import { fail, validId, walkTree } from "./tree";

// Keep incomplete text, references and coordinates editable. Structural errors, on the
// other hand, must never reach the graph, the simulator or a replacement local draft.
type Check = (value: unknown, path: string) => void;
type Fields = Record<string, Check>;
function record(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || !value || Array.isArray(value)) fail(path, "需要对象");
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) fail(path, "需要普通对象");
  return value as Record<string, unknown>;
}
const object = (fields: Fields): Check => {
  const entries = Object.entries(fields);
  return (value, path) => {
    const data = record(value, path);
    for (const key of Object.keys(data)) {
      if (!Object.hasOwn(fields, key)) fail(path, `未知字段 ${key.slice(0, 64)}`);
    }
    for (const [key, check] of entries)
      check(Object.hasOwn(data, key) ? data[key] : undefined, `${path}.${key}`);
  };
};
const choice = (tag: string, cases: Record<string, Fields>): Check => {
  const variants = new Map(
    Object.entries(cases).map(
      ([key, fields]) => [key, object({ ...fields, [tag]: text })] as const,
    ),
  );
  return (value, path) => {
    const type = record(value, path)[tag];
    const check = typeof type === "string" && variants.get(type);
    if (!check) fail(`${path}.${tag}`, "未知类型");
    check(value, path);
  };
};
const list =
  (check: Check, max: number): Check =>
  (value, path) => {
    if (!Array.isArray(value) || value.length > max) fail(path, `应为不超过 ${max} 项的列表`);
    for (let i = 0; i < value.length; i++) check(value[i], `${path}[${i}]`);
  };
const optional =
  (check: Check): Check =>
  (value, path) => {
    if (value !== undefined) check(value, path);
  };
const nullable =
  (check: Check): Check =>
  (value, path) => {
    if (value !== null) check(value, path);
  };
const oneOf =
  (...options: string[]): Check =>
  (value, path) => {
    if (typeof value !== "string" || !options.includes(value)) fail(path, "不支持此选项");
  };
const text: Check = (value, path) => {
  if (typeof value !== "string" || value.length > 16_384) fail(path, "需要不超过 16,384 字的文本");
};
const number: Check = (value, path) => {
  if (!Number.isFinite(value)) fail(path, "需要有限数值");
};
const bool: Check = (value, path) => {
  if (typeof value !== "boolean") fail(path, "需要布尔值");
};
const scalar: Check = (value, path) => {
  if (typeof value === "string") text(value, path);
  else if (typeof value !== "boolean") number(value, path);
};

// Module payloads are inert JSON, not additional editor nodes. Bound their own depth,
// width and total size before JSON.stringify can encounter an unexpected recursion.
export const payload: Check = (value, path) => {
  record(value, path);
  let remaining = 4_096;
  let characters = 65_536;
  function visit(item: unknown, depth: number) {
    if (depth > 8 || --remaining < 0) fail(path, "模块参数过于复杂");
    if (typeof item === "string") characters -= item.length;
    if (characters < 0) fail(path, "模块参数过长");
    if (Array.isArray(item)) list((entry) => visit(entry, depth + 1), 256)(item, path);
    else if (item && typeof item === "object") {
      const data = record(item, path);
      const keys = Object.keys(data);
      if (keys.length > 256) fail(path, "模块参数对象最多 256 个字段");
      for (const key of keys) {
        text(key, path);
        characters -= key.length;
        visit(data[key], depth + 1);
      }
    } else if (item !== null) scalar(item, path);
  }
  visit(value, 0);
  if (JSON.stringify(value).length > 65_536) fail(path, "模块参数最多 65,536 字");
};

const point = { x: number, y: number };
const trigger = choice("type", {
  manual: { id: text },
  teleport: { id: text },
  enter_scene: { id: text, scene: text, ids: optional(list(text, 128)) },
  enter_zone: { id: text, scene: text, ...point, radius: number },
  round: { id: text, round: number },
});
const audience = choice("kind", {
  host: {},
  table: {},
  scene: { scene: text },
  faction: { scene: text, faction: text },
  witnesses: { scene: text, ...point },
});
const action = choice("op", {
  move: { id: text, scene: text, ...point, speed: optional(number) },
  manage: {
    id: text,
    controller: optional(nullable(text)),
    faction: optional(text),
    hidden: optional(bool),
    locked: optional(bool),
    override: optional(nullable(bool)),
    exhaust: optional(bool),
    remove: optional(bool),
  },
  portal: { id: text },
  transfer: { scene: text, group: text, ids: list(text, 128) },
  face: { id: text, facing: number },
  emotion: {
    id: text,
    jump: optional(bool),
    icon: oneOf(
      "",
      "!",
      "?",
      "spiral",
      "skull",
      "heart",
      "sleep",
      "anger",
      "music",
      "sweat",
      "dots",
    ),
  },
  cell: {
    scene: text,
    ...point,
    kind: oneOf(
      "hide",
      "reveal",
      "private",
      "wall",
      "passage",
      "light",
      "removeLight",
      "spawn",
      "removeSpawn",
      "prop",
    ),
    user: optional(text),
    group: optional(text),
    range: optional(number),
    tile: optional(number),
  },
  weather: {
    scene: text,
    durationMs: optional(number),
    weather: oneOf("clear", "rain", "snow", "fog", "storm", "dust", "leaves"),
    effect: oneOf("none", "flash", "thunder", "shake", "door", "steps", "glass", "fade"),
  },
});
const ref = { variable: text, scene: optional(text) };
const compare = { ...ref, comparator: oneOf("eq", "ne", "lt", "lte", "gt", "gte"), value: scalar };
const binding = choice("kind", {
  interact: { point: object(point), pawnId: optional(text), range: number },
  watch: { condition: object({ op: oneOf("compare"), ...compare }) },
});
const operation = choice("type", {
  set: { value: scalar },
  add: { amount: number },
  subtract: { amount: number },
  toggle: {},
});
const positions: Check = (value, path) => {
  const entries = Object.entries(record(value, path));
  if (entries.length > 257) fail(path, "节点布局过多");
  const coordinate: Check = (n, at) => {
    if (typeof n !== "number" || !(Math.abs(n) <= 1_000_000)) fail(at, "布局坐标超出范围");
  };
  const position = object({ x: coordinate, y: coordinate });
  for (const [id, pos] of entries) {
    if (id !== "@root" && !validId(id)) fail(path, "布局中的步骤编号无效");
    position(pos, `${path}.${id}`);
  }
};
const variable = {
  id: text,
  name: text,
  type: oneOf("int", "float", "double", "string", "boolean"),
  initialValue: scalar,
};

export function parseBook(raw: unknown): Book {
  // Limits apply while descending through untrusted input, not after walking it.
  let remaining = 100_000;
  let stepCount = 0;
  function recursive(check: Check): Check {
    let depth = 0;
    return (value, path) => {
      if (--remaining < 0) fail(path, "事件工程过于复杂");
      if (depth++ > 8) fail(path, "最多嵌套 8 层");
      check(value, path);
      depth--;
    };
  }
  const child: Check = (v, p) => condition(v, p);
  const condition = recursive(
    choice("op", {
      all: { conditions: list(child, 16) },
      any: { conditions: list(child, 16) },
      not: { condition: child },
      players_in_scene: { scene: text },
      compare,
    }),
  );
  const chain = {
    id: text,
    steps: list((v, p) => {
      if (++stepCount > 256) fail(p, "单个事件所有分支合计最多 256 步");
      step(v, p);
    }, 64),
  };
  const step = recursive(
    choice("kind", {
      presentation: { id: text, text },
      wait: { id: text, durationMs: number },
      action: { id: text, action: text, payload },
      tactical_action: { id: text, action },
      variable: { id: text, ...ref, operation },
      condition: {
        id: text,
        branches: list(object({ ...chain, condition }), 16),
        else: optional(object(chain)),
      },
    }),
  );
  const script = object({
    ...chain,
    title: text,
    secretNotes: optional(text),
    branchGroup: optional(text),
    lockMovement: optional(bool),
    audience,
    triggers: list(trigger, 32),
    home: text,
    binding: optional(binding),
    once: optional(bool),
    positions: optional(positions),
  });
  object({
    events: list((value, path) => {
      stepCount = 0;
      script(value, path);
    }, 128),
    variables: list(
      choice("scope", { global: variable, scene: { ...variable, scene: text } }),
      256,
    ),
    utcOffsetMinutes: number,
  })(raw, "book");

  // These are immutable editor identities. Repairable references are checked separately.
  const book = raw as Book;
  // A finite but enormous time-zone value can still make the editor's Date invalid.
  if (Math.abs(book.utcOffsetMinutes) > 1_000_000) fail("utcOffsetMinutes", "时差超出安全范围");
  const ids = new Set<string>();
  book.events.forEach((event, i) => {
    const path = `events[${i}]`;
    if (!validId(event.id) || ids.has(event.id)) fail(`${path}.id`, "事件编号无效或重复");
    ids.add(event.id);
    walkTree(event, path, fail);
  });
  const keys = new Set<string>();
  book.variables.forEach((item, i) => {
    const key = variableKey(variableRef(item));
    if (!validId(item.id) || keys.has(key)) fail(`variables[${i}].id`, "变量编号无效或重复");
    keys.add(key);
  });
  return book;
}
