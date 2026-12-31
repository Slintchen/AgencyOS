// Turns declared routes into the public contract. Free of module code and rules data, so the
// server can fit the published contract to the modules it runs without loading either.
import type { ZodType } from "zod";
import { z } from "zod";
import { bundledModules } from "./modules.js";
import { offlineModules } from "./offline.js";
import { protocolInfo } from "./protocol.js";
import {
  bool,
  int,
  isOldPath,
  obj,
  ownsPath,
  ref,
  str,
  uuid,
  type AnyModule,
  type ModuleContract,
  type RouteContract,
  type Schema,
} from "./sdk/index.js";
export function jsonBody(input: ZodType, method: string, path: string) {
  const schema = z.toJSONSchema(input, { io: "input", unrepresentable: "any" });
  // Zod's #/$defs/... references belong to this request, not the enclosing OpenAPI
  // document. Give each such schema its own resource URI, also valid when extracted.
  if (schema.$defs)
    schema.$id ??= `urn:agencyos:request:${protocolInfo.contractVersion}:${method}:${encodeURIComponent(path)}`;
  return { required: true, content: { "application/json": { schema } } };
}
export const dataResponse = (schema: Schema) => ({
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
              info: obj({ title: str, version: str, description: str }),
              servers: ref("JsonValue"),
              paths: { type: "object", additionalProperties: ref("JsonValue") },
              components: ref("JsonValue"),
              "x-socket-io": ref("JsonValue"),
              "x-compatibility": ref("JsonValue"),
            },
            ["openapi", "paths", "components"],
          ),
        },
      },
    },
  },
};

/**
 * Where an operation at an old path of a module that moved (`legacy.routes`) is published
 * now: `/{id}` plus the old path, and the day the old path may be gone.
 */
export function movedTo(modules: readonly AnyModule[], path: string) {
  const module = modules.find((m) => isOldPath(m, path));
  const sunset = module?.legacy?.routes?.sunset;
  return module && sunset ? { path: "/" + module.id + path, sunset } : undefined;
}

/**
 * A route's operation as declared, before `complete` adds what every operation gets. An
 * operation at an old path (`moved`) is deprecated and names its successor and sunset.
 */
export function operationOf(route: RouteContract, moved?: { path: string; sunset: string }) {
  const parameters = [...route.path.matchAll(/\{(\w+)\}/g)].map((match) => ({
    name: match[1],
    in: "path",
    required: true,
    schema: { type: "string" },
  }));
  const operation: Record<string, unknown> = {
    summary: route.summary,
    description: route.description,
    ...(moved ? { deprecated: true, "x-successor": moved.path, "x-sunset": moved.sunset } : {}),
    security: route.public ? [] : [{ bearerAuth: [] }],
    parameters: [...parameters, ...(route.parameters ?? [])],
    responses: {},
  };
  if (route.schema) operation.requestBody = jsonBody(route.schema, route.method, route.path);
  if (route.requestBody) operation.requestBody = route.requestBody;
  return operation;
}

/**
 * Completes one operation from what its route declares: request body (`request` validates it,
 * if any), operation id, retry advice, success and error responses, upload limits.
 */
function complete(
  path: string,
  method: string,
  op: any,
  route: Partial<RouteContract> | undefined,
  request: ZodType | undefined,
) {
  const key = method.toUpperCase() + " " + path;
  if (!route || !route.response === !route.rawResponse)
    throw new Error("Missing response contract " + key);
  if (request) op.requestBody = jsonBody(request, method, path);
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
  if (!op.requestBody && ["post", "put", "patch"].includes(method)) op["x-request-body"] = "none";
  const success = route.rawResponse ?? dataResponse(route.response!);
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
  return op;
}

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
    /** The bundled modules' own Socket.IO events (`contract().events`), after the platform's. */
    events?: Record<string, Schema>;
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
  for (const [path, methods] of Object.entries(document.paths) as [string, Record<string, any>][])
    for (const [method, op] of Object.entries(methods)) {
      const key = method.toUpperCase() + " " + path;
      complete(
        path,
        method,
        op,
        parts.routes.get(key) ?? platformRoutes[key],
        parts.requestSchemas[key],
      );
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
      "table:join": {
        description:
          "Joins the push channel of a table (a Triangle Agency mission, a CoC7 scenario, a generic table: any rules module's table) by its id. Admitted: the table's hosts and players, and observers (platform GMs who neither host nor play there) where the table's rules module allows them; public CoC7 and generic tables allow observers (GET /modules: tables.spectators), unlisted tables and Triangle Agency do not. Invitations and previews do not grant access. Errors: INVALID_TABLE, SESSION_EXPIRED, TABLE_NOT_FOUND, TABLE_UNAVAILABLE (its rules module is not running), TABLE_FORBIDDEN, TABLE_JOIN_SUPERSEDED (a later table:join or table:leave of the same table arrived on this connection before this join was checked; the later one decides). Requires capability tables.push-v1.",
        payload: obj({ tableId: uuid }, ["tableId"]),
        ack: obj({ ok: bool, error: str }, ["ok"]),
      },
      "table:leave": { payload: obj({ tableId: uuid }, ["tableId"]) },
    },
    serverEvents: {
      "message:created": ref("Message"),
      "message:updated": ref("Message"),
      "mission:updated": ref("Mission"),
      "notification:created": ref("Notification"),
      "social:changed": { type: "object", properties: {}, additionalProperties: false },
      "table:message": ref("TableMessage"),
      "tables:changed": obj({ tableId: uuid, module: str }, ["tableId", "module"]),
      "table:rulebooks": obj({ tableId: uuid, module: str }, ["tableId", "module"]),
      "table:tactical": obj({ tableId: str, module: str }, ["tableId", "module"]),
      "table:board": ref("BoardChangeEvent"),
      "table:music": ref("TableMusicSummary"),
      "sheet:changed": obj({ sheetId: uuid, module: str, version: int }, [
        "sheetId",
        "module",
        "version",
      ]),
      ...parts.events,
    },
    audiences: {
      "message:created": "Sockets that joined the mission room (room:join).",
      "message:updated": "Sockets that joined the mission room (room:join).",
      "mission:updated":
        "Only sockets admitted to the mission room. Refresh mission lists by REST. No GM notes, chaos or settlement.",
      "notification:created":
        "Only the recipient’s connections for the matching company. Set auth.taBranchId to the company ID. Omit for HQ, null to opt out.",
      "social:changed":
        "Only the affected account's own connections. Empty notice: fetch GET /social after each notice and on reconnect. Requires capability social.invitations-v1.",
      "table:message":
        "Table channel (table:join) of a table with the platform's chat: a new message or roll, as GET /tables/{id}/messages shows it. Direct bot messages and private replies go only to their recipient. Public texts, public system messages and table rolls: the whole channel, or, for one said in a scene or to a faction (scene or faction not null), those who may read the table's secrets and the players with a visible token in that scene or with characters in that faction; hosts' rolls: those who may read the table's secrets, and the roller; private rolls: the roller. Requires capability tables.chat-v1.",
      "tables:changed":
        "A generic table was created, joined, left, started, ended or handed to another host; fetch GET /tables/{id} (or the list) again. Public tables: every connected socket. Unlisted tables: only the hosts' and current players' own connections. Requires capability tables.generic-v1.",
      "table:rulebooks":
        "Table channel (table:join) of a table with rulebooks enabled, the whole channel: a rulebook was added, changed or removed; fetch GET /tables/{id}/rulebooks again and download only the rulebooks whose sha256 you do not hold. Carries no content. Requires capability tables.rulebooks-v1.",
      "table:tactical":
        "Table channel invalidation only. Re-fetch the caller-specific GET /tables/{id}/tactical and GET /tables/{id}/channels after each notice and rejoin; when a player's scenes or factions changed, drop the messages they no longer read and fetch the history again.",
      "table:board":
        "Table channel (table:join) of a table with the clue board enabled, the whole channel: a change of its clue board, numbered (seq), with the objects it wrote and the ids it removed, as POST /tables/{id}/board/ops answers it. Apply it when seq is one more than the board you hold; ignore it when not newer; when you missed some (seq jumps) fetch GET /tables/{id}/board?since={your seq}. reset: true means the board was cleared. Requires capability tables.board-v1.",
      "table:music":
        "Only sockets that joined this table (table:join) and still have a seat (host or member) at delivery, never spectators. Full current summary, not a command or queue: apply newer versions even across gaps, ignore duplicates and older versions. After joining or reconnecting read GET /tables/{id}/music; refresh an open host queue only when queueVersion changes. Requires tables.push-v1, tables.music-v1 and tables.features.music=true.",
      "sheet:changed":
        "A character sheet was created or changed (its version is now version): to its owner's own connections, joined automatically, and to the table channel (table:join) of every generic table it is at that has not ended, the whole channel. Fetch GET /sheets/{id} (or GET /tables/{id}/sheets) again; what each reader sees differs, so it carries no values. Requires capability sheets.v1.",
      ...Object.fromEntries(
        Object.entries(parts.events ?? {}).map(([name, schema]) => [name, schema.description]),
      ),
    },
    tables: {
      channel: "Joined with table:join({tableId}); admission as described there.",
      audiences: {
        table: "Everyone in the table's channel.",
        seats: "Only current hosts and members at delivery, not observers or former players.",
        secrets:
          "Those who may read the table's secrets: its hosts, and where observers are allowed, platform GMs who have never played there. Someone who plays or ever played at the table, a platform GM included, never receives these.",
        users: "Only the named accounts at the table: whispers and private rolls.",
      },
      checks:
        "Each socket is checked against an event's audience by its access when the event is sent, not when it joined. A socket whose account is no longer at the table (left, or no longer hosts it) is dropped from the channel. Events of one table are delivered in the order they were sent.",
    },
    recovery:
      "Reconnect, re-authenticate, rejoin rooms and tables, fetch REST history, merge by id and committed adjustment count. Broadcast is at-most-once, not a durable delivery receipt. notification:created is scoped by recipient and company; after every connect, fetch GET /notifications/pending, merge by id, and report shown items with POST /notifications/delivered. Table events carry no state a client must keep: after joining (and every reconnect) fetch the views again, then fetch what each notice names. Clients that do not connect a socket, or a server without capability tables.push-v1, poll the REST views instead. table:message views are the same items GET /tables/{id}/messages lists: after (re)joining fetch the latest page and merge by id, ordered by createdAt, then id; roll adjustments show on the next fetch. sheet:changed is a notice: after (re)joining fetch the sheets again, and ignore a notice whose version is not newer than the sheet you hold. table:rulebooks is a notice: after (re)joining fetch the rulebook list again. table:board carries numbered changes: after (re)joining fetch GET /tables/{id}/board?since={the seq you hold} and apply it, then apply pushes in order.",
  };
  document["x-compatibility"] = {
    contractVersion: protocolInfo.contractVersion,
    policy: "docs/api-compatibility.md",
    unknownResponseFields: "ignore",
    unknownEnumValues: "show as unknown and disable unsupported action",
    clientSpecificBusinessRoutes: false,
  };
  return stable(document);
}

// Generated example UUIDs would change on every build; they are left out.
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

/**
 * The contract for a server running `modules`, from `base`, the one built for the bundled
 * modules: drops the operations of bundled modules that are not running and adds what the other
 * modules declare. Loads no module code except those other modules' `contract()`.
 */
export async function contractFor(
  base: any,
  modules: readonly AnyModule[],
  bundled: readonly AnyModule[] = bundledModules,
) {
  const document = structuredClone(base);
  const absent = bundled.filter((m) => !modules.includes(m));
  const ownedByAbsent = (path: string) => absent.some((m) => ownsPath(m, path));
  // A module's own events are named {id}:…; those of bundled modules that do not run go.
  const socket = document["x-socket-io"];
  for (const name of Object.keys(socket.serverEvents))
    if (absent.some((m) => name.startsWith(m.id + ":"))) {
      delete socket.serverEvents[name];
      delete socket.audiences[name];
    }
  for (const path of Object.keys(document.paths))
    if (ownedByAbsent(path)) delete document.paths[path];
  const snapshots: Schema[] = [];
  for (const module of modules) {
    if (bundled.includes(module)) continue;
    const contract = (await module.contract?.()) ?? {};
    addModule(document, module, contract);
    if (module.offline) snapshots.push(offlineSnapshotOf(document, module, contract.offline!));
  }
  // The published snapshot schema covers the bundled modules that run, the others each have
  // their own: a snapshot names one module and holds only that module's resources.
  const published = document.components.schemas.OfflineSnapshot;
  const resource = published.properties.resources.items.properties;
  resource.path.enum = resource.path.enum.filter((path: string) => !ownedByAbsent(path));
  published.properties.module.enum = offlineModules(modules.filter((m) => bundled.includes(m)));
  if (published.properties.module.enum.length) snapshots.unshift(published);
  if (!snapshots.length) {
    // No module offers a snapshot: the server has no snapshot route either.
    delete document.paths["/offline/snapshot"];
    delete document.components.schemas.OfflineSnapshot;
  } else {
    document.components.schemas.OfflineSnapshot =
      snapshots.length === 1 ? snapshots[0] : { anyOf: snapshots };
    document.paths["/offline/snapshot"].get.parameters[0].schema.enum = offlineModules(modules);
  }
  return document;
}

/**
 * The snapshot of one module that is not bundled: the published envelope, the module's id, and
 * each of its resources with the value schema it declared for that path.
 */
function offlineSnapshotOf(
  document: any,
  module: AnyModule,
  resources: NonNullable<ModuleContract["offline"]>,
) {
  const snapshot = structuredClone(document.components.schemas.OfflineSnapshot);
  const items = resources.map(({ path, value }) =>
    obj({ path: { const: path }, value: stable(value) }, ["path", "value"]),
  );
  snapshot.properties.module = { type: "string", enum: [module.id] };
  snapshot.properties.resources = {
    type: "array",
    items: items.length === 1 ? items[0] : { anyOf: items },
  };
  return snapshot;
}

/** Adds one module's own operations and response schemas to a contract. */
export function addModule(document: any, module: AnyModule, contract: ModuleContract) {
  const requests = new Map(Object.entries(contract.requestSchemas ?? {}));
  for (const route of contract.routes ?? []) {
    const key = route.method.toUpperCase() + " " + route.path;
    if (!ownsPath(module, route.path))
      throw new Error(`Module ${module.id} declares ${route.path} outside its route prefixes`);
    if (document.paths[route.path]?.[route.method])
      throw new Error("Operation declared twice: " + key);
    const op = complete(route.path, route.method, operationOf(route), route, requests.get(key));
    (document.paths[route.path] ??= {})[route.method] = stable(op);
    requests.delete(key);
  }
  for (const key of requests.keys())
    throw new Error(
      `Module ${module.id} has a request schema for ${key}, which it does not declare`,
    );
  for (const [name, schema] of Object.entries(contract.schemas ?? {})) {
    if (Object.hasOwn(document.components.schemas, name))
      throw new Error(`Module ${module.id} redeclares the response schema ${name}`);
    document.components.schemas[name] = stable(schema);
  }
  for (const [name, schema] of Object.entries(contract.events ?? {})) {
    if (!name.startsWith(module.id + ":"))
      throw new Error(`Module ${module.id} declares the event ${name}, not named ${module.id}:…`);
    const socket = document["x-socket-io"];
    if (Object.hasOwn(socket.serverEvents, name))
      throw new Error(`Module ${module.id} redeclares the event ${name}`);
    socket.serverEvents[name] = stable(schema);
    socket.audiences[name] = schema.description;
  }
  const resources = contract.offline ?? [];
  if (module.offline && !resources.length)
    throw new Error(`Module ${module.id} offers an offline snapshot but declares no resources`);
  for (const { path } of resources)
    if (!module.offline || !ownsPath(module, path))
      throw new Error(`Module ${module.id} declares the offline resource ${path} it cannot serve`);
}
