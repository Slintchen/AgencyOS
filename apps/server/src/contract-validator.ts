// Opt-in developer verification only; not a response serializer and never changes production projections.
import Ajv from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { appendFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import type { PublishedContract } from "./rule-readiness.js";
/**
 * The Ajv that compiles closed roots. One per contract checker, so what it compiled is freed
 * with the server that checked against it.
 *
 * - `allErrors: false`: the first mismatch is enough. Collecting every error across closed
 *   `anyOf` branches (the offline snapshot's resource union over hundreds of cards) takes
 *   minutes and gigabytes.
 * - `inlineRefs: false`: every referenced schema is a function of its own. By default Ajv
 *   writes any referenced schema without references of its own back inline, whatever its size,
 *   which would undo the parts `contractCloser` moves out (see `PART`).
 */
export function contractAjv() {
  const ajv = new (Ajv as any)({ strict: false, allErrors: false, inlineRefs: false });
  (addFormats as any)(ajv);
  return ajv;
}

const prefix = "#/components/schemas/";
const compositions = new Set(["allOf", "anyOf", "oneOf"]);
// Keywords whose value maps names to schemas, each applied to a different value.
const maps = new Set(["properties", "patternProperties", "$defs", "definitions"]);
// Keywords left exactly as written: closing inside them would change what they mean.
const untouched = new Set([
  "not",
  "if",
  "then",
  "else",
  "dependentSchemas",
  "const",
  "enum",
  "required",
  "examples",
  "default",
]);
// Siblings of a `$ref` that only describe it.
const notes = new Set(["description", "title", "examples", "deprecated", "$comment", "default"]);
// Siblings of a `$ref` that set the scope references resolve in; they stay on the node.
const scope = new Set([
  "$id",
  "$anchor",
  "$dynamicAnchor",
  "$schema",
  "$vocabulary",
  "$defs",
  "definitions",
]);
// Where the open variants and the parts moved out live in a compiled root: apart from the
// components, so no name a contract declares can collide with one.
const OPEN = "x-agency-open";
/**
 * Ajv writes a schema and every subschema it holds inline as one function, and the memory V8's
 * optimising compilers need for a function grows much faster than its size: the 149 occupation
 * variants of the CoC7 catalog became one 3.9 MB function, and compiling it with Maglev ran the
 * process out of memory. So where a schema's inline part is longer than this many characters
 * of JSON, its largest subschemas move to `#/x-agency-open/parts/…` and are referenced from
 * where they were: each is a function of its own (with `inlineRefs: false`, see `contractAjv`).
 * A `$ref` applies its target in place, annotations for `unevaluated*` included, so the check
 * does not change.
 */
const PART = 4000;
// Smaller subschemas stay inline: a function each would cost more than it saves.
const KEEP = 400;
const pointer = (name: string) =>
  encodeURIComponent(name.replaceAll("~", "~0").replaceAll("/", "~1"));

const isOpen = (s: any) => s.additionalProperties === true || s.additionalProperties === undefined;
const lists = (s: any) =>
  !!s.properties && typeof s.properties === "object" && Object.keys(s.properties).length > 0;

/**
 * The published schemas leave objects open (`additionalProperties: true`) so that clients ignore
 * fields added later. Checked here, every object is closed instead: a response or pushed event
 * carrying a field its schema does not describe fails, so every view hands out only what the
 * contract documents. Closing keeps what each schema accepts otherwise:
 *
 * - An object that lists its properties gets `additionalProperties: false`.
 * - A composition (`allOf`, `anyOf`, `oneOf`, also nested inside one another) is closed at its
 *   own boundary with `unevaluatedProperties: false`, which accepts a field any matching member
 *   declares; its members stay open. A member that is a `$ref` points to an open variant of the
 *   component, made once and kept apart from the components (`#/x-agency-open/{name}`), so a
 *   recursive component is never expanded twice, no declared name is ever replaced, and the
 *   shared component stays closed where it is used on its own.
 * - A `$ref` with constraints beside it (`properties`, `required`, …) is a composition of the
 *   reference and those constraints; `unevaluated*` keywords and scope keywords (`$defs`, `$id`,
 *   …) stay on the node.
 * - Whatever the author wrote as `unevaluatedProperties` (`true`, `false` or a schema) is kept;
 *   `false` is only added where there is none. Beside a `$ref` it makes the reference a member,
 *   so the node's policy, not the closed component, decides about further fields.
 * - A schema using nested resources (`$id`), anchors or references outside the document, itself
 *   or through a component it uses, is not closed: it is checked exactly as published. Closing
 *   would have to resolve references as JSON Schema resources do; leaving it open can only miss
 *   an undeclared field, never refuse what the contract accepts. An author's `additionalProperties: false` or map
 *   (`additionalProperties` as a schema) is kept too. `additionalProperties: true` is not taken
 *   as a choice: the schema builders write it on every object.
 */
// What the closing does not follow: a nested resource (`$id`) or an anchor changes where a
// reference resolves, and a reference outside the document (`https://…`, `#name`) names
// something closing cannot open. A schema using any of them is checked as published instead.
const resourceKeywords = [
  "$id",
  "$anchor",
  "$dynamicAnchor",
  "$dynamicRef",
  "$recursiveAnchor",
  "$recursiveRef",
];

// Where a schema holds subschemas: one, a list of them, or a map from names to them. Anything
// else (`examples`, `default`, `const`, `enum`, extensions) is data, never a schema.
const oneSubschema = [
  "items",
  "additionalItems",
  "additionalProperties",
  "unevaluatedProperties",
  "unevaluatedItems",
  "contains",
  "propertyNames",
  "not",
  "if",
  "then",
  "else",
];
const listsOfSubschemas = ["allOf", "anyOf", "oneOf", "prefixItems", "items"];
const mapsOfSubschemas = [
  "properties",
  "patternProperties",
  "$defs",
  "definitions",
  "dependentSchemas",
];

/**
 * Calls `visit` on `schema` and each subschema in it, depth first, stopping once `visit` returns
 * true. Only positions that hold schemas are visited.
 */
function eachSubschema(schema: any, visit: (subschema: any) => boolean): boolean {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return false;
  if (visit(schema)) return true;
  for (const k of oneSubschema)
    if (schema[k] && typeof schema[k] === "object" && !Array.isArray(schema[k]))
      if (eachSubschema(schema[k], visit)) return true;
  for (const k of listsOfSubschemas)
    if (Array.isArray(schema[k]))
      for (const item of schema[k]) if (eachSubschema(item, visit)) return true;
  for (const k of mapsOfSubschemas)
    if (schema[k] && typeof schema[k] === "object" && !Array.isArray(schema[k]))
      for (const item of Object.values(schema[k])) if (eachSubschema(item, visit)) return true;
  return false;
}

/** The keys of a local reference (`#/a/b` → `["a", "b"]`), or undefined for any other. */
function segments(ref: string) {
  if (!ref.startsWith("#/")) return undefined;
  return ref
    .slice(2)
    .split("/")
    .map((part) => decodeURIComponent(part).replaceAll("~1", "/").replaceAll("~0", "~"));
}

/** The schema a local reference (`#/a/b`) names inside `doc`, or undefined. */
function resolveLocal(doc: any, ref: string) {
  const keys = segments(ref);
  if (!keys) return undefined;
  let node = doc;
  for (const key of keys) {
    if (!node || typeof node !== "object" || !Object.hasOwn(node, key)) return undefined;
    node = node[key];
  }
  return node && typeof node === "object" ? node : undefined;
}

const isSchema = (s: any) => !!s && typeof s === "object" && !Array.isArray(s);
const define = (target: any, key: string, value: any) =>
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });

/** Every `$ref` in `schema` and its subschemas. */
function refsIn(schema: any) {
  const refs: string[] = [];
  eachSubschema(schema, (sub) => {
    if (typeof sub.$ref === "string") refs.push(sub.$ref);
    return false;
  });
  return refs;
}

/**
 * `schema` with its subschemas reduced the same way, and then its largest subschemas handed to
 * `place` (which stores one and returns a `$ref` to it) until its own inline part is at most
 * PART characters of JSON, or nothing left is worth moving. The input is never changed.
 */
function reduce(schema: any, place: (part: any) => any): { schema: any; size: number } {
  if (!isSchema(schema)) return { schema, size: JSON.stringify(schema)?.length ?? 0 };
  const out: any = { ...schema };
  const held: { schema: any; size: number; put: (s: any) => void }[] = [];
  const hold = (sub: any, put: (s: any) => void) => {
    if (!isSchema(sub)) return;
    const reduced = reduce(sub, place);
    put(reduced.schema);
    held.push({ ...reduced, put });
  };
  for (const k of oneSubschema) if (isSchema(out[k])) hold(out[k], (s) => (out[k] = s));
  for (const k of listsOfSubschemas)
    if (Array.isArray(out[k])) {
      const list = (out[k] = [...out[k]]);
      list.forEach((sub, i) => hold(sub, (s) => (list[i] = s)));
    }
  for (const k of mapsOfSubschemas)
    if (isSchema(out[k])) {
      const map = (out[k] = { ...out[k] });
      for (const name of Object.keys(map)) hold(map[name], (s) => define(map, name, s));
    }
  let size = JSON.stringify(out).length;
  if (size > PART)
    for (const sub of held.sort((a, b) => b.size - a.size)) {
      if (size <= PART || sub.size < KEEP) break;
      const ref = place(sub.schema);
      sub.put(ref);
      size += JSON.stringify(ref).length - sub.size;
    }
  return { schema: out, size };
}

/** The schema being compiled, and the open variants made for its own local references. */
type Doc = { root: any; local: Record<string, any> };

export function contractCloser(components: any) {
  const source: Record<string, any> = components?.schemas ?? {};
  const variants: Record<string, any> = {};
  let schemas: Record<string, any> | undefined;
  // The closed components and open variants are shared by every root, so each is reduced once,
  // into parts every root shares too; and the references in each are found once.
  const parts: Record<string, any> = {};
  const reduced = new WeakMap<object, any>();
  const references = new WeakMap<object, string[]>();
  const placeShared = (part: any) => {
    const n = String(Object.keys(parts).length);
    parts[n] = part;
    return { $ref: `#/${OPEN}/parts/${n}` };
  };
  const shared = (schema: any) => {
    if (!isSchema(schema)) return schema;
    if (!reduced.has(schema)) reduced.set(schema, reduce(schema, placeShared).schema);
    return reduced.get(schema);
  };
  const sharedRefs = (schema: any) => {
    if (!isSchema(schema)) return [];
    if (!references.has(schema)) references.set(schema, refsIn(schema));
    return references.get(schema)!;
  };

  // An open variant of a component, shared by every schema this closer compiles.
  function openVariant(name: string) {
    if (!Object.hasOwn(variants, name)) {
      variants[name] = {}; // While a recursive component is being closed, it refers to itself.
      variants[name] = close(source[name], true);
    }
    return { $ref: `#/${OPEN}/components/${pointer(name)}` };
  }
  // An open variant of a schema the compiled document holds itself (its `$defs`).
  function localVariant(doc: Doc, ref: string, target: any) {
    if (!Object.hasOwn(doc.local, ref)) {
      doc.local[ref] = {};
      doc.local[ref] = close(target, true, doc);
    }
    return { $ref: `#/${OPEN}/local/${pointer(ref)}` };
  }

  function close(schema: any, member: boolean, doc?: Doc): any {
    if (Array.isArray(schema)) return schema.map((s) => close(s, false, doc));
    if (!schema || typeof schema !== "object") return schema;
    if (typeof schema.$ref === "string") {
      const { $ref, ...rest } = schema;
      const constraints = Object.keys(rest).filter(
        (k) =>
          !notes.has(k) && !scope.has(k) && !k.startsWith("x-") && !k.startsWith("unevaluated"),
      );
      // A policy for further fields beside the reference (unevaluatedProperties) applies to what
      // the reference declares, so the reference is a member then too, and the policy decides.
      const policy = Object.keys(rest).some((k) => k.startsWith("unevaluated"));
      if (constraints.length || policy) {
        const kept = Object.entries(rest).filter(([k]) => !constraints.includes(k));
        const own = Object.fromEntries(constraints.map((k) => [k, rest[k]]));
        return close({ ...Object.fromEntries(kept), allOf: [{ $ref }, own] }, member, doc);
      }
      const kept = Object.fromEntries(
        Object.entries(rest).map(([k, v]) => [
          k,
          maps.has(k) ? close({ properties: v }, false, doc).properties : v,
        ]),
      );
      if (member) {
        const name = $ref.startsWith(prefix) ? $ref.slice(prefix.length) : undefined;
        if (name && Object.hasOwn(source, name)) return { ...kept, ...openVariant(name) };
        const target = doc && !name ? resolveLocal(doc.root, $ref) : undefined;
        if (target) return { ...kept, ...localVariant(doc!, $ref, target) };
      }
      return { ...kept, $ref };
    }
    const composite = Object.keys(schema).some(
      (k) => compositions.has(k) && Array.isArray(schema[k]),
    );
    const out: any = {};
    for (const [k, v] of Object.entries(schema)) {
      if (compositions.has(k) && Array.isArray(v)) out[k] = v.map((m) => close(m, true, doc));
      else if (maps.has(k) && v && typeof v === "object")
        out[k] = Object.fromEntries(Object.entries(v).map(([n, s]) => [n, close(s, false, doc)]));
      else if (untouched.has(k)) out[k] = v;
      else out[k] = close(v, false, doc);
    }
    if (composite || member) {
      // Within a composition the boundary decides: open members, one closing at the top.
      if (schema.additionalProperties === true) delete out.additionalProperties;
      if (composite && !member && schema.unevaluatedProperties === undefined)
        out.unevaluatedProperties = false;
    } else if (lists(schema) && isOpen(schema) && schema.unevaluatedProperties === undefined)
      out.additionalProperties = false;
    return out;
  }

  /**
   * Whether `schema` relies on what closing does not follow, itself or through anything it
   * refers to: every reference is followed to its actual target (a component, a definition
   * inside one, the schema's own `$defs`), each target once. Nothing is cached across schemas,
   * so the answer never depends on which schema was compiled first.
   */
  function unsupported(schema: any): boolean {
    const doc = { ...schema, components };
    const followed = new Set<string>();
    const pending: any[] = [schema];
    let found = false;
    const visit = (node: any) =>
      eachSubschema(node, (sub) => {
        if (resourceKeywords.some((k) => typeof sub[k] === "string")) return (found = true);
        if (typeof sub.$ref !== "string") return false;
        if (!sub.$ref.startsWith("#/")) return (found = true);
        if (!followed.has(sub.$ref)) {
          followed.add(sub.$ref);
          const target = resolveLocal(doc, sub.$ref);
          if (target) pending.push(target);
        }
        return false;
      });
    while (pending.length && !found) visit(pending.pop());
    return found;
  }

  /**
   * The entry of a compiled root that a local reference points into, past the entry's top: a
   * closed component (`c:Name`), an open variant (`v:Name`), an open variant of the schema's
   * own (`l:Ref`), or the schema itself (`schema`). Undefined for a reference to an entry's top,
   * which moving parts out of the entry does not change.
   */
  function into(ref: string) {
    const keys = segments(ref);
    if (!keys) return undefined;
    if (keys[0] === "components")
      return keys[1] === "schemas" && keys.length > 3 ? "c:" + keys[2] : undefined;
    if (keys[0] === OPEN) {
      if (keys[1] === "components") return keys.length > 3 ? "v:" + keys[2] : undefined;
      if (keys[1] === "local") return keys.length > 3 ? "l:" + keys[2] : undefined;
      return undefined; // Parts are only referenced at their top, by the closer.
    }
    return "schema";
  }

  return {
    /**
     * The root to compile for `schema`: the schema closed, the closed components, the open
     * variants it uses (of components, shared; of its own `$defs`, its own), and the parts moved
     * out of all of these (see `PART`). An entry some reference points into past its top
     * (`#/components/schemas/A/properties/b`) keeps its shape, so that reference still finds its
     * target. A schema that uses resources, anchors or references outside the document, itself
     * or through a component, is returned as published with the published components: it is
     * checked, but not closed.
     */
    root(schema: any) {
      if (unsupported(schema)) return { ...schema, components };
      const doc: Doc = { root: schema, local: {} };
      const closed = close(schema, false, doc);
      schemas ??= Object.fromEntries(Object.entries(source).map(([n, s]) => [n, close(s, false)]));
      const whole = new Set<string>();
      const note = (refs: string[]) => {
        for (const ref of refs) {
          const entry = into(ref);
          if (entry) whole.add(entry);
        }
      };
      note(refsIn(closed));
      for (const s of Object.values(doc.local)) note(refsIn(s));
      for (const s of Object.values(schemas)) note(sharedRefs(s));
      for (const s of Object.values(variants)) note(sharedRefs(s));
      const own: Record<string, any> = {};
      const placeOwn = (part: any) => {
        const n = String(Object.keys(own).length);
        own[n] = part;
        return { $ref: `#/${OPEN}/own/${n}` };
      };
      const each = (entries: Record<string, any>, kind: string, fit: (s: any) => any) =>
        Object.fromEntries(
          Object.entries(entries).map(([n, s]) => [n, whole.has(kind + n) ? s : fit(s)]),
        );
      const top = whole.has("schema") ? closed : reduce(closed, placeOwn).schema;
      const local = each(doc.local, "l:", (s) => reduce(s, placeOwn).schema);
      const closedComponents = each(schemas, "c:", shared);
      const openVariants = each(variants, "v:", shared);
      return {
        ...top,
        components: { ...components, schemas: closedComponents },
        // The shared parts as they are once every entry here has been reduced.
        [OPEN]: { components: openVariants, local, parts: { ...parts }, own },
      };
    },
  };
}

/** With AGENCY_CONTRACT_REPORT=<file>, mismatches are appended there instead of failing. */
function mismatch(key: string, errors: unknown[] | null | undefined) {
  const report = process.env.AGENCY_CONTRACT_REPORT;
  if (report) {
    appendFileSync(report, `${key} ${JSON.stringify(errors)}\n`);
    return;
  }
  console.error("CONTRACT_MISMATCH " + key + " " + JSON.stringify(errors?.slice(0, 3)));
  throw new Error("Response violates public contract: " + key);
}

export function registerContractValidator(app: FastifyInstance, openapi: PublishedContract) {
  // Per server: servers with other modules check the same route against other contracts.
  const cache = new Map();
  const ajv = contractAjv();
  const closer = contractCloser((openapi as any).components);
  app.addHook("onSend", async (req, reply, payload) => {
    if (
      !reply.getHeader("content-type")?.toString().includes("application/json") ||
      !(typeof payload === "string" || Buffer.isBuffer(payload))
    )
      return payload;
    const p = req.routeOptions.url?.replace("/api/v1", "").replace(/:([A-Za-z]+)/g, "{$1}"),
      method = req.method.toLowerCase();
    if (!p) return payload;
    const operation = (openapi as any).paths[p]?.[method];
    if (!operation) return payload;
    const key = method + " " + p + " " + reply.statusCode;
    const response = operation.responses[String(reply.statusCode)];
    const schema =
      response?.content?.["application/json"]?.schema ??
      (response?.$ref ? { $ref: "#/components/schemas/ErrorEnvelope" } : null);
    if (!schema) throw new Error("Undocumented status " + key);
    let validate = cache.get(key);
    if (!validate) {
      validate = ajv.compile(closer.root(schema));
      cache.set(key, validate);
    }
    if (!validate(JSON.parse(String(payload)))) mismatch(key, validate.errors);
    return payload;
  });
}

/**
 * Checks a pushed Socket.IO event against its schema in the served contract's `x-socket-io`,
 * closed like responses. Throws (in the caller, so the route that pushed fails) on an event the
 * contract does not list or a payload it does not describe.
 */
export function eventValidator(openapi: PublishedContract) {
  const cache = new Map();
  const ajv = contractAjv();
  const closer = contractCloser((openapi as any).components);
  const events = (openapi as any)["x-socket-io"]?.serverEvents ?? {};
  return (event: string, payload: unknown) => {
    if (!Object.hasOwn(events, event)) throw new Error("Undocumented Socket.IO event " + event);
    let validate = cache.get(event);
    if (!validate) {
      validate = ajv.compile(closer.root(events[event]));
      cache.set(event, validate);
    }
    // Dates and other values reach clients as JSON.
    if (!validate(JSON.parse(JSON.stringify(payload)))) mismatch("event " + event, validate.errors);
  };
}
