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
 *   component (`{name}__open`), made once, so a recursive component is never expanded twice and
 *   the shared component stays closed where it is used on its own.
 * - A `$ref` with constraints beside it (`properties`, `required`, …) is a composition of the
 *   reference and those constraints; `unevaluated*` keywords stay at its boundary.
 * - What the author closed, mapped (`additionalProperties` as a schema) or opened on purpose with
 *   `unevaluatedProperties` is kept.
 */
export function contractCloser(components: any) {
  const source: Record<string, any> = components?.schemas ?? {};
  const variants: Record<string, any> = {};
  let schemas: Record<string, any> | undefined;

  function openVariant(name: string) {
    const key = name + "__open";
    if (!Object.hasOwn(variants, key)) {
      variants[key] = {}; // While a recursive component is being closed, it refers to itself.
      variants[key] = close(source[name], true);
    }
    return { $ref: prefix + key };
  }

  function close(schema: any, member: boolean): any {
    if (Array.isArray(schema)) return schema.map((s) => close(s, false));
    if (!schema || typeof schema !== "object") return schema;
    if (typeof schema.$ref === "string") {
      const { $ref, ...rest } = schema;
      const constraints = Object.keys(rest).filter(
        (k) => !notes.has(k) && !k.startsWith("x-") && !k.startsWith("unevaluated"),
      );
      if (constraints.length) {
        const kept = Object.entries(rest).filter(([k]) => !constraints.includes(k));
        const own = Object.fromEntries(constraints.map((k) => [k, rest[k]]));
        return close({ ...Object.fromEntries(kept), allOf: [{ $ref }, own] }, member);
      }
      const name = $ref.startsWith(prefix) ? $ref.slice(prefix.length) : undefined;
      if (member && name && Object.hasOwn(source, name)) return { ...rest, ...openVariant(name) };
      return { ...schema };
    }
    const composite = Object.keys(schema).some(
      (k) => compositions.has(k) && Array.isArray(schema[k]),
    );
    const out: any = {};
    for (const [k, v] of Object.entries(schema)) {
      if (compositions.has(k) && Array.isArray(v)) out[k] = v.map((m) => close(m, true));
      else if (maps.has(k) && v && typeof v === "object")
        out[k] = Object.fromEntries(Object.entries(v).map(([n, s]) => [n, close(s, false)]));
      else if (untouched.has(k)) out[k] = v;
      else out[k] = close(v, false);
    }
    if (composite || member) {
      // Within a composition the boundary decides: open members, one closing at the top.
      if (schema.additionalProperties === true) delete out.additionalProperties;
      if (schema.unevaluatedProperties === true) delete out.unevaluatedProperties;
      if (composite && !member && out.unevaluatedProperties === undefined)
        out.unevaluatedProperties = false;
    } else if (lists(schema) && isOpen(schema)) out.additionalProperties = false;
    return out;
  }

  return {
    /** `schema`, closed. Its open variants join `components()`. */
    schema: (schema: any) => close(schema, false),
    /** The components, closed, with every open variant made so far. */
    components() {
      schemas ??= Object.fromEntries(Object.entries(source).map(([n, s]) => [n, close(s, false)]));
      return { ...components, schemas: { ...schemas, ...variants } };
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
      const closed = closer.schema(schema);
      validate = ajv.compile({ ...closed, components: closer.components() });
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
      const closed = closer.schema(events[event]);
      validate = ajv.compile({ ...closed, components: closer.components() });
      cache.set(event, validate);
    }
    // Dates and other values reach clients as JSON.
    if (!validate(JSON.parse(JSON.stringify(payload)))) mismatch("event " + event, validate.errors);
  };
}
