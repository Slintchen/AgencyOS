// Opt-in developer verification only; not a response serializer and never changes production projections.
import Ajv from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { appendFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import type { PublishedContract } from "./rule-readiness.js";
// The first mismatch is enough. Collecting every error across closed `anyOf` branches (the
// offline snapshot's resource union over hundreds of cards) takes minutes and gigabytes.
const ajv = new (Ajv as any)({ strict: false, allErrors: false });
(addFormats as any)(ajv);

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
// Where the open variants live in a compiled root: apart from the components, so no name a
// contract declares can collide with one.
const OPEN = "x-agency-open";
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

/** The schema a local reference (`#/a/b`) names inside `doc`, or undefined. */
function resolveLocal(doc: any, ref: string) {
  if (!ref.startsWith("#/")) return undefined;
  let node = doc;
  for (const part of ref.slice(2).split("/")) {
    const key = decodeURIComponent(part).replaceAll("~1", "/").replaceAll("~0", "~");
    if (!node || typeof node !== "object" || !Object.hasOwn(node, key)) return undefined;
    node = node[key];
  }
  return node && typeof node === "object" ? node : undefined;
}

/** The schema being compiled, and the open variants made for its own local references. */
type Doc = { root: any; local: Record<string, any> };

export function contractCloser(components: any) {
  const source: Record<string, any> = components?.schemas ?? {};
  const variants: Record<string, any> = {};
  let schemas: Record<string, any> | undefined;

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

  return {
    /**
     * The root to compile for `schema`: the schema closed, the closed components, and the open
     * variants it uses (of components, shared; of its own `$defs`, its own). A schema that uses
     * resources, anchors or references outside the document, itself or through a component, is
     * returned as published with the published components: it is checked, but not closed.
     */
    root(schema: any) {
      if (unsupported(schema)) return { ...schema, components };
      const doc: Doc = { root: schema, local: {} };
      const closed = close(schema, false, doc);
      schemas ??= Object.fromEntries(Object.entries(source).map(([n, s]) => [n, close(s, false)]));
      return {
        ...closed,
        components: { ...components, schemas },
        [OPEN]: { components: { ...variants }, local: doc.local },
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
