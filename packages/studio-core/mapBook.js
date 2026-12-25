export const validId = (id, max = 64) =>
  typeof id === "string" && id.length <= max && /^[a-zA-Z0-9_:-]+$/.test(id);
export function fail(path, message) {
  throw Error(`事件工程 ${path}：${message}`);
}
// All IDs below the event root share one namespace, including the else chains.
// Array indices are diagnostic paths only; the editor follows stable step IDs.
export function walkTree(event, root, report, visit) {
  const seen = new Set();
  let count = 0;
  function identify(id, path, stepId) {
    if (!validId(id)) report(path, "编号须为 1–64 位英文、数字、下划线、冒号或短横线", stepId);
    if (seen.has(id)) report(path, "同一事件内的触发器、分支和步骤编号不能重复", stepId);
    seen.add(id);
  }
  event.triggers.forEach((trigger, i) => identify(trigger.id, `${root}.triggers[${i}].id`));
  function expression(item, path, stepId, depth) {
    if (depth > 8) return report(path, "条件表达式最多嵌套 8 层", stepId);
    if (item.op === "all" || item.op === "any") {
      if (!item.conditions.length || item.conditions.length > 16)
        report(`${path}.conditions`, "请设置 1–16 个子条件", stepId);
      item.conditions.forEach((child, i) =>
        expression(child, `${path}.conditions[${i}]`, stepId, depth + 1),
      );
    } else if (item.op === "not")
      expression(item.condition, `${path}.condition`, stepId, depth + 1);
    else visit?.condition?.(item, path, stepId);
  }
  function walk(steps, path, depth, parent) {
    if (depth > 8) return report(path, "条件分支最多嵌套 8 层", parent);
    if (steps.length > 64) report(path, "每条步骤链最多 64 步", parent);
    steps.forEach((step, i) => {
      const at = `${path}[${i}]`;
      if (++count === 257) report(at, "单个事件所有分支合计最多 256 步", step.id);
      identify(step.id, `${at}.id`, step.id);
      visit?.step(step, at);
      if (step.kind !== "condition") return;
      if (!step.branches.length || step.branches.length > 16)
        report(`${at}.branches`, "请设置 1–16 个条件分支", step.id);
      step.branches.forEach((branch, j) => {
        const branchPath = `${at}.branches[${j}]`;
        identify(branch.id, `${branchPath}.id`, step.id);
        expression(branch.condition, `${branchPath}.condition`, step.id, 0);
        walk(branch.steps, `${branchPath}.steps`, depth + 1, step.id);
      });
      if (step.else) {
        identify(step.else.id, `${at}.else.id`, step.id);
        walk(step.else.steps, `${at}.else.steps`, depth + 1, step.id);
      }
    });
  }
  walk(event.steps, `${root}.steps`, 0);
}
export function checkStepTree(event) {
  walkTree(event, "event", fail);
}
function record(value, path) {
  if (typeof value !== "object" || !value || Array.isArray(value)) fail(path, "需要对象");
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) fail(path, "需要普通对象");
  return value;
}
const object = (fields) => {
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
const choice = (tag, cases) => {
  const variants = new Map(
    Object.entries(cases).map(([key, fields]) => [key, object({ ...fields, [tag]: text })]),
  );
  return (value, path) => {
    const type = record(value, path)[tag];
    const check = typeof type === "string" && variants.get(type);
    if (!check) fail(`${path}.${tag}`, "未知类型");
    check(value, path);
  };
};
const list = (check, max) => (value, path) => {
  if (!Array.isArray(value) || value.length > max) fail(path, `应为不超过 ${max} 项的列表`);
  for (let i = 0; i < value.length; i++) check(value[i], `${path}[${i}]`);
};
const optional = (check) => (value, path) => {
  if (value !== undefined) check(value, path);
};
const nullable = (check) => (value, path) => {
  if (value !== null) check(value, path);
};
const oneOf =
  (...options) =>
  (value, path) => {
    if (typeof value !== "string" || !options.includes(value)) fail(path, "不支持此选项");
  };
const text = (value, path) => {
  if (typeof value !== "string" || value.length > 16_384) fail(path, "需要不超过 16,384 字的文本");
};
const number = (value, path) => {
  if (!Number.isFinite(value)) fail(path, "需要有限数值");
};
const bool = (value, path) => {
  if (typeof value !== "boolean") fail(path, "需要布尔值");
};
const scalar = (value, path) => {
  if (typeof value === "string") text(value, path);
  else if (typeof value !== "boolean") number(value, path);
};
// Module payloads are inert JSON, not additional editor nodes. Bound their own depth,
// width and total size before JSON.stringify can encounter an unexpected recursion.
export const payload = (value, path) => {
  record(value, path);
  let remaining = 4_096;
  let characters = 65_536;
  function visit(item, depth) {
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
const positions = (value, path) => {
  const entries = Object.entries(record(value, path));
  if (entries.length > 257) fail(path, "节点布局过多");
  const coordinate = (n, at) => {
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
// Sharing restricts actions, not unfinished references or rehearsal-only bindings.
const portableVisitor = {
  step(step, path) {
    if (step.kind === "action") fail(path, "共享地图不支持通用模块动作及模块参数");
    if (step.kind !== "tactical_action") return;
    const action = step.action;
    if (action.op === "manage" && action.controller !== undefined)
      fail(`${path}.action.controller`, "不能预设本桌控制者，请改用玩家占位");
    if (action.op === "cell" && (action.kind === "private" || action.user !== undefined))
      fail(`${path}.action`, "不能为固定玩家指定私有格");
  },
};

// Keep incomplete text, references and coordinates editable. Structural errors, on the
// other hand, must never reach the graph, the simulator or a replacement local draft.
export function parseBook(raw, portable = false) {
  // Limits apply while descending through untrusted input, not after walking it.
  let remaining = 100_000;
  let stepCount = 0;
  function recursive(check) {
    let depth = 0;
    return (value, path) => {
      if (--remaining < 0) fail(path, "事件工程过于复杂");
      if (depth++ > 8) fail(path, "最多嵌套 8 层");
      check(value, path);
      depth--;
    };
  }
  const child = (v, p) => condition(v, p);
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
  const book = raw;
  // A finite but enormous time-zone value can still make the editor's Date invalid.
  if (Math.abs(book.utcOffsetMinutes) > 1_000_000) fail("utcOffsetMinutes", "时差超出安全范围");
  const ids = new Set();
  book.events.forEach((event, i) => {
    const path = `events[${i}]`;
    if (!validId(event.id) || ids.has(event.id)) fail(`${path}.id`, "事件编号无效或重复");
    ids.add(event.id);
    walkTree(event, path, fail, portable ? portableVisitor : undefined);
  });
  const keys = new Set();
  book.variables.forEach((item, i) => {
    const key = `${item.scope === "scene" ? item.scene : ""}/${item.id}`;
    if (!validId(item.id) || keys.has(key)) fail(`variables[${i}].id`, "变量编号无效或重复");
    keys.add(key);
  });
  return book;
}
