import test from "node:test";
import assert from "node:assert/strict";
import Ajv from "ajv/dist/2020.js";
import { z } from "zod";
import { closed } from "../src/contract-validator.js";
import { int, obj, project, ref, shapeOf, str } from "../src/sdk/index.js";

// The two tools behind whitelisted views: the closed schema check used under test:contract, and
// the projection a zod schema describes.

test("闭合校验：allOf 组合按整体接受各部分声明的字段，仍拒绝未声明字段", () => {
  const components = {
    schemas: {
      Named: obj({ id: str }, ["id"]),
      Titled: obj({ title: str }),
      Both: { allOf: [ref("Named"), ref("Titled")] },
    },
  };
  const check = (schema: unknown) =>
    new (Ajv as any)({ strict: false }).compile({
      ...closed(schema, components),
      components: closed(components, components),
    });
  const cases: [string, unknown][] = [
    ["inline parts", { allOf: [obj({ id: str }, ["id"]), obj({ title: str })] }],
    ["referenced parts", { allOf: [ref("Named"), ref("Titled")] }],
    ["a referenced composition", ref("Both")],
    ["a composition inside an object", obj({ item: { allOf: [ref("Named"), ref("Titled")] } })],
  ];
  for (const [name, schema] of cases) {
    const validate = check(schema);
    const wrap = (v: object) => (name.includes("inside") ? { item: v } : v);
    assert.equal(validate(wrap({ id: "a", title: "b" })), true, name + ": both parts' fields");
    assert.equal(validate(wrap({ id: "a", title: "b", extra: 1 })), false, name + ": extra");
  }
  // A component used on its own stays closed.
  const named = check(ref("Named"));
  assert.equal(named({ id: "a" }), true);
  assert.equal(named({ id: "a", title: "b" }), false);
  // Plain objects are closed as before, also inside lists and anyOf branches.
  const list = check(obj({ rows: { type: "array", items: obj({ n: int }) } }));
  assert.equal(list({ rows: [{ n: 1 }] }), true);
  assert.equal(list({ rows: [{ n: 1, m: 2 }] }), false);
  const either = check({ anyOf: [obj({ a: int }), obj({ b: int })] });
  assert.equal(either({ a: 1 }), true);
  assert.equal(either({ a: 1, b: 2 }), false);
});

test("联合类型投影：同名嵌套对象保留各分支声明的字段，不留未声明的", () => {
  const union = z.union([
    z.object({ kind: z.literal("a"), meta: z.object({ x: z.number() }) }),
    z.object({
      kind: z.literal("b"),
      meta: z.object({ y: z.number(), deep: z.object({ p: z.number() }) }),
    }),
    z.object({ kind: z.literal("c"), meta: z.object({ deep: z.object({ q: z.number() }) }) }),
  ]);
  assert.deepEqual(
    project(
      { kind: "a", meta: { x: 1, y: 2, deep: { p: 3, q: 4, r: 5 }, z: 6 }, other: 7 },
      shapeOf(union),
    ),
    { kind: "a", meta: { x: 1, y: 2, deep: { p: 3, q: 4 } } },
  );
  // Dictionaries of different value shapes merge their value rules.
  const records = z.union([
    z.record(z.string(), z.object({ a: z.number() })),
    z.record(z.string(), z.object({ b: z.number() })),
  ]);
  assert.deepEqual(project({ k: { a: 1, b: 2, c: 3 } }, shapeOf(records)), {
    k: { a: 1, b: 2 },
  });
  // A scalar or an object: the object's fields, scalars kept as they are.
  const either = z.union([z.string(), z.object({ id: z.string() })]);
  assert.equal(project("plain", shapeOf(either)), "plain");
  assert.deepEqual(project({ id: "x", leak: 1 }, shapeOf(either)), { id: "x" });
});

test("闭合校验：$ref 旁边的 properties 与 required 照样生效", () => {
  const components = { schemas: { Named: obj({ id: str }, ["id"]) } };
  const check = (schema: unknown) =>
    new (Ajv as any)({ strict: false }).compile({
      ...closed(schema, components),
      components: closed(components, components),
    });
  const titled = {
    $ref: "#/components/schemas/Named",
    properties: { title: str },
    required: ["title"],
  };
  for (const [name, schema] of [
    ["a reference with constraints", titled],
    ["the same inside allOf", { allOf: [titled, obj({ note: str })] }],
    ["the same as a property", obj({ item: titled })],
  ] as [string, unknown][]) {
    const validate = check(schema);
    const wrap = (v: object) =>
      name.includes("property") ? { item: v } : name.includes("allOf") ? { ...v, note: "n" } : v;
    assert.equal(validate(wrap({ id: "a", title: "b" })), true, name + ": valid");
    assert.equal(validate(wrap({ id: "a" })), false, name + ": title is required");
    assert.equal(validate(wrap({ title: "b" })), false, name + ": id is required");
    assert.equal(validate(wrap({ id: "a", title: "b", extra: 1 })), false, name + ": extra");
  }
  // Notes beside a reference change nothing: the component stays closed.
  const described = check({ $ref: "#/components/schemas/Named", description: "说明" });
  assert.equal(described({ id: "a" }), true);
  assert.equal(described({ id: "a", title: "b" }), false);
});

test("字典投影：值本身是字典时逐层投影，不会清空", () => {
  const nested = z.record(z.string(), z.record(z.string(), z.object({ a: z.number() })));
  assert.deepEqual(project({ k: { j: { a: 1, b: 2 } }, m: {} }, shapeOf(nested)), {
    k: { j: { a: 1 } },
    m: {},
  });
  const scalars = z.record(z.string(), z.record(z.string(), z.number()));
  assert.deepEqual(project({ k: { j: 3 } }, shapeOf(scalars)), { k: { j: 3 } });
  // Two branches of nested dictionaries merge their innermost rules.
  const union = z.union([
    z.record(z.string(), z.record(z.string(), z.object({ a: z.number() }))),
    z.record(z.string(), z.record(z.string(), z.object({ b: z.number() }))),
  ]);
  assert.deepEqual(project({ k: { j: { a: 1, b: 2, c: 3 } } }, shapeOf(union)), {
    k: { j: { a: 1, b: 2 } },
  });
});
