import assert from "node:assert/strict";
import test from "node:test";
import {
  emptyBook,
  variableRef,
  type Book,
  type Compare,
  type Variable,
} from "../src/platform/tactical-map/events/types.ts";
import {
  editVariable,
  variableUsages,
} from "../src/platform/tactical-map/events/variables/definitions.ts";
import {
  defaultValue,
  formatOffset,
  formatOffsetTime,
  parseOffset,
  validValue,
  variableType,
} from "../src/platform/tactical-map/events/variables/model.ts";

const local: Variable = {
  id: "flag",
  scope: "scene",
  scene: "hall",
  name: "已触发",
  type: "boolean",
  initialValue: false,
};
const global: Variable = {
  id: "flag",
  scope: "global",
  name: "已触发",
  type: "int",
  initialValue: 0,
};
const remote: Variable = { ...local, scene: "cellar" };
const check: Compare = { op: "compare", ...variableRef(local), comparator: "eq", value: true };
const book: Book = {
  ...emptyBook,
  variables: [global, remote, local],
  events: [
    {
      id: "lights",
      title: "灯光",
      home: "cellar",
      audience: { kind: "host" },
      triggers: [{ type: "manual", id: "start" }],
      binding: { kind: "watch", condition: check },
      steps: [
        {
          id: "if",
          kind: "condition",
          branches: [
            {
              id: "yes",
              condition: {
                op: "all",
                conditions: [
                  { op: "players_in_scene", scene: "cellar" },
                  { op: "not", condition: { op: "any", conditions: [check, check] } },
                ],
              },
              steps: [
                {
                  id: "subtract",
                  kind: "variable",
                  ...variableRef(global),
                  operation: { type: "subtract", amount: 1 },
                },
              ],
            },
          ],
          else: {
            id: "no",
            steps: [
              {
                id: "toggle",
                kind: "variable",
                ...variableRef(local),
                operation: { type: "toggle" },
              },
            ],
          },
        },
      ],
    },
  ],
};

test("variable usage links count nodes across scenes, including watches, compound conditions and else", () => {
  assert.deepEqual(variableUsages(book.events, variableRef(local)), [
    { eventId: "lights", label: "E01 灯光 · 变量监听" },
    { eventId: "lights", stepId: "if", label: "E01 灯光 #01 条件判断" },
    { eventId: "lights", stepId: "toggle", label: "E01 灯光 #03 变量操作" },
  ]);
  assert.deepEqual(variableUsages(book.events, variableRef(global)), [
    { eventId: "lights", stepId: "subtract", label: "E01 灯光 #02 变量操作" },
  ]);
  assert.deepEqual(variableUsages(book.events, variableRef(remote)), []);
  assert.equal(variableType(book, variableRef(global)), "int");
  assert.equal(variableType(book, variableRef(local)), "boolean");
  assert.equal(variableType(book, { variable: "flag", scene: "attic" }), undefined);
});

test("referenced variables keep their identity, scope and type across edits", () => {
  assert.equal(editVariable(book, local, { ...local }), book);
  assert.throws(() => editVariable(book, local, null), /解除引用/);
  assert.throws(() => editVariable(book, local, { ...local, scene: "attic" }), /解除引用/);
  assert.throws(() => editVariable(book, global, { ...global, type: "double" }), /解除引用/);
  assert.throws(() => editVariable(book, global, { ...global, id: "other" }), /标识/);
  const next = editVariable(book, local, { ...local, name: "  发现线索 ", initialValue: true });
  assert.equal(next.events, book.events);
  assert.deepEqual(next.variables[2], { ...local, name: "发现线索", initialValue: true });
  assert.equal(book.variables[2].name, "已触发");
  assert.deepEqual(editVariable(next, remote, null).variables, [global, next.variables[2]]);
});

test("creating and moving definitions guards duplicate identities, invalid data and builtin ids", () => {
  assert.equal(variableType(book, { variable: "round" }), "int");
  assert.equal(variableType(book, { variable: "current_time" }), "string");
  assert.equal(variableType(book, { variable: "round", scene: "hall" }), undefined);
  assert.throws(() => editVariable(book, undefined, { ...local, id: "round" }), /只读/);
  assert.throws(() => editVariable(book, undefined, { ...global, id: "current_time" }), /只读/);
  assert.throws(() => editVariable(book, remote, { ...remote, scene: "hall" }), /相同标识/);
  assert.throws(() => editVariable(book, undefined, { ...global, id: "other" }), /同名/);
  assert.throws(() => editVariable(book, remote, { ...remote, name: " " }), /名称/);
  assert.throws(() => editVariable(book, remote, { ...remote, initialValue: 1 }), /初始值/);
  const full = {
    ...book,
    variables: Array.from({ length: 256 }, (_, i) => ({
      ...local,
      id: String(i),
      name: String(i),
    })),
  };
  assert.throws(() => editVariable(full, undefined, local), /256/);
  assert.deepEqual(editVariable(emptyBook, undefined, local).variables, [local]);
});

test("typed literals follow the wire bounds without coercing strings or booleans", () => {
  for (const type of ["boolean", "int", "float", "double", "string"] as const) {
    assert.ok(validValue(type, defaultValue(type)));
  }
  assert.ok(!validValue("boolean", "false"));
  assert.ok(validValue("int", Number.MIN_SAFE_INTEGER));
  assert.ok(!validValue("int", Number.MAX_SAFE_INTEGER + 1));
  assert.ok(!validValue("int", 1.1));
  assert.ok(!validValue("float", 1e39));
  assert.ok(validValue("double", 1e39));
  assert.ok(!validValue("double", Infinity));
  assert.ok(validValue("string", "a".repeat(4_000)));
  assert.ok(!validValue("string", "a".repeat(4_001)));
});

test("signed UTC offsets round-trip every minute and format the same instant across calendar days", () => {
  for (let offset = -840; offset <= 840; offset++) {
    assert.equal(parseOffset(formatOffset(offset)), offset);
  }
  assert.equal(parseOffset(" +8 "), 480);
  assert.equal(parseOffset("-3.5"), -210);
  assert.equal(parseOffset("−14"), -840);
  assert.equal(parseOffset("+5.75"), 345);
  assert.equal(parseOffset("-00:01"), -1);
  for (const text of ["", "-14:01", "+15", "1:60", "1.001", "0x10", "Infinity"]) {
    assert.equal(parseOffset(text), undefined);
  }
  assert.equal(formatOffsetTime("2026-01-01T00:00:00.150Z", -210), "2025-12-31T20:30:00-03:30");
  assert.equal(formatOffsetTime(0, 345), "1970-01-01T05:45:00+05:45");
});
