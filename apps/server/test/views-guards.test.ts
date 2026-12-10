import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { contractAjv, contractCloser } from "../src/contract-validator.js";

/** A validator of `schema` closed as test:contract closes it, against `components`. */
function closedCheck(components: any, schema: unknown, closer = contractCloser(components)) {
  return contractAjv().compile(closer.root(schema));
}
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
  const check = (schema: unknown) => closedCheck(components, schema);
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
  const either = check({ anyOf: [obj({ a: int }, ["a"]), obj({ b: int }, ["b"])] });
  assert.equal(either({ a: 1 }), true);
  assert.equal(either({ a: 1, c: 2 }), false);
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
  const check = (schema: unknown) => closedCheck(components, schema);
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

test("闭合校验：组合内的组合、引用旁的 unevaluatedProperties 与递归组件都保持原有语义", () => {
  const components = {
    schemas: {
      Named: obj({ id: str }, ["id"]),
      // A tree whose children are trees, through an allOf member.
      Tree: {
        allOf: [
          { $ref: "#/components/schemas/Named" },
          obj({ children: { type: "array", items: { $ref: "#/components/schemas/Tree" } } }),
        ],
      },
      // Recursive through an allOf member nested in its own property: every closing of it meets
      // itself again.
      Chain: {
        allOf: [
          { $ref: "#/components/schemas/Named" },
          obj({ next: { allOf: [{ $ref: "#/components/schemas/Chain" }] } }),
        ],
      },
    },
  };
  const check = (schema: unknown) => closedCheck(components, schema);
  // anyOf inside allOf: fields another member declares are accepted, others are not.
  const nested = check({
    allOf: [{ anyOf: [obj({ a: int }, ["a"]), obj({ b: int }, ["b"])] }, obj({ c: int })],
  });
  assert.equal(nested({ a: 1, c: 2 }), true);
  assert.equal(nested({ b: 1, c: 2 }), true);
  assert.equal(nested({ a: 1, c: 2, d: 3 }), false);
  assert.equal(nested({ c: 2 }), false, "one of the anyOf members must still match");
  // unevaluatedProperties beside a reference stays at the composition's boundary.
  const sibling = check({
    $ref: "#/components/schemas/Named",
    properties: { title: str },
    unevaluatedProperties: false,
  });
  assert.equal(sibling({ id: "a", title: "b" }), true);
  assert.equal(sibling({ id: "a", title: "b", extra: 1 }), false);
  // An author's map or deliberate opening is kept.
  const mapped = check({ allOf: [obj({ id: str })], unevaluatedProperties: { type: "integer" } });
  assert.equal(mapped({ id: "a", any: 1 }), true);
  assert.equal(mapped({ id: "a", any: "x" }), false);
  // Recursive components close without endless expansion and validate at every depth.
  const tree = check({ $ref: "#/components/schemas/Tree" });
  assert.equal(tree({ id: "r", children: [{ id: "c", children: [{ id: "g" }] }] }), true);
  assert.equal(tree({ id: "r", children: [{ id: "c", children: [{ id: "g", x: 1 }] }] }), false);
  const chain = check({ $ref: "#/components/schemas/Chain" });
  assert.equal(chain({ id: "a", next: { id: "b", next: { id: "c" } } }), true);
  assert.equal(chain({ id: "a", next: { id: "b", next: { id: "c", x: 1 } } }), false);
  assert.equal(chain({ id: "a", next: { next: { id: "c" } } }), false, "id stays required");
});

test("字典数组投影：数组仍是数组，逐项按字典投影", () => {
  const list = z.array(z.record(z.string(), z.object({ a: z.number() })));
  assert.deepEqual(project([{ k: { a: 1, b: 2 } }, {}], shapeOf(list)), [{ k: { a: 1 } }, {}]);
  const nested = z.record(z.string(), z.array(z.record(z.string(), z.number())));
  assert.deepEqual(project({ k: [{ x: 1 }, { y: 2 }] }, shapeOf(nested)), {
    k: [{ x: 1 }, { y: 2 }],
  });
  const objects = z.object({ rows: z.array(z.record(z.string(), z.object({ a: z.number() }))) });
  const out = project({ rows: [{ k: { a: 1, leak: 2 } }] }, shapeOf(objects)) as any;
  assert.ok(Array.isArray(out.rows));
  assert.deepEqual(out, { rows: [{ k: { a: 1 } }] });
});

test("闭合校验：变体与公开组件互不覆盖、显式 unevaluatedProperties 保留、$ref 旁的 $defs 仍可解析", () => {
  // A module may declare a component whose name looks like a variant's.
  const components = {
    schemas: {
      Named: obj({ id: str }, ["id"]),
      Named__open: obj({ other: int }, ["other"]),
    },
  };
  const usesVariant = { allOf: [ref("Named"), obj({ title: str })] };
  const usesDeclared = ref("Named__open");
  for (const order of [
    [usesVariant, usesDeclared],
    [usesDeclared, usesVariant],
  ]) {
    // One closer per server compiles every route, in whatever order requests come.
    const closer = contractCloser(components);
    const [first, second] = order.map((schema) => closedCheck(components, schema, closer));
    const declared = order[0] === usesDeclared ? first : second;
    const variant = order[0] === usesDeclared ? second : first;
    assert.equal(declared({ other: 1 }), true, "the declared component, in either order");
    assert.equal(declared({ id: "a" }), false);
    assert.equal(variant({ id: "a", title: "b" }), true, "the variant, in either order");
    assert.equal(variant({ id: "a", title: "b", other: 1 }), false);
  }
  // An author's explicit unevaluatedProperties is kept, at a composition and on an object.
  const opened = closedCheck(components, {
    allOf: [ref("Named"), obj({ title: str })],
    unevaluatedProperties: true,
  });
  assert.equal(opened({ id: "a", title: "b", anything: 1 }), true);
  // (Not built with obj(), whose additionalProperties: true would evaluate every field.)
  const typed = closedCheck(components, {
    type: "object",
    properties: { id: str },
    unevaluatedProperties: { type: "integer" },
  });
  assert.equal(typed({ id: "a", n: 1 }), true);
  assert.equal(typed({ id: "a", n: "x" }), false);
  // A $ref and the $defs it points into, on one node: it compiles, and the reference's fields
  // and the node's own are both accepted.
  const local = closedCheck(components, {
    $ref: "#/$defs/Base",
    properties: { extra: int, nested: { $ref: "#/$defs/Base" } },
    required: ["extra"],
    $defs: { Base: obj({ base: str }, ["base"]) },
  });
  assert.equal(local({ base: "a", extra: 1 }), true);
  assert.equal(local({ base: "a", extra: 1, nested: { base: "b" } }), true, "another reference");
  assert.equal(local({ base: "a", extra: 1, nested: { base: "b", more: 1 } }), false);
  assert.equal(local({ base: "a" }), false, "the node's own required field");
  assert.equal(local({ extra: 1 }), false, "the definition's required field");
  assert.equal(local({ base: "a", extra: 1, more: 2 }), false);
  // A local definition used on its own stays closed.
  const plain = closedCheck(components, {
    $ref: "#/$defs/Base",
    $defs: { Base: obj({ base: str }, ["base"]) },
  });
  assert.equal(plain({ base: "a" }), true);
  assert.equal(plain({ base: "a", more: 1 }), false);
});

test("闭合校验：$ref 旁的 unevaluatedProperties 决定其余字段；用到 $id 等资源特性的模式按原样校验", () => {
  const components = {
    schemas: {
      Named: obj({ id: str }, ["id"]),
    },
  };
  const check = (schema: unknown) => closedCheck(components, schema);
  // The node's policy decides about fields the reference does not declare.
  const opened = check({ $ref: "#/components/schemas/Named", unevaluatedProperties: true });
  assert.equal(opened({ id: "a", anything: 1 }), true);
  assert.equal(opened({ anything: 1 }), false, "the reference's required field");
  const typed = check({
    $ref: "#/components/schemas/Named",
    unevaluatedProperties: { type: "integer" },
  });
  assert.equal(typed({ id: "a", n: 1 }), true);
  assert.equal(typed({ id: "a", n: "x" }), false);
  const closedPolicy = check({ $ref: "#/components/schemas/Named", unevaluatedProperties: false });
  assert.equal(closedPolicy({ id: "a" }), true);
  assert.equal(closedPolicy({ id: "a", n: 1 }), false);
  // A nested resource with its own $defs, beside an outer definition of the same name: it
  // compiles, and the reference inside it resolves inside the resource, as published. Such a
  // schema is checked as published, so an undeclared field passes there. (The reference sits
  // below the resource's root: Ajv overflows on a $ref next to its own $id, closed or not.)
  const nested = check({
    ...obj({
      inner: {
        $id: "https://agency.test/inner",
        $defs: { A: obj({ a: int }, ["a"]) },
        ...obj({ value: { $ref: "#/$defs/A" } }),
      },
    }),
    $defs: { A: obj({ other: str }, ["other"]) },
  });
  assert.equal(nested({ inner: { value: { a: 1 } } }), true);
  assert.equal(nested({ inner: { value: { other: "x" } } }), false, "the inner definition applies");
  assert.equal(nested({ inner: { value: { a: 1 }, extra: 1 } }), true, "not closed");
  // A composition inside the resource whose member refers to the resource's own definition,
  // while the outer document has another one under the same name.
  const member = check({
    ...obj({
      inner: {
        $id: "https://agency.test/member",
        $defs: { A: obj({ a: int }, ["a"]) },
        ...obj({ value: { allOf: [{ $ref: "#/$defs/A" }, obj({ b: int })] } }),
      },
    }),
    $defs: { A: obj({ other: str }, ["other"]) },
  });
  assert.equal(member({ inner: { value: { a: 1, b: 2 } } }), true);
  assert.equal(member({ inner: { value: { other: "x", b: 2 } } }), false, "inner A applies");
  // A resource using an anchor is checked as published too. (Inline: Ajv cannot follow a
  // JSON pointer into an embedded resource, published or closed.)
  const anchored = check(
    obj({
      part: {
        $id: "https://agency.test/anchored",
        $defs: { Part: { $anchor: "part", ...obj({ p: int }, ["p"]) } },
        $ref: "#part",
      },
    }),
  );
  assert.equal(anchored({ part: { p: 1 } }), true);
  assert.equal(anchored({ part: {} }), false, "still checked against the published schema");
  // Schemas without such features are still closed by the same closer.
  const plain = check(obj({ item: ref("Named") }));
  assert.equal(plain({ item: { id: "a" } }), true);
  assert.equal(plain({ item: { id: "a", x: 1 } }), false);
});

test("闭合校验：按引用的实际目标判断是否回退，与编译顺序无关；示例数据不算子模式", () => {
  const components = {
    schemas: {
      // A refers to B before its anchored field; B refers back to A. Both use an anchor.
      A: obj({ b: ref("B"), mark: { $anchor: "mark", type: "integer" } }),
      B: obj({ a: ref("A") }),
      // A component whose own definition uses an anchor.
      C: {
        ...obj({ x: str }),
        $defs: { Inner: { $anchor: "inner", ...obj({ p: int }, ["p"]) } },
      },
      Named: obj({ id: str }, ["id"]),
    },
  };
  const routeA = ref("A"),
    routeB = ref("B");
  for (const order of [
    [routeA, routeB],
    [routeB, routeA],
  ]) {
    const closer = contractCloser(components);
    const checks = new Map(
      order.map((schema) => [schema, closedCheck(components, schema, closer)]),
    );
    // Checked as published (open) whichever is compiled first.
    assert.equal(checks.get(routeB)!({ a: { mark: 1 }, extra: 1 }), true, "B, either order");
    assert.equal(checks.get(routeA)!({ b: {}, extra: 1 }), true, "A, either order");
  }
  // A reference into a component's own $defs is followed too.
  const inner = closedCheck(components, { $ref: "#/components/schemas/C/$defs/Inner" });
  assert.equal(inner({ p: 1, extra: 1 }), true, "checked as published");
  assert.equal(inner({}), false);
  // Data in examples is not a schema: a field named $id there changes nothing.
  const exampled = closedCheck(components, {
    ...ref("Named"),
    examples: [{ $id: "not-a-resource", id: "a" }],
  });
  assert.equal(exampled({ id: "a" }), true);
  assert.equal(exampled({ id: "a", extra: 1 }), false, "still closed");
  const defaulted = closedCheck(components, {
    ...obj({ item: ref("Named") }),
    default: { $id: "data" },
  });
  assert.equal(defaulted({ item: { id: "a", extra: 1 } }), false, "still closed");
});

/** The source length of each function Ajv generated for `validate` and the schemas it refers to. */
function functionSizes(validate: any) {
  const sizes = [String(validate).length];
  for (const env of Object.values(validate.schemaEnv.root.refs) as any[])
    if (typeof env?.validate === "function") sizes.push(String(env.validate).length);
  return sizes;
}

test("闭合校验：大模式拆成各自编译的部分，校验结果不变；引用指向组件内部时组件保持原样", () => {
  // A union of many object shapes, as one inferred from catalog data has (CoC7 occupations).
  const shape = (i: number) =>
    obj(
      {
        id: str,
        [`f${i}`]: int,
        name: str,
        detail: obj(
          { [`n${i}`]: str, label: str, note: str, count: int, more: obj({ a: int, b: str }) },
          ["label"],
        ),
      },
      ["id", `f${i}`],
    );
  const components = {
    schemas: {
      Catalog: obj(
        {
          items: {
            type: "array",
            items: { anyOf: Array.from({ length: 200 }, (_, i) => shape(i)) },
          },
        },
        ["items"],
      ),
    },
  };
  const good = (i: number, more: object = {}) => ({
    id: "x",
    [`f${i}`]: 1,
    name: "n",
    detail: { [`n${i}`]: "a", label: "l", note: "", count: 2, more: { a: 1, b: "b", ...more } },
  });
  const plain = obj({ data: ref("Catalog") }, ["data"]);
  const deep = { $ref: "#/components/schemas/Catalog/properties/items" };
  for (const order of [
    [plain, deep],
    [deep, plain],
  ]) {
    // One closer per server compiles every route, in whatever order requests come.
    const closer = contractCloser(components);
    const roots = new Map(order.map((schema) => [schema, closer.root(schema)]));
    const ajv = contractAjv();
    const split = ajv.compile(roots.get(plain));
    const items = (list: unknown[]) => split({ data: { items: list } });
    assert.equal(items([good(0), good(150), good(199)]), true, "every shape");
    assert.equal(items([{ ...good(150), extra: 1 }]), false, "a field no shape declares");
    assert.equal(items([good(150, { extra: 1 })]), false, "a nested field nobody declares");
    assert.equal(items([{ ...good(150), f150: "1" }]), false, "a wrong type");
    assert.equal(items([{ ...good(150), detail: { note: "" } }]), false, "a missing field");
    const both = { id: "x", f150: 1, f151: 2, detail: { label: "l" } };
    assert.equal(items([both]), true, "fields declared by two matching shapes");
    assert.equal(items([{ ...good(150), f151: 1 }]), false, "151's detail fails: f151 is extra");
    assert.equal(split({ data: { items: [], extra: 1 } }), false, "the component stays closed");
    assert.ok(Object.keys(roots.get(plain)["x-agency-open"].parts).length >= 100, "moved out");
    assert.ok(Math.max(...functionSizes(split)) < 100_000, "no function holds the whole union");
    // A reference into the component, past its top, still finds its target there.
    const whole = ajv.compile(roots.get(deep));
    assert.equal(whole([good(150)]), true);
    assert.equal(whole([{ ...good(150), extra: 1 }]), false, "closed as well");
    assert.ok(!JSON.stringify(roots.get(deep).components.schemas.Catalog).includes("/parts/"));
  }
});

test("闭合校验：CoC7 目录的各种职业编成各自的函数（整块编译曾让 V8 耗尽内存）", async () => {
  const contract = JSON.parse(
    await readFile(new URL("../../../contracts/openapi-v1.json", import.meta.url), "utf8"),
  );
  const schema =
    contract.paths["/coc7/catalog"].get.responses["200"].content["application/json"].schema;
  const sizes = functionSizes(closedCheck(contract.components, schema));
  // Compiled whole, the occupation union was one function of 3.9 million characters.
  assert.ok(Math.max(...sizes) < 200_000, `largest function: ${Math.max(...sizes)} characters`);
});
