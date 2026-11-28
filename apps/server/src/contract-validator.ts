// Opt-in developer verification only; not a response serializer and never changes production projections.
import Ajv from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import type { FastifyInstance } from "fastify";
import type { PublishedContract } from "./rule-readiness.js";
const ajv = new (Ajv as any)({ strict: false, allErrors: true });
(addFormats as any)(ajv);
export function registerContractValidator(app: FastifyInstance, openapi: PublishedContract) {
  // Per server: servers with other modules check the same route against other contracts.
  const cache = new Map();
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
      validate = ajv.compile({ ...schema, components: (openapi as any).components });
      cache.set(key, validate);
    }
    if (!validate(JSON.parse(String(payload)))) {
      console.error(
        "CONTRACT_MISMATCH " + key + " " + JSON.stringify(validate.errors?.slice(0, 3)),
      );
      throw new Error("Response violates public contract: " + key);
    }
    return payload;
  });
}
