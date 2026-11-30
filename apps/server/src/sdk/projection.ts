// Field whitelists for the views a module hands out: REST responses, pushed events, offline
// snapshots. A view lists every field it keeps, so a new stored field stays out until someone
// adds it to the view (and documents it in the response schema). Named objects and the values of
// user-defined dictionaries both need an explicit projection: `project` drops an object whose
// rule is `true`, which keeps only scalars and lists of them.
import type { ZodType } from "zod";

export interface Fields {
  [name: string]: Rule;
}

/**
 * A field's rule: `true` keeps a scalar (or a list of scalars), `Fields` an object with those
 * fields, a function (such as `dictionary`) projects one value itself. A list is projected item
 * by item with the same rule, whatever the rule is.
 */
export type Rule = true | Fields | ((value: unknown) => unknown);

export const fields = (...names: string[]): Fields =>
  Object.fromEntries(names.map((name) => [name, true]));

export function project(value: unknown, rule: Rule): unknown {
  if (Array.isArray(value)) return value.map((item) => project(item, rule));
  if (typeof rule === "function") return rule(value);
  if (value === null || typeof value !== "object" || value instanceof Date) return value;
  if (rule === true) return undefined;

  return Object.fromEntries(
    Object.entries(rule)
      .filter(([key]) => Object.hasOwn(value, key))
      .map(([key, child]) => [key, project((value as Record<string, unknown>)[key], child)])
      .filter(([, item]) => item !== undefined),
  );
}

/**
 * A user-defined dictionary: every key is kept, each value projected with `rule`, which may
 * itself be a dictionary (a record of records).
 */
export function dictionary(rule: Rule) {
  const projectEach = (value: unknown) => {
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value)
        .map(([key, item]) => [key, project(item, rule)])
        .filter(([, item]) => item !== undefined),
    );
  };
  // Kept so that the rules of two union branches can be merged (`shapeOf`).
  return Object.assign(projectEach, { values: rule });
}
type Dictionary = ReturnType<typeof dictionary>;
const isDictionary = (rule: Rule): rule is Dictionary =>
  typeof rule === "function" && "values" in rule;

/**
 * The fields `keys` of a stored document that it has (and that are not undefined), and nothing
 * else: a view's top-level whitelist. Values are kept as they are, so a field holding an object
 * needs its own projection (`project`, `shapeOf`) unless the value is a scalar or a list of them.
 */
export function pick<T extends object, const K extends keyof T>(
  doc: T,
  keys: readonly K[],
): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const key of keys)
    if (Object.hasOwn(doc, key) && doc[key] !== undefined) out[key] = doc[key];
  return out;
}

/**
 * The projection that keeps exactly what a zod schema describes, for a value stored as that
 * schema parsed it (a sheet a client sent): objects keep their declared keys, records and arrays
 * project each value, unions keep the keys any of their objects declares. Where the schema
 * declares no object (`z.any()`, a transform's output) only scalars are kept, as with `true`.
 * Its published response schema should come from the same zod schema, so the view and the
 * contract cannot drift apart.
 */
export function shapeOf(schema: ZodType): Rule {
  const def = (schema as unknown as { _zod: { def: any } })._zod.def;
  switch (def.type) {
    case "object":
      return Object.fromEntries(
        Object.entries(def.shape as Record<string, ZodType>).map(([key, child]) => [
          key,
          shapeOf(child),
        ]),
      );
    case "array":
      return shapeOf(def.element);
    case "record":
      return dictionary(shapeOf(def.valueType));
    case "optional":
    case "nullable":
    case "default":
    case "prefault":
    case "readonly":
    case "catch":
    case "nonoptional":
      return shapeOf(def.innerType);
    case "lazy":
      return shapeOf(def.getter());
    case "pipe":
      return shapeOf(def.out._zod.def.type === "transform" ? def.in : def.out);
    case "union":
      return merged(def.options);
    case "intersection":
      return merged([def.left, def.right]);
    case "tuple":
      return merged(def.items);
    default:
      return true;
  }
}

/**
 * What any of `schemas` declares, merged at every depth: two branches declaring the same
 * object with different fields keep both sets. Scalars pass any object rule (`project`). This
 * keeps the union of what the branches allow; it does not pick the branch a value matches.
 */
function merged(schemas: readonly ZodType[]): Rule {
  return schemas.map(shapeOf).reduce(mergeRules, true as Rule);
}
function mergeRules(a: Rule, b: Rule): Rule {
  if (a === true) return b;
  if (b === true) return a;
  if (isDictionary(a) && isDictionary(b)) return dictionary(mergeRules(a.values, b.values));
  if (typeof a === "function" || typeof b === "function")
    throw new Error("shapeOf: a union of a dictionary and an object has no single projection");
  const out: Fields = { ...a };
  for (const [key, rule] of Object.entries(b))
    out[key] = Object.hasOwn(out, key) ? mergeRules(out[key], rule) : rule;
  return out;
}
