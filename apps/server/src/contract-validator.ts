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

/**
 * The published schemas leave objects open (`additionalProperties: true`) so that clients ignore
 * fields added later. Checked here, every object that lists its properties is closed instead: a
 * response or pushed event carrying a field its schema does not describe fails, so every view
 * hands out only what the contract documents.
 */
export function closed(schema: any): any {
  if (Array.isArray(schema)) return schema.map(closed);
  if (!schema || typeof schema !== "object") return schema;
  const out = Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, closed(v)]));
  if (
    schema.properties &&
    typeof schema.properties === "object" &&
    Object.keys(schema.properties).length &&
    (schema.additionalProperties === true || schema.additionalProperties === undefined)
  )
    out.additionalProperties = false;
  return out;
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
  const components = closed((openapi as any).components);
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
      validate = ajv.compile({ ...closed(schema), components });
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
  const components = closed((openapi as any).components);
  const events = (openapi as any)["x-socket-io"]?.serverEvents ?? {};
  return (event: string, payload: unknown) => {
    if (!Object.hasOwn(events, event)) throw new Error("Undocumented Socket.IO event " + event);
    let validate = cache.get(event);
    if (!validate) {
      validate = ajv.compile({ ...closed(events[event]), components });
      cache.set(event, validate);
    }
    // Dates and other values reach clients as JSON.
    if (!validate(JSON.parse(JSON.stringify(payload)))) mismatch("event " + event, validate.errors);
  };
}
