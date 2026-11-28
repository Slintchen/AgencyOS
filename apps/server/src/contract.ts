import type { ZodType } from "zod";
import { ref, obj, str, bool, type RouteContract, type Schema } from "./sdk/index.js";
import { protocolInfo } from "./protocol.js";
import { z } from "zod";
const data = (schema: Schema) => ({
  description: "Successful response. Fields depend on authenticated viewer permissions.",
  content: { "application/json": { schema: obj({ data: schema }, ["data"]) } },
});
// The platform's own operations that are not listed with the others.
const platformRoutes: Record<string, Partial<RouteContract>> = {
  "GET /protocol": { response: ref("Protocol") },
  "GET /offline/snapshot": { response: ref("OfflineSnapshot") },
  "GET /openapi.json": {
    rawResponse: {
      description: "OpenAPI document without data envelope",
      content: {
        "application/json": {
          schema: obj(
            {
              openapi: str,
              info: obj({ title: str, version: str }),
              paths: { type: "object", additionalProperties: ref("JsonValue") },
              components: ref("JsonValue"),
            },
            ["openapi", "paths", "components"],
          ),
        },
      },
    },
  },
};
/**
 * Completes a contract document: every operation's request body, statuses and responses come
 * from what its route declares, and `offlineModules` are the modules offering a snapshot.
 */
export function completeContract(
  document: any,
  parts: {
    routes: ReadonlyMap<string, RouteContract>;
    requestSchemas: Record<string, ZodType>;
    schemas: Record<string, Schema>;
    offlineModules: readonly string[];
  },
) {
  delete document.components.schemas.SuccessEnvelope;
  document.components.schemas.ErrorEnvelope.properties.error.properties.details.items = obj(
    { path: str, message: str },
    ["path", "message"],
  );
  document.info.version = protocolInfo.contractVersion;
  Object.assign(document.components.schemas, parts.schemas);
  document.paths["/protocol"] = {
    get: {
      summary: "Language-neutral version and capability negotiation",
      security: [],
      responses: {},
    },
  };
  document.paths["/offline/snapshot"] = {
    get: {
      summary: "Explicit authenticated read-only offline export; clear on logout and expiry",
      parameters: [
        {
          name: "module",
          in: "query",
          required: true,
          schema: { type: "string", enum: [...parts.offlineModules] },
        },
      ],
      responses: {},
    },
  };
  document.paths["/openapi.json"] = {
    get: { summary: "Complete OpenAPI 3.1 contract", security: [], responses: {} },
  };
  for (const [path, methods] of Object.entries(document.paths) as [string, Record<string, any>][]) {
    for (const [method, op] of Object.entries(methods)) {
      const key = method.toUpperCase() + " " + path;
      const route: Partial<RouteContract> | undefined =
        parts.routes.get(key) ?? platformRoutes[key];
      if (!route || !route.response === !route.rawResponse)
        throw new Error("Missing response contract " + key);
      const request = parts.requestSchemas[key];
      if (request)
        op.requestBody = {
          required: true,
          content: {
            "application/json": {
              schema: z.toJSONSchema(request, { io: "input", unrepresentable: "any" }),
            },
          },
        };
      op.operationId =
        method +
        "_" +
        path
          .replace(/[{}]/g, "")
          .replace(/[^a-zA-Z0-9]+/g, "_")
          .replace(/^_|_$/g, "");
      op["x-request-idempotency"] = /operationId/.test(JSON.stringify(op.requestBody))
        ? "operationId; replay identical body only"
        : "No generic automatic retry; reconcile server state first";
      if (!op.requestBody && ["post", "put", "patch"].includes(method))
        op["x-request-body"] = "none";
      const success = route.rawResponse ?? data(route.response!);
      op.responses = Object.fromEntries((route.status ?? ["200"]).map((code) => [code, success]));
      for (const code of ["400", "401", "403", "404", "409", "413", "415", "429", "500", "503"])
        op.responses[code] = { $ref: "#/components/responses/Error" };
      const max = route.upload;
      if (max) {
        op.requestBody = {
          required: true,
          content: {
            "multipart/form-data": {
              schema: obj(
                {
                  file: {
                    type: "string",
                    format: "binary",
                    description: `Maximum ${max} bytes; file signature checked.`,
                  },
                },
                ["file"],
              ),
            },
          },
        };
        op["x-max-file-bytes"] = max;
        delete op["x-request-body"];
      }
    }
  }
  document["x-socket-io"] = {
    path: "/socket.io",
    namespace: "/",
    socketIoProtocol: 5,
    engineIoProtocol: 4,
    authentication: { handshake: { auth: { token: "opaque bearer token" } } },
    clientEvents: {
      "room:join": {
        payload: obj({ roomId: str }, ["roomId"]),
        ack: obj({ ok: bool, error: str }, ["ok"]),
      },
      "room:leave": { payload: obj({ roomId: str }, ["roomId"]) },
    },
    serverEvents: {
      "message:created": ref("Message"),
      "message:updated": ref("Message"),
      "mission:updated": ref("Mission"),
      "notification:created": ref("Notification"),
    },
    recovery:
      "Reconnect, re-authenticate, rejoin, fetch REST history, merge by id and committed adjustment count. Broadcast is at-most-once, not a durable delivery receipt. CoC uses REST polling instead. notification:created goes only to the recipient's own connections, joined automatically; after every connect, fetch GET /notifications/pending, merge by id, and report shown items with POST /notifications/delivered.",
  };
  document["x-compatibility"] = {
    contractVersion: protocolInfo.contractVersion,
    policy: "docs/api-compatibility.md",
    unknownResponseFields: "ignore",
    unknownEnumValues: "show as unknown and disable unsupported action",
    clientSpecificBusinessRoutes: false,
  };
  function stable(value: any): any {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value)
          .filter(
            ([k, v]) =>
              !(k === "default" && typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(v)),
          )
          .map(([k, v]) => [k, stable(v)]),
      );
    return value;
  }
  return stable(document);
}
