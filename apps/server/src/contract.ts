import { requestSchemas } from "./request-schemas.js";
import {
  responseSchemas as schemas,
  ref,
  arr,
  obj,
  str,
  int,
  bool,
  nullable,
  type Schema,
} from "./response-schemas.js";
import { protocolInfo } from "./protocol.js";
import { portraitMaxBytes } from "./coc7/portrait.js";
import { z } from "zod";
const page = (items: Schema, extra: Record<string, Schema> = {}) =>
  obj({ items: arr(items), total: int, offset: int, limit: int, ...extra }, ["items"]);
const data = (schema: Schema) => ({
  description: "Successful response. Fields depend on authenticated viewer permissions.",
  content: { "application/json": { schema: obj({ data: schema }, ["data"]) } },
});
function output(path: string, method: string): Schema {
  const key = method + " " + path;
  if (path === "/openapi.json")
    return obj(
      {
        openapi: str,
        info: obj({ title: str, version: str }),
        paths: { type: "object", additionalProperties: ref("JsonValue") },
        components: ref("JsonValue"),
      },
      ["openapi", "paths", "components"],
    );
  if (path === "/protocol") return ref("Protocol");
  if (path === "/health") return ref("Health");
  if (path === "/offline/snapshot") return ref("OfflineSnapshot");
  if (["/auth/login", "/auth/register"].includes(path)) return ref("Session");
  if (path === "/auth/me") return ref("Me");
  if (path === "/grants") return method === "GET" ? arr(ref("Grant")) : ref("Grant");
  if (path === "/grants/{id}") return ref("Grant");
  if (path === "/auth/logout") return obj({ loggedOut: bool }, ["loggedOut"]);
  if (path === "/catalog") return ref("Catalog");
  if (path === "/dice/rolls" || path === "/dice/rolls/{id}") return ref("DiceRoll");
  if (path === "/auth/quotes") return ref("QuoteCatalog");
  if (path === "/auth/quotes/random") return ref("RandomQuote");
  if (path === "/dashboard") return ref("Dashboard");
  if (path === "/mail/contacts") return arr(ref("Contact"));
  if (path === "/mail")
    return method === "GET" ? page(ref("Mail"), { unreadCount: int }) : ref("Mail");
  if (path.startsWith("/mail/")) return ref("Mail");
  if (path === "/announcements")
    return method === "GET" ? page(ref("Announcement")) : ref("Announcement");
  if (path === "/announcements/pending") return obj({ items: arr(ref("Announcement")) }, ["items"]);
  if (path === "/notifications/pending")
    return obj({ items: arr(ref("Notification")), total: int }, ["items", "total"]);
  if (path === "/notifications/delivered") return obj({ delivered: int }, ["delivered"]);
  if (path.endsWith("/acknowledge"))
    return obj({ acknowledged: bool, announcementId: str }, ["acknowledged", "announcementId"]);
  if (path === "/archives" || path === "/archives/search")
    return page(ref("ArchivePreview"), {
      categories: arr(obj({ id: str, label: str })),
      source: ref("JsonValue"),
      query: str,
    });
  if (path === "/archives/{id}") return ref("Archive");
  if (path === "/documents" || path.endsWith("/documents")) return ref("DocumentAccess");
  if (path.startsWith("/documents/")) return ref("Document");
  if (path === "/gm/characters") return arr(ref("Character"));
  if (path.includes("/qa/spend")) return ref("QaSpend");
  if (path.startsWith("/characters/") || path.startsWith("/gm/characters/"))
    return ref("Character");
  if (path.includes("/reports"))
    return path.endsWith("/reports") ? arr(ref("Report")) : ref("Report");
  if (path.startsWith("/missions"))
    return path === "/missions" && method === "GET" ? arr(ref("Mission")) : ref("Mission");
  if (path.startsWith("/rooms/")) {
    if (path.endsWith("/messages") && method === "GET") return ref("MessagePage");
    if (path.endsWith("/chaos")) return ref("Mission");
    if (path.endsWith("/export")) return ref("JsonValue");
    return path === "/rooms/{id}" ? ref("Room") : ref("Message");
  }
  if (path === "/media") return ref("Media");
  if (path === "/media/{id}") return { type: "string", format: "binary" };
  if (path.endsWith("/combat/options"))
    return obj({ actors: arr(ref("CombatOption")) }, ["actors"]);
  if (path.includes("/combat")) return obj({ combat: nullable(ref("Combat")) }, ["combat"]);
  if (path.endsWith("/messages/updates"))
    return obj({ items: arr(ref(path.includes("/whispers/") ? "Whisper" : "CocMessage")) }, [
      "items",
    ]);
  if (path.endsWith("/dice") || path.endsWith("/retract") || path.endsWith("/luck"))
    return ref(path.includes("/whispers/") ? "Whisper" : "CocMessage");
  if (path === "/coc7/catalog") return ref("CocCatalog");
  if (path === "/coc7/generation-batches") return ref("GenerationBatch");
  if (path === "/coc7/sheet-preview")
    return obj({ assets: ref("Assets"), weapons: arr(nullable(ref("Weapon"))) }, [
      "assets",
      "weapons",
    ]);
  if (path === "/coc7/imports" || path === "/coc7/imports/{id}") return ref("ImportPreview");
  // The portrait route serves image bytes on GET and the updated card on POST and DELETE.
  if (path.endsWith("/portrait") && method === "GET") return { type: "string", format: "binary" };
  if (
    path.startsWith("/coc7/characters") ||
    path.endsWith("/confirm") ||
    path.endsWith("/backpack")
  )
    return path === "/coc7/characters" && method === "GET"
      ? arr(ref("CocCharacter"))
      : ref("CocCharacter");
  if (path === "/coc7/music/account") return ref("MusicAccount");
  if (path.endsWith("/npcs/import-text") || path.endsWith("/npcs/import-image"))
    return ref("NpcPreview");
  if (path.endsWith("/npcs")) return method === "GET" ? arr(ref("Npc")) : ref("Npc");
  if (path.endsWith("/npcs/{npcId}")) return ref("Npc");
  if (path.endsWith("/npcs/{npcId}/rolls")) return ref("CocMessage");
  if (path.includes("/whispers/")) {
    if (path.endsWith("/peers"))
      return arr(obj({ userId: str, name: str, characterName: str, role: str, unread: int }));
    if (path.endsWith("/read")) return obj({ read: bool }, ["read"]);
    return method === "GET"
      ? obj({ items: arr(ref("Whisper")), hasMore: bool }, ["items", "hasMore"])
      : ref("Whisper");
  }
  if (path.endsWith("/music")) return ref("Music");
  if (path.endsWith("/source")) return ref("MusicSource");
  if (path.endsWith("/room")) return ref("CocRoom");
  if (path.endsWith("/messages"))
    return method === "GET"
      ? obj({ items: arr(ref("CocMessage")), hasMore: bool }, ["items", "hasMore"])
      : ref("CocMessage");
  if (path.endsWith("/rolls") || path.endsWith("/images")) return ref("CocMessage");
  if (path.endsWith("/images/{messageId}")) return { type: "string", format: "binary" };
  if (path.endsWith("/export")) return str;
  if (path.startsWith("/coc7/scenarios"))
    return path === "/coc7/scenarios" && method === "GET" ? arr(ref("Scenario")) : ref("Scenario");
  throw new Error("Missing response contract " + key);
}
export function completeContract(document: any) {
  delete document.components.schemas.SuccessEnvelope;
  document.components.schemas.ErrorEnvelope.properties.error.properties.details.items = obj(
    { path: str, message: str },
    ["path", "message"],
  );
  document.info.version = protocolInfo.contractVersion;
  Object.assign(document.components.schemas, schemas);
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
          schema: { type: "string", enum: ["ta", "coc7"] },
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
      const request = requestSchemas[key as keyof typeof requestSchemas];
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
      const result = output(path, method.toUpperCase());
      const create =
        method === "post" &&
        (path === "/auth/register" ||
          path === "/missions" ||
          path === "/media" ||
          path === "/announcements" ||
          path === "/mail" ||
          path.endsWith("/messages") ||
          path.endsWith("/rolls") ||
          path.endsWith("/images") ||
          path.endsWith("/dice") ||
          path === "/coc7/characters" ||
          path.endsWith("/portrait") ||
          path === "/coc7/imports" ||
          path.endsWith("/confirm") ||
          path === "/coc7/generation-batches" ||
          path === "/coc7/scenarios" ||
          path === "/grants" ||
          path.endsWith("/npcs"));
      op.responses = { [create ? "201" : "200"]: data(result) };
      if (
        create &&
        (["/announcements", "/mail", "/coc7/characters", "/grants"].includes(path) ||
          path.endsWith("/dice"))
      )
        op.responses["200"] = data(result);
      // A temporary GM's settlement is accepted but waits for a platform GM.
      if (path === "/missions/{id}/finalize") op.responses["202"] = data(result);
      if (path === "/openapi.json")
        op.responses["200"] = {
          description: "OpenAPI document without data envelope",
          content: { "application/json": { schema: result } },
        };
      for (const code of ["400", "401", "403", "404", "409", "413", "415", "429", "500", "503"])
        op.responses[code] = { $ref: "#/components/responses/Error" };
      const upload =
        path === "/media" ||
        path === "/coc7/imports" ||
        path.endsWith("/npcs/import-image") ||
        path.endsWith("/portrait") ||
        path.endsWith("/images");
      if (upload && method === "post") {
        const max =
          path === "/media"
            ? 8 * 1024 * 1024
            : path.endsWith("/images")
              ? 1024 * 1024
              : path.endsWith("/portrait")
                ? portraitMaxBytes
                : 4 * 1024 * 1024; // XLSX imports and NPC images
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
      if (
        method === "get" &&
        (path === "/media/{id}" ||
          path.endsWith("/images/{messageId}") ||
          path.endsWith("/portrait"))
      ) {
        op.responses["200"] = {
          description: "Authenticated image bytes; never JSON. Bearer header required.",
          content: Object.fromEntries(
            ["image/png", "image/jpeg", "image/webp", "image/gif"].map((m) => [
              m,
              { schema: { type: "string", format: "binary" } },
            ]),
          ),
        };
      }
      if (path.endsWith("/export")) {
        op.responses["200"] = {
          description:
            "Authenticated record export. CoC whispers: excluded until completion; after completion KP sees all, players only their own.",
          content: {
            "text/plain": { schema: str },
            ...(path.startsWith("/rooms/")
              ? {
                  "application/json": {
                    schema: obj(
                      {
                        mission: obj({ id: str, code: str, name: str }, ["id", "code", "name"]),
                        messages: arr(ref("Message")),
                      },
                      ["mission", "messages"],
                    ),
                  },
                }
              : {}),
          },
          headers: {
            "Content-Disposition": { schema: str },
            "X-Export-Truncated": { schema: str },
          },
        };
      }
      const cursor = path.endsWith("/messages") && path.startsWith("/coc7/");
      if (cursor)
        op.parameters = [
          ...(op.parameters ?? []),
          {
            name: "before",
            in: "query",
            schema: { type: "string", format: "uuid" },
            description: "Oldest visible message ID; not a timestamp. Fixed page size 100.",
          },
        ];
      if (path.endsWith("/images") && method === "post")
        op.parameters = [
          ...(op.parameters ?? []),
          {
            name: "presentation",
            in: "query",
            schema: { type: "string", enum: ["bubble", "narration"] },
          },
          ...(path.startsWith("/coc7/")
            ? [{ name: "npcId", in: "query", schema: { type: "string", format: "uuid" } }]
            : []),
        ];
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
