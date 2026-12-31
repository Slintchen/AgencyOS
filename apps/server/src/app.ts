import { registerDiceBridge } from "./platform/dice-bridge.js";
import { registerCharacterPacks } from "./platform/character-packs.js";
import { hostingPolicies, registerAdmin } from "./platform/admin.js";
import { createRegistration } from "./platform/registration.js";
import { registrationCodeRequest } from "./platform/registration-contract.js";
import { sdkRuntime } from "./platform/sdk-packages.js";
import { registerSdkWeb, webRoute } from "./platform/sdk-web.js";
import { packageModule, packagesOf } from "./platform/module-packages.js";
import type { MailDelivery } from "./platform/sender.js";
import { protocolFor } from "./protocol.js";
import { registerOffline } from "./offline.js";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import { MongoClient, MongoServerError } from "mongodb";
import { Server } from "socket.io";
import { randomUUID, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z, ZodError } from "zod";
import { createMailQueries, registerMail } from "./mail.js";
import { registerNotifications, userRoom } from "./notifications.js";
import { createNotificationOutbox } from "./notification-outbox.js";
import { createAnnouncementQueries, registerAnnouncements } from "./announcements.js";
import { registerQuotes } from "./quotes.js";
import { bundledThemes } from "./themes.js";
import {
  defaultThemeOf,
  loadThemes,
  registerThemes,
  themesFromEnvironment,
} from "./platform/themes.js";
import { proxyTrust } from "./proxy.js";
import {
  registerUnavailableRoutes,
  RulesUnavailable,
  startedModules,
  type PublishedContract,
} from "./rule-readiness.js";
import { ApiError } from "./platform/errors.js";
import { readBrowserSession, setBrowserSession } from "./platform/browser-session.js";
import {
  type AuthUser,
  type UserDoc,
  publicUser,
  hashPassword,
  verifyPassword,
  tokenHash,
  registerSchema,
  loginSchema,
  accountDirectory,
  accountProfile,
  profilePatchSchema,
  passwordChangeSchema,
} from "./platform/accounts.js";
import { createDiceService, registerDiceRoutes } from "./platform/dice/index.js";
import { autoCombat } from "./sdk/auto-combat.js";
import { createTableService } from "./platform/tables.js";
import { createScenarioStudio } from "./platform/scenario-studio.js";
import { createTableChannel } from "./platform/realtime.js";
import { createGrantService, registerGrantRoutes } from "./platform/grants.js";
import {
  createGenericTables,
  registerGenericTableRoutes,
  supportsMulticlass,
} from "./platform/generic-tables.js";
import {
  featuresOf,
  installedFromEnvironment,
  loadInstalledModules,
  moduleList,
  sheetsOf,
  spectatorsOf,
} from "./platform/modules.js";
import { createTableChat, registerTableChatRoutes, type TableChat } from "./platform/table-chat.js";
import {
  createTableRulebooks,
  registerTableRulebookRoutes,
  type TableRulebooks,
} from "./platform/table-rulebooks.js";
import { createTokenLibrary, registerTokenLibraryRoutes } from "./platform/token-library.js";
import {
  moduleBoard,
  moduleVisibleTokens,
  registerTactical,
  tacticalCards,
  tacticalMaps,
  type StoredMap,
} from "./platform/table-tactical.js";
import {
  createSceneChat,
  inChannel,
  registerSceneChatRoutes,
  type SceneChat,
} from "./platform/scene-chat.js";
import { createTableBoards, registerTableBoardRoutes } from "./platform/table-board.js";
import { registerTableMusic, omitMusicCandidate } from "./platform/music/http.js";
import { loadMusicLibrary } from "./platform/music/library.js";
import { withNetease } from "./platform/music/public-music.js";
import { omitNeteaseCandidate } from "./platform/music/omit-netease.js";
import {
  createTableMusic,
  type MusicCandidate,
  type TableMusic,
} from "./platform/music/runtime.js";
import { legacySheetCollection, migrateLegacySheets } from "./platform/sheet-migration.js";
import {
  createSheetRouter,
  registerSheetRoutes,
  type ModuleSheetsEntry,
  type SheetRouter,
} from "./platform/sheets.js";
import { legacyCollections, moduleStorage } from "./platform/storage.js";
import {
  communicationsPath,
  companyCommunications,
  companyRoom,
  prepareCommunications,
} from "./company-communications.js";
import {
  bundledModules,
  companyDirectory,
  investigationRooms,
  legacyMusicOwner,
} from "./modules.js";
import { registerSocial } from "./platform/social.js";
import { contractFor } from "./contract.js";
import {
  createModuleRegistry,
  oldPathOf,
  type AnyModule,
  createSheetStore,
  type ModuleContext,
  type ModuleDice,
  type ModuleOptions,
  type ModuleSheets,
  type ModuleStorage,
  type SheetPlatform,
} from "./sdk/index.js";

// `req.user` and `req.sessionId` are declared with the module SDK, for module routes as well.
type SessionDoc = {
  _id: string;
  userId: string;
  expiresAt: Date;
  createdAt: Date;
  browserPersistent?: true;
  passwordRevision?: string;
};

// Modules add their own options to ModuleOptions (declaration merging), as Triangle Agency does.
export interface AppOptions extends ModuleOptions {
  mongoUri?: string;
  dbName?: string;
  webOrigin?: string;
  logger?: boolean;
  sessionDays?: number;
  /** Test delivery transport. Production always uses TLS SMTP. */
  mailDelivery?: MailDelivery;
  /** Only tests may inject arbitrary providers. Production sources are operator-configured. */
  tableMusicCandidate?: MusicCandidate;
  /** The standalone server schedules an orderly rebuild after acknowledging an SDK install. */
  reloadApi?: () => void;
  /**
   * Open hosting (multi-GM mode): every signed-in user may start tables in modules that support
   * it and hosts only their own. Defaults to OPEN_HOSTING=true in the environment; off otherwise.
   */
  openHosting?: boolean;
  /**
   * Keep a generic table's rulebooks on the server when it ends (they are removed otherwise).
   * Defaults to AGENCY_KEEP_RULEBOOKS_AFTER_END=true in the environment; off otherwise.
   */
  keepRulebooksAfterEnd?: boolean;
  /** The most bytes of rulebooks one table holds (tests set less than the 100 MB default). */
  rulebookTableBytes?: number;
  /** The rules modules to run, in order. Defaults to the registry in modules.ts. */
  modules?: readonly AnyModule[];
  /**
   * Modules the deployer installs besides `modules`, run after them: entry files (relative to the
   * platform's root folder) or package names to import, or manifests. Defaults to the
   * comma-separated AGENCY_MODULES in the environment. One that cannot be loaded, or that fails
   * a check (its SDK version, a clash with another module), is refused and listed with the
   * reason by `GET /modules`; the server runs without it.
   */
  installed?: readonly (string | AnyModule)[];
  /**
   * Themes the deployer installs besides the bundled ones: theme folders (relative to the
   * platform's root folder), each holding a theme.json. Defaults to the comma-separated
   * AGENCY_THEMES in the environment. One that cannot be read or fails a check is refused and
   * logged; the server runs without it.
   */
  themes?: readonly string[];
  /**
   * The theme clients show until a user picks one. Defaults to AGENCY_DEFAULT_THEME, and to the
   * first bundled theme when no theme has that id.
   */
  defaultTheme?: string;
}

/** What a start has opened so far; closed again when the start fails part-way. */
type Opened = {
  app?: FastifyInstance;
  client?: MongoClient;
  io?: Server;
  dice?: { stop(): void };
  generic?: { stop(): Promise<void> };
  sdk?: ReturnType<typeof sdkRuntime>;
};

export async function buildApp(options: AppOptions = {}) {
  const opened: Opened = {};
  try {
    return await assembleApp(options, opened);
  } catch (error) {
    // A start that fails after connecting would otherwise leave the database client (and the
    // Socket.IO server) open, and the process would never exit. The app is closed first, so the
    // hooks added so far (a module's own cleanup) run while the database is still there. Each
    // step runs even when an earlier one fails; the start's own error is the one reported.
    const steps = [
      () => opened.app?.close(),
      () => opened.dice?.stop(),
      () => opened.generic?.stop(),
      () => opened.io?.close(),
      () => opened.client?.close(),
      () => opened.sdk?.close(),
    ];
    for (const step of steps)
      try {
        await step();
      } catch {
        // Close the rest all the same.
      }
    throw error;
  }
}

async function assembleApp({ tableMusicCandidate, ...options }: AppOptions, opened: Opened) {
  const catalog = process.env.AGENCY_MUSIC_CATALOG;
  const injected = process.env.NODE_ENV === "test" ? tableMusicCandidate : undefined;
  const library = !injected && catalog ? await loadMusicLibrary(catalog) : undefined;
  const mode = process.env.AGENCY_MUSIC_NETEASE;
  const invalidMode = !!mode && mode !== "public";
  const candidate: MusicCandidate | undefined =
    injected ??
    (mode === "public"
      ? withNetease(library)
      : (library ?? (invalidMode ? { disabled: true } : undefined)));
  const client = new MongoClient(
    options.mongoUri ?? process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/triangle_agency",
    { serverSelectionTimeoutMS: 5000 },
  );
  opened.client = client;
  await client.connect();
  const db = client.db(options.dbName);

  const built = options.modules ?? bundledModules;
  let installed = await loadInstalledModules(options.installed ?? installedFromEnvironment());
  const packages = packagesOf(db);
  const sdk = (opened.sdk = sdkRuntime(db));
  for await (const doc of packages.find().sort({ createdAt: 1, _id: 1 })) {
    if (doc.sdkPackage) {
      const before = createModuleRegistry(built, { bundled: bundledModules, installed });
      installed.push(await sdk.load(doc, installed.length, before));
      continue;
    }
    try {
      const manifest = packageModule(doc.json);
      if (manifest.id !== doc._id) throw new Error("Module id mismatch");
      installed.push({ index: installed.length, manifest });
    } catch {
      installed.push({
        index: installed.length,
        manifest: { id: doc._id },
        refusal: { code: "MODULE_INVALID", message: "模块包清单无效。" },
      });
    }
  }
  let registry = createModuleRegistry(built, { bundled: bundledModules, installed });
  // Names the bundled modules older than the SDK keep, refused to every other module also when
  // the module keeping them does not run.
  const legacy = legacyCollections(bundledModules);
  // The build verifies the published contract, made for the bundled modules. A server running
  // exactly those serves it as it is; any other server drops what its missing bundled modules
  // serve and adds what its other modules declare. Neither loads module code or rules data.
  const published: PublishedContract = JSON.parse(
    await readFile(new URL("../../../contracts/openapi-v1.json", import.meta.url), "utf8"),
  );
  // An installed module whose contract cannot join the others' (a route outside its prefixes,
  // a schema or event another module declares, a contract() that throws) is refused too. Refusing
  // one may let another installed module pass the registry (an id or prefix it no longer
  // shares), whose contract is then checked in turn, until nothing changes.
  for (;;) {
    const accepted = [...built];
    const refusals = new Map<number, string>();
    for (const entry of installed) {
      const module = registry.modules.find((m) => m === entry.manifest);
      if (!module || !registry.installed(module)) continue;
      // Data-only modules add no routes, schema, events or offline views.
      if (!module.contract && !module.offline) {
        accepted.push(module);
        continue;
      }
      try {
        await contractFor(published, [...accepted, module]);
        accepted.push(module);
      } catch (error) {
        refusals.set(
          entry.index,
          `Module ${module.id} declares a contract the server cannot publish: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    if (!refusals.size) break;
    installed = installed.map((entry) =>
      refusals.has(entry.index)
        ? {
            ...entry,
            refusal: { code: "MODULE_INVALID" as const, message: refusals.get(entry.index)! },
          }
        : entry,
    );
    registry = createModuleRegistry(built, { bundled: bundledModules, installed });
  }
  const openapi: PublishedContract =
    registry.modules.length === bundledModules.length &&
    registry.modules.every((m, i) => m === bundledModules[i])
      ? published
      : await contractFor(published, registry.modules);
  if (!candidate) omitMusicCandidate(openapi);
  else if (!candidate.netease) omitNeteaseCandidate(openapi);
  const app = Fastify({
    logger: options.logger ?? true,
    bodyLimit: 128 * 1024,
    trustProxy: proxyTrust(process.env.TRUST_PROXY),
  });
  opened.app = app;
  if (invalidMode) app.log.error("Invalid AGENCY_MUSIC_NETEASE. NetEase playback is disabled.");
  if (library && !library.source)
    app.log.error("Invalid AGENCY_MUSIC_CATALOG. Administrator library is unavailable.");
  // Installed modules the server does not run: why, for the deployer (`GET /modules` says it too).
  for (const entry of installed)
    if (entry.loadError !== undefined)
      app.log.error(
        { err: entry.loadError, installed: entry.index + 1 },
        "An installed rules module could not be loaded",
      );
  for (const refused of registry.refused)
    app.log.error(
      { installed: refused.index + 1, code: refused.code },
      `Installed rules module refused: ${refused.message}`,
    );
  const themes = await loadThemes(bundledThemes, options.themes ?? themesFromEnvironment());
  for (const refused of themes.refused)
    app.log.error({ theme: refused.entry }, `Installed theme refused: ${refused.message}`);
  const wantedTheme = options.defaultTheme ?? (process.env.AGENCY_DEFAULT_THEME || undefined);
  const defaultTheme = defaultThemeOf(themes.themes, wantedTheme);
  if (wantedTheme && wantedTheme !== defaultTheme)
    app.log.error(`The default theme ${wantedTheme} is not installed; using ${defaultTheme}`);
  // A module that moved under /{id} keeps its old paths for exactly the operations the served
  // contract lists there as deprecated: each is an alias of the route at its new path.
  const deprecated = new Set<string>();
  for (const [path, operations] of Object.entries(openapi.paths))
    for (const [method, op] of Object.entries(operations))
      if ((op as { deprecated?: boolean }).deprecated) deprecated.add(method + " " + path);
  const started = startedModules(app, (module, method, url) => {
    if (!url.startsWith("/api/v1/")) return undefined;
    const old = oldPathOf(module, url.slice("/api/v1".length));
    const path = old?.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
    return path && deprecated.has(method.toLowerCase() + " " + path) ? "/api/v1" + old : undefined;
  });
  const ready = (id: string) => {
    const module = registry.get(id);
    return !!module && started.ready(module);
  };
  // Every event pushed to clients is one the served contract lists; under contract validation
  // its payload is also checked against the listed schema.
  const servedEvents = new Set(
    Object.keys(
      (openapi as { "x-socket-io"?: { serverEvents?: object } })["x-socket-io"]?.serverEvents ?? {},
    ),
  );
  let checkEvent: ((event: string, payload: unknown) => void) | undefined;
  if (process.env.AGENCY_VALIDATE_CONTRACT === "1" && process.env.NODE_ENV !== "production") {
    const validator = await import("./contract-validator.js");
    validator.registerContractValidator(app, openapi);
    checkEvent = validator.eventValidator(openapi);
  }
  const pushed = (event: string, payload: unknown) => {
    if (!servedEvents.has(event))
      throw new Error(`The Socket.IO event ${event} is not in the served contract`);
    checkEvent?.(event, payload);
  };
  const users = db.collection<UserDoc>("users");
  const sessions = db.collection<SessionDoc>("sessions");

  await Promise.all([
    users.createIndex({ email: 1 }, { unique: true }),
    sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    sessions.createIndex({ userId: 1 }),
  ]);
  const origins = (
    options.webOrigin ??
    process.env.WEB_ORIGIN ??
    "http://localhost:5173,http://127.0.0.1:5173"
  )
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  await app.register(cors, {
    origin: origins,
    credentials: false,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Dice-Bridge-Token",
      "X-Table-Admission",
      "X-TA-Branch",
      "X-Dice-Bridge-Channels",
    ],
    // A page on an allowed origin may read that a route is deprecated (the onSend hook below).
    exposedHeaders: ["Deprecation", "Sunset", "Link", "X-Channel-Scope"],
  });
  // An oversized file is cut short and marked `truncated` instead of throwing. Each upload route
  // checks that flag and answers its own documented 413 error (IMAGE_TOO_LARGE,
  // COC_XLSX_TOO_LARGE, ...); a thrown plugin error would only reach the generic REQUEST_ERROR.
  // Every route reading a file must check it, with a code used for no other status.
  await app.register(multipart, {
    limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 3, parts: 4 },
    throwFileSizeLimit: false,
  });
  // Route limits run after authentication. Signed-in requests are counted per account and rules
  // module, so polling in one module cannot use up another module's allowance, and players behind
  // one network address do not share an allowance. Anonymous requests are counted per address.
  await app.register(rateLimit, {
    max: 180,
    timeWindow: "1 minute",
    keyGenerator: (req) => {
      if (!req.user) return `address:${req.ip}`;
      // The offline snapshot names its rules module in the query instead of the path. A missing
      // or unknown value counts as platform; the snapshot handler still validates the query.
      const module =
        req.routeOptions.url === "/api/v1/offline/snapshot"
          ? registry.get((req.query as { module?: unknown }).module)
          : registry.forRoute(req.routeOptions.url);
      return `user:${req.user.id}:${module?.id ?? "platform"}`;
    },
  });
  // A ceiling per network address, checked before the session lookup, so floods (including ones
  // with made-up tokens) are refused first. It leaves room for a group playing from one address.
  const addressLimit = app.createRateLimit({
    max: 1000,
    timeWindow: "1 minute",
    keyGenerator: (req) => req.ip,
  });
  app.addHook("onRequest", async (req, reply) => {
    const limit = await addressLimit(req);
    if (!limit.isAllowed && limit.isExceeded) {
      reply.header("retry-after", limit.ttlInSeconds);
      // The error handler answers this exactly like the route limits' own 429.
      throw Object.assign(new Error("Too many requests from this address"), { statusCode: 429 });
    }
  });
  // The old path of a module that moved answers as its new path does and says it is deprecated
  // (docs/api-compatibility.md): since when (RFC 9745), until when it stays (RFC 8594), and the
  // path to use instead. Also on its errors, 401 and 503 included.
  app.addHook("onSend", async (req, reply, payload) => {
    const old = registry.oldRoute(req.routeOptions.url);
    if (old) {
      // The same request at the new path. A Link target holds no spaces, quotes or angle
      // brackets and only ASCII; anything else in the request URL is percent-encoded.
      const successor = `/api/v1/${old.module.id}${req.url.slice("/api/v1".length)}`.replace(
        /[^!-~]|[<>"]/g,
        (c) =>
          [...Buffer.from(c)]
            .map((b) => "%" + b.toString(16).toUpperCase().padStart(2, "0"))
            .join(""),
      );
      reply
        .header("Deprecation", `@${old.deprecated.getTime() / 1000}`)
        .header("Sunset", old.sunset.toUTCString())
        .header("Link", `<${successor}>; rel="successor-version"`);
    }
    return payload;
  });
  app.decorateRequest("user", null as unknown as AuthUser);
  app.decorateRequest("sessionId", "");
  // A module's Socket.IO room, joined with room:join once the module admits the user.
  const roomOf = (roomId: string) => `room:${roomId}`;
  const io = new Server(app.server, {
    cors: { origin: origins, credentials: false },
    maxHttpBufferSize: 16 * 1024,
  });
  opened.io = io;

  async function activeSession(sessionId: string) {
    const session = await sessions.findOne({
      _id: sessionId,
      expiresAt: { $gt: new Date() },
    });
    if (!session) throw new ApiError(401, "SESSION_EXPIRED", "登录已失效，请重新登录。");
    const user = await users.findOne({ _id: session.userId });
    if (!user) throw new ApiError(401, "UNAUTHENTICATED", "员工档案不存在。");
    const change = user.passwordChange;
    // Other sessions expire at the same write as the password change, including a delayed login.
    if (change && change.revision !== session.passwordRevision && change.sessionId !== session._id)
      throw new ApiError(401, "SESSION_EXPIRED", "登录已失效，请重新登录。");
    return { user: publicUser(user), session };
  }

  async function authenticate(token: string | undefined) {
    if (!token || !/^[A-Za-z0-9_-]{40,100}$/.test(token))
      throw new ApiError(401, "UNAUTHENTICATED", "请先完成员工登录。");
    return activeSession(tokenHash(token));
  }
  // Operations served without sign-in, by method and route, exactly as the contract declares
  // them (`security: []`). HEAD is answered by the GET route. A request no route serves is
  // answered 404 without sign-in where its path is public for some method, 401 otherwise.
  const publicOperations = new Set<string>();
  const publicPaths: RegExp[] = [];
  for (const [path, operations] of Object.entries(openapi.paths)) {
    const open = Object.entries(operations).filter(
      ([, op]) => (op as { security?: unknown[] }).security?.length === 0,
    );
    if (!open.length) continue;
    const route = "/api/v1" + path.replace(/\{([^}]+)\}/g, ":$1");
    for (const [method] of open) publicOperations.add(method.toUpperCase() + " " + route);
    const pattern = ("/api/v1" + path).replace(/[.*+?^$()|[\]\\]/g, "\\$&");
    publicPaths.push(new RegExp("^" + pattern.replace(/\{[^}]+\}/g, "[^/]+") + "$"));
  }
  const isPublic = (req: FastifyRequest) => {
    const route = req.routeOptions.url;
    if (route === webRoute && (req.method === "GET" || req.method === "HEAD")) return true;
    if (route === undefined) return publicPaths.some((p) => p.test(req.url.split("?")[0]));
    return publicOperations.has((req.method === "HEAD" ? "GET" : req.method) + " " + route);
  };
  app.addHook("onRequest", async (req) => {
    if (req.method === "OPTIONS") return;
    if (!isPublic(req)) {
      const match = req.headers.authorization?.match(/^Bearer (\S+)$/);
      const auth = await authenticate(match?.[1]);
      req.user = auth.user;
      req.sessionId = auth.session._id;
      // Hide the table before a feature-specific handler can reveal its module or status.
      // Admission itself goes through the module's own atomic, source-checked join.
      const route = req.routeOptions.url;
      if (route?.startsWith("/api/v1/tables/:id/") && route !== "/api/v1/tables/:id/join") {
        const { id } = req.params as { id: string };
        const hidden = await tables.collection.findOne(
          { _id: id, unlisted: true },
          { projection: { _id: 1 } },
        );
        if (hidden && !(await tables.seats(id))?.of(req.user).viewer)
          throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
      }
    }
    const module = registry.forRoute(req.routeOptions.url);
    if (module) started.require(module);
  });
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof RulesUnavailable) reply.header("Cache-Control", "private, no-store");
    if (error instanceof ApiError)
      return reply.code(error.status).send({ error: { code: error.code, message: error.message } });
    if (error instanceof ZodError)
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "提交内容不符合字段要求。",
          details: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        },
      });
    if (error instanceof MongoServerError && error.code === 11000)
      return reply
        .code(409)
        .send({ error: { code: "DUPLICATE", message: "该邮箱、任务代号或档案已经存在。" } });
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500)
      return reply.code(status).send({
        error: {
          code: "REQUEST_ERROR",
          message:
            status === 429
              ? "请求过于频繁，请稍后重试。"
              : status === 413
                ? "图片或请求内容超过大小限制。"
                : "请求无法处理，请检查提交内容。",
        },
      });
    req.log.error(error);
    return reply
      .code(500)
      .send({ error: { code: "INTERNAL_ERROR", message: "机构系统暂时无法处理该请求。" } });
  });

  async function sessionFor(user: UserDoc, keepSignedIn = false) {
    const token = randomBytes(32).toString("base64url");
    const createdAt = new Date();
    const expiresAt = new Date(
      createdAt.getTime() +
        (options.sessionDays ?? Number(process.env.SESSION_TTL_DAYS ?? 7)) * 86400000,
    );
    await sessions.insertOne({
      _id: tokenHash(token),
      userId: user._id,
      createdAt,
      expiresAt,
      ...(keepSignedIn ? { browserPersistent: true } : {}),
      ...(user.passwordChange ? { passwordRevision: user.passwordChange.revision } : {}),
    });
    return { token, user: publicUser(user), expiresAt };
  }

  // Modules that set up accounts (Triangle Agency gives every player a card) do it here, after
  // registration and every sign-in. A module that is down catches up itself when it starts.
  async function signedIn(user: UserDoc) {
    for (const module of registry.modules) {
      if (!module.signedIn || !started.ready(module)) continue;
      try {
        await module.signedIn(started.require(module), publicUser(user));
      } catch (err) {
        app.log.error(
          { module: module.id, errorType: err instanceof Error ? err.name : typeof err },
          "Rules module could not prepare the account during authentication",
        );
      }
    }
  }

  const protocol = protocolFor(registry.modules, !!candidate);
  if (candidate?.library) protocol.capabilities.push("tables.music-library-v1");
  if (candidate?.netease) protocol.capabilities.push("tables.music-netease-v1");
  const webFiles = (id: string) => (ready(id) ? sdk.webFiles(id, registry) : undefined);
  registerSdkWeb(app, webFiles);
  app.get("/api/v1/protocol", async () => {
    const web = registry.modules.filter((m) => webFiles(m.id)).map((m) => `${m.id}.sdk-web-v1`);
    return { data: { ...protocol, capabilities: [...protocol.capabilities, ...web] } };
  });
  app.get("/api/v1/health", async (_req, reply) => {
    await db.command({ ping: 1 });
    reply.header("Cache-Control", "no-store");
    for (const module of registry.modules)
      reply.header(registry.readyHeader(module), String(started.ready(module)));
    return { data: { status: "ok", database: "mongodb", apiVersion: "v1" } };
  });
  await registerQuotes(app, db);
  registerThemes(app, themes.themes, defaultTheme);
  app.get("/api/v1/openapi.json", async () => openapi);
  const registration = await createRegistration(db, options.mailDelivery);
  app.get("/api/v1/auth/registration-policy", async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    return { data: await registration.policy() };
  });
  app.post(
    "/api/v1/auth/register/code",
    { bodyLimit: 32768, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      const locale = /^en\b/i.test(req.headers["accept-language"] ?? "") ? "en" : "zh-CN";
      return {
        data: await registration.send(req.ip, registrationCodeRequest.parse(req.body), locale),
      };
    },
  );
  app.post(
    "/api/v1/auth/register",
    { bodyLimit: 32768, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const body = registerSchema.parse(req.body);
      const verified = await registration.authorize(req.ip, body);
      const user: UserDoc = {
        _id: randomUUID(),
        email: body.email,
        ...(verified ? { emailVerifiedAt: new Date() } : {}),
        displayName: body.displayName,
        role: "player",
        passwordHash: await hashPassword(body.password),
        createdAt: new Date(),
      };
      await registration.confirm(verified);
      await users.insertOne(user);
      await registration.registered();
      await signedIn(user);
      if (readBrowserSession(req)) setBrowserSession(reply);
      return reply
        .header("Cache-Control", "no-store")
        .code(201)
        .send({ data: await sessionFor(user) });
    },
  );
  app.post(
    "/api/v1/auth/login",
    { config: { rateLimit: { max: 15, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const body = loginSchema.parse(req.body);
      let user = await users.findOne({ email: body.email });
      const valid = await verifyPassword(
        body.password,
        user?.passwordHash ?? "scrypt:00000000000000000000000000000000:" + "0".repeat(128),
      );
      if (!user || !valid || (body.role && body.role !== user.role))
        throw new ApiError(401, "INVALID_CREDENTIALS", "邮箱、密码或登录入口不匹配。");
      if (user.temporaryPasswordUntil) {
        if (user.temporaryPasswordUntil <= new Date())
          throw new ApiError(409, "TEMPORARY_EXPIRED", "临时密码已过期，请联系平台 GM 重新设置。");
        if (!body.newPassword)
          throw new ApiError(409, "TEMPORARY_PASSWORD", "请设置新的个人密码后继续登录。");
        if (body.newPassword === body.password)
          throw new ApiError(400, "PASSWORD_UNCHANGED", "请输入与当前密码不同的新密码。");
        const hash = await hashPassword(body.newPassword);
        user = await users.findOneAndUpdate(
          {
            _id: user._id,
            passwordHash: user.passwordHash,
            temporaryPasswordUntil: { $gt: new Date() },
          },
          {
            $set: { passwordHash: hash, passwordChange: { revision: randomUUID(), sessionId: "" } },
            $unset: { temporaryPasswordUntil: "" },
          },
          { returnDocument: "after" },
        );
        if (!user)
          throw new ApiError(409, "TEMPORARY_EXPIRED", "临时密码已失效，请使用新密码登录。");
      } else if (body.newPassword) throw new ApiError(400, "NOT_TEMPORARY", "请使用普通登录方式。");
      await signedIn(user);
      const session = await sessionFor(user, body.keepSignedIn);
      reply.header("Cache-Control", "no-store");
      if (body.keepSignedIn) setBrowserSession(reply, session.token, session.expiresAt);
      else if (readBrowserSession(req)) setBrowserSession(reply);
      return { data: session };
    },
  );
  app.post(
    "/api/v1/auth/restore",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      const site = req.headers["sec-fetch-site"];
      if (site && site !== "same-origin")
        throw new ApiError(401, "UNAUTHENTICATED", "请从平台页面恢复登录。");
      const token = readBrowserSession(req);
      if (!token) throw new ApiError(401, "UNAUTHENTICATED", "请先完成员工登录。");
      try {
        const { user, session } = await authenticate(token);
        if (!session.browserPersistent)
          throw new ApiError(401, "UNAUTHENTICATED", "本次登录未启用保持登录。");
        return { data: { token, user, expiresAt: session.expiresAt } };
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) setBrowserSession(reply);
        throw error;
      }
    },
  );
  const communications = companyCommunications(db, () => companyDirectory(registry, started));
  await prepareCommunications(db);
  app.addHook("preHandler", async (req, reply) => {
    const path = req.routeOptions.url;
    if (
      req.method === "OPTIONS" ||
      !path?.startsWith("/api/v1/") ||
      !communicationsPath(path.slice(7))
    )
      return;
    req.office = await communications.resolve(req.user, req.headers["x-ta-branch"]);
    reply.header("Cache-Control", "private, no-store");
  });
  const notificationOutbox = createNotificationOutbox(app);
  const notify = await registerNotifications(app, db, io, notificationOutbox);
  await registerMail(app, db, notificationOutbox, notify, communications);
  await registerAnnouncements(app, db, notificationOutbox, notify, communications);
  // The table chat and the sheets, made below once the services they read exist; no roll is
  // recorded and nobody joins a table before.
  const late: {
    chat?: TableChat;
    sheets?: SheetRouter;
    rulebooks?: TableRulebooks;
    scenes?: SceneChat;
    music?: TableMusic;
  } = {};
  const dice = await createDiceService(db, {
    // A dice route touching a module that did not initialize answers like that module's routes.
    unavailable: (id) => {
      const module = registry.get(id);
      return module
        ? new RulesUnavailable(module)
        : new Error(`Unknown rules module ${id} used the dice service.`);
    },
    ready,
    log: (err, message) => app.log.error({ err }, message),
    // Rolls recorded at tables with the platform's chat reach their readers there.
    recorded: (rolls) => late.chat?.rollsRecorded(rolls),
    scenes: (tableId, who) => late.scenes!.readerAt(tableId, who),
  });
  opened.dice = dice;
  registerDiceRoutes(app, dice, () => late.scenes!);
  const tables = await createTableService(db, {
    ready,
    musicChanged: async (id, module) => late.music?.changed(id, module),
    // Every table owner syncs a final projection, not just the generic lifecycle.
    ended: async (id, module) => {
      // Startup replays all historical projections. recoverOwn and the onReady rulebook
      // sweep handle those in bulk after registration rather than reading each one again.
      if (!ready(module)) return;
      const owner = registry.get(module)!;
      if (!owner.tables.generic && featuresOf(owner).chat) {
        await late.chat
          ?.settleOwn(id)
          .catch((err) => app.log.error({ err }, "Could not publish admitted table messages"));
      }
      await late.rulebooks
        ?.tableChanged(id)
        .catch((err) => app.log.error({ err }, "Could not remove the rulebooks of an ended table"));
    },
  });
  const openHosting =
    options.openHosting ?? ["1", "true"].includes((process.env.OPEN_HOSTING ?? "").toLowerCase());
  const keepRulebooksAfterEnd =
    options.keepRulebooksAfterEnd ??
    ["1", "true"].includes((process.env.AGENCY_KEEP_RULEBOOKS_AFTER_END ?? "").toLowerCase());
  const policies = hostingPolicies(db);
  const grants = await createGrantService(db, tables, {
    openHosting,
    policy: policies.get,
    policies: policies.all,
  });
  registerGrantRoutes(app, grants);
  const running = (id: string) => {
    const module = registry.get(id);
    return module && started.ready(module) ? module : undefined;
  };
  const studio = await createScenarioStudio(db, tables, running);
  studio.register(app);
  // The modules this server was asked to run: running, failed to start, or refused (installed).
  app.get("/api/v1/modules", async () => ({
    data: moduleList(registry, {
      ready: started.ready,
      musicCandidate: !!candidate,
      studio: studio.enabled,
      openHosting,
      policies: await policies.all(),
      keepRulebooksAfterEnd,
    }),
  }));
  // The account, its host grants in effect, and the modules where it may start a table now.
  app.get("/api/v1/auth/me", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const profile = await users.findOne(
      { _id: req.user.id },
      { projection: { displayName: 1, signature: 1 } },
    );
    if (!profile) throw new ApiError(401, "UNAUTHENTICATED", "员工档案不存在。");
    return {
      data: {
        ...req.user,
        ...accountProfile(profile),
        grants: await grants.views(await grants.effective(req.user.id)),
        canLaunch: await grants.launchModules(
          req.user,
          registry.modules.map((m) => m.id),
        ),
      },
    };
  });
  app.patch("/api/v1/auth/me", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const body = profilePatchSchema.parse(req.body);
    const profile = await users.findOneAndUpdate(
      { _id: req.user.id },
      { $set: body },
      { returnDocument: "after", projection: { displayName: 1, signature: 1 } },
    );
    if (!profile) throw new ApiError(401, "UNAUTHENTICATED", "员工档案不存在。");
    return { data: accountProfile(profile) };
  });
  app.post(
    "/api/v1/auth/password",
    { config: { rateLimit: { max: 6, timeWindow: "1 minute" } } },
    async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      const body = passwordChangeSchema.parse(req.body);
      const user = await users.findOne({ _id: req.user.id }, { projection: { passwordHash: 1 } });
      if (!user) throw new ApiError(401, "UNAUTHENTICATED", "员工档案不存在。");
      if (!(await verifyPassword(body.currentPassword, user.passwordHash)))
        throw new ApiError(400, "WRONG_CURRENT_PASSWORD", "当前密码不正确。");
      if (body.newPassword === body.currentPassword)
        throw new ApiError(400, "PASSWORD_UNCHANGED", "请输入与当前密码不同的新密码。");

      const passwordChange = { revision: randomUUID(), sessionId: req.sessionId };
      const changed = await users.updateOne(
        { _id: user._id, passwordHash: user.passwordHash },
        { $set: { passwordHash: await hashPassword(body.newPassword), passwordChange } },
      );
      if (!changed.matchedCount)
        throw new ApiError(409, "PASSWORD_CHANGED", "密码已更新，请核对当前密码后再试。");
      for (const socket of io.sockets.sockets.values()) {
        if (
          socket.data.user.id === user._id &&
          socket.data.sessionId !== passwordChange.sessionId &&
          socket.data.passwordRevision !== passwordChange.revision
        ) {
          socket.disconnect(true);
        }
      }
      return { data: { changed: true } };
    },
  );
  const mail = createMailQueries(db);
  const announcements = createAnnouncementQueries(db);
  const accounts = accountDirectory(users);
  const investigation = investigationRooms.owner;
  const admission = await registerSocial(app, db, {
    investigation:
      registry.get(investigation.id) === investigation
        ? {
            id: investigation.id,
            storage: moduleStorage(db, investigation, legacy),
            collection: investigationRooms.collection,
          }
        : undefined,
    ready: (id, own) =>
      ready(id) && (own ? registry.get(id) === investigation : !!registry.get(id)?.tables.generic),
    notify(ids) {
      pushed("social:changed", {});
      for (const id of new Set(ids)) io.to(userRoom(id)).emit("social:changed", {});
    },
  });
  // A table's channel admits by the table service's access; each module says whether observers
  // may join its tables. A module that is not running has no channels.
  const tableChannel = createTableChannel(io, tables, {
    spectators: (id) => {
      const module = registry.get(id);
      return module && started.ready(module) ? spectatorsOf(module) : undefined;
    },
    log: (err, message) => app.log.error({ err }, message),
  });
  // The platform's own table events: views of chat messages and rolls on a table's channel, and
  // a public lobby notice or an unlisted room's seat-only change notification.
  const pushToTable: Parameters<typeof createTableChat>[1]["push"] = (
    module,
    tableId,
    audience,
    event,
    payload,
    onFailure,
  ) => {
    pushed(event, payload);
    return tableChannel.emit(module, tableId, audience, event, payload, onFailure);
  };
  const generic = await createGenericTables(db, {
    admission,
    studio,
    validateDiceBot: (module, userId, botId): Promise<void> =>
      diceBridge.validateLaunch(module, userId, botId),
    bindDiceBot: (tableId, module, userId, botId, createdAt): Promise<void> =>
      diceBridge.bindAtLaunch(tableId, module, userId, botId, createdAt),
    tables,
    dice,
    grants,
    accounts,
    manifest: (id) => registry.get(id),
    ready: started.ready,
    instance: (module) => started.require(module),
    changed: (table) => {
      const notice = { tableId: table.id, module: table.module };
      pushed("tables:changed", notice);
      if (table.audience) {
        for (const id of new Set(table.audience))
          io.to(userRoom(id)).emit("tables:changed", notice);
      } else io.emit("tables:changed", notice);
    },
    // The chat is made just below; nothing is admitted before the server serves.
    publish: (message) => late.chat!.publish(message),
    seat: (user, module, sheetId, as) => late.sheets!.seat(user, module, sheetId, as),
    reserveSeat: (module, sheet) =>
      sheetEntries.get(module)!.store.reserveSeat(sheet.id, sheet.version),
    // The sheets are made below; no work is admitted before the server serves.
    fence: (moduleId) => late.sheets!.fence(moduleId),
    keepsSheets: (module) => !!sheetsOf(module),
    snapshot: (module, table) => late.sheets!.snapshot(module, table),
    log: (err, message) => app.log.error({ err }, message),
  });
  opened.generic = generic;
  registerGenericTableRoutes(app, generic);
  // Scene channels: who is in which scene of a table's tactical map, for every chat and roll log.
  const scenes = createSceneChat({
    tables,
    map: (id) =>
      tacticalMaps(db).findOne(
        { _id: id },
        { projection: { module: 1, chat: 1, instanceId: 1 } },
      ) as Promise<Pick<StoredMap, "module" | "chat" | "instanceId"> | null>,
    supports: (id) => {
      const module = running(id);
      return !!module && featuresOf(module).sceneChat;
    },
    cards: (id, table) =>
      tacticalCards({ generic, instance: (m) => started.require(m) }, running(id)!, table),
  });
  late.scenes = scenes;
  registerSceneChatRoutes(app, scenes);
  const component =
    (feature: "chat" | "rulebooks" | "board" | "music") =>
    (id: string): "down" | "on" | "off" => {
      const module = registry.get(id);
      if (!module || !started.ready(module)) return "down";
      return featuresOf(module)[feature] ? "on" : "off";
    };
  const tableChat = await createTableChat(db, {
    botActive: (module, tableId): Promise<boolean> => diceBridge.active(module, tableId),
    tables,
    dice,
    accounts,
    scenes,
    chat: component("chat"),
    push: pushToTable,
    generic: (id) => !!registry.get(id)?.tables.generic,
    admit: generic.admitMessage,
    settle: (module, tableId) =>
      generic
        .settleMessagesSoon(module, tableId)
        .catch((err) => app.log.error({ err }, `Could not publish the chat of table ${tableId}`)),
    admitted: generic.admittedMessage,
    log: (err, message) => app.log.error({ err }, message),
  });
  late.chat = tableChat;
  registerTableChatRoutes(app, tableChat);
  const supportsBridge = (id: string) =>
    !!registry.get(id)?.capabilities.includes(`${id}.dice-bridge-v1`);
  const diceBridge = await registerDiceBridge(
    app,
    db,
    tables,
    accounts,
    tableChat,
    (id) => supportsBridge(id) && component("chat")(id) !== "down",
    (id) => component("chat")(id) === "on",
  );
  // Rulebooks of enabled tables: PDFs and Markdown documents their hosts put there.
  const rulebooks = await createTableRulebooks(db, {
    tables,
    available: component("rulebooks"),
    push: (module, tableId, audience, event, payload) =>
      pushToTable(module, tableId, audience, event, payload),
    log: (err, message) => app.log.error({ err }, message),
    keepAfterEnd: keepRulebooksAfterEnd,
    tableBytes: options.rulebookTableBytes,
  });
  late.rulebooks = rulebooks;
  registerTableRulebookRoutes(app, rulebooks);
  // The clue board of enabled tables: one shared whiteboard per table.
  const boards = await createTableBoards(db, {
    tables,
    available: component("board"),
    push: (module, tableId, audience, event, payload) =>
      pushToTable(module, tableId, audience, event, payload),
    log: (err, message) => app.log.error({ err }, message),
  });
  registerTableBoardRoutes(app, boards);
  const music = createTableMusic(db, {
    tables,
    owner: legacyMusicOwner,
    running,
    candidate,
    available: component("music"),
    async push(summary, hostTerm) {
      pushed("table:music", summary);
      await tableChannel.emit(
        summary.module,
        summary.tableId,
        "seats",
        "table:music",
        summary,
        "log",
        hostTerm,
      );
    },
    failed: () =>
      app.log.warn("Table music reconciliation or notification failed; a later read will recheck"),
  });
  late.music = music;
  if (candidate) registerTableMusic(app, music);
  // Each account's token catalog: the pawn looks it keeps for the tactical map.
  registerTokenLibraryRoutes(app, await createTokenLibrary(db));
  const notifyTactical = (module: string, tableId: string) =>
    pushToTable(module, tableId, "table", "table:tactical", { module, tableId });
  registerTactical(app, db, {
    studio,
    tables,
    generic,
    module: running,
    instance: (m) => started.require(m),
    notify: notifyTactical,
  });
  // The rules modules keep their sheets (SDK 0.3.0): each module declaring sheets gets the SDK's
  // implementation over its own collection when its start begins (`contextFor`), and may serve
  // them with one of its own instead. The platform routes requests to them.
  const sheetEntries = new Map<AnyModule, ModuleSheetsEntry>();
  const sheets = createSheetRouter({
    modules: () => registry.modules,
    manifest: (id) => registry.get(id),
    ready: started.ready,
    template: sheetsOf,
    sheets: (module) => sheetEntries.get(module),
    legacyModuleOf: async (id) =>
      (
        await db
          .collection<{ _id: string; module: string }>(legacySheetCollection)
          .findOne({ _id: id }, { projection: { module: 1 } })
      )?.module ?? null,
    generic,
    scenes,
  });
  late.sheets = sheets;
  registerSheetRoutes(app, sheets);
  /** What the platform does for one module's sheets (`SheetPlatform`). */
  const sheetPlatformFor = (module: AnyModule): SheetPlatform => ({
    withWork: (tableId, work, activeOnly, task) =>
      generic.withWork(tableId, work, activeOnly, task),
    currentWork: () => {
      const work = generic.currentWork();
      return work && work.module === module.id
        ? { workId: work.workId, tableId: work.tableId }
        : undefined;
    },
    extendWork: (sheetId) => generic.extendWork(sheetId),
    roll: (expression, options) => generic.workRoll(expression, options),
    say: async (text) => {
      if (!featuresOf(module).chat)
        throw new ApiError(404, "TABLE_CHAT_UNSUPPORTED", "未启用桌内聊天。");
      return generic.workSay(text);
    },
    table: async (user, tableId) => {
      const { table, access } = await generic.at(user, tableId);
      if (table.module !== module.id)
        throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
      return { table, access };
    },
    // A notice, not the sheet: each reader sees other fields. To the owner's own connections, and
    // to everyone in the channels of the tables (not ended) the sheet is at.
    changed: (sheet) => {
      const notice = { sheetId: sheet.id, module: module.id, version: sheet.version };
      pushed("sheet:changed", notice);
      io.to(userRoom(sheet.ownerId)).emit("sheet:changed", notice);
      void generic
        .seatedAt(module.id, sheet.id)
        .then((tableIds) => {
          for (const tableId of tableIds)
            void tableChannel.emit(module.id, tableId, "table", "sheet:changed", notice);
        })
        .catch((err) => app.log.error({ err }, `Could not push a change of sheet ${sheet.id}`));
    },
    names: async (ids) =>
      new Map(
        (ids.length ? await accounts.find(ids) : []).map((a) => [a.id, a.displayName] as const),
      ),
    log: (err, message) => app.log.error({ err }, message),
  });
  /** `ctx.sheets`: the module's sheets with the SDK's implementation, unless it uses its own. */
  const sheetsContextFor = (module: AnyModule, storage: ModuleStorage): ModuleSheets => {
    const platform = sheetPlatformFor(module);
    const template = sheetsOf(module);
    if (!template)
      return {
        get: async () => null,
        update: async () => {
          throw new ApiError(404, "SHEET_NOT_FOUND", "没有找到这张卡。");
        },
        provider: null,
        use: () => {
          throw new Error(`Module ${module.id} declares no sheets`);
        },
        platform,
      };
    const store = createSheetStore({
      module,
      template,
      storage,
      platform,
      ...(supportsMulticlass(module) && {
        assertMulticlassAllowed: (id: string) => generic.assertMulticlassAllowed(module.id, id),
      }),
      instance: () => started.require(module),
    });
    const entry: ModuleSheetsEntry = { store, provider: store.provider };
    sheetEntries.set(module, entry);
    return {
      get: store.get,
      update: store.update,
      provider: store.provider,
      use: (provider) => {
        if (started.ready(module))
          throw new Error(`Module ${module.id} chooses its sheet provider while it starts`);
        entry.provider = provider;
      },
      platform,
    };
  };
  const realtimeFor = (module: AnyModule): ModuleContext["realtime"] => ({
    broadcast: (event, payload) => {
      if (event === "table:music") throw new Error("Only the platform may publish table music");
      pushed(event, payload);
      io.emit(event, payload);
    },
    toRoom: (roomId, event, payload) => {
      if (event === "table:music") throw new Error("Only the platform may publish table music");
      pushed(event, payload);
      io.to(roomOf(roomId)).emit(event, payload);
    },
    toTable: (tableId, audience, event, payload) => {
      if (event === "table:music" || !event.startsWith(module.id + ":"))
        throw new Error(
          `Module ${module.id} may push only events named ${module.id}:…, not ${event}`,
        );
      pushed(event, payload);
      return tableChannel.emit(module.id, tableId, audience, event, payload);
    },
  });
  // A module gets the grant service's methods, never its collection: a module keeps its own data
  // in `ctx.storage` and reads the platform's only through services.
  const { collection: _grantRecords, ...moduleGrants } = grants;
  /** The most tables `ctx.tables.involving` lists and `ctx.tables.find` looks up at once. */
  const moduleTableLimit = 1000;
  // Every module starts at once. Its context fills in what its manifest declares; the dice and
  // table services serve a module only while it is ready. The platform registers the tables of
  // a module that uses its generic flow itself, before the module starts.
  const contextFor = (module: AnyModule): ModuleContext => {
    const genericHandle: ModuleDice | undefined = module.tables.generic
      ? generic.register(module)
      : undefined;
    const storage = moduleStorage(db, module, legacy);
    return {
      module,
      app: started.appFor(module),
      storage,
      options,
      ...music.context(module),
      ...(module.capabilities.includes(`${module.id}.scenario-studio-v1`)
        ? {
            studio: {
              initial: (creator: AuthUser, releaseId: string) =>
                studio.initial(creator.id, module.id, releaseId),
              current: (user: AuthUser, tableId: string) =>
                studio.current(user.id, tableId, module.id),
              executions: (user: AuthUser, tableId: string) =>
                studio.executions(user.id, tableId, module.id),
            },
          }
        : {}),
      dice: {
        registerModule: (adapter) => {
          if (genericHandle) {
            if (adapter)
              throw new Error(
                `Module ${module.id} uses the platform's table flow; its tables are registered with the dice service already`,
              );
            return genericHandle;
          }
          if (!adapter) throw new Error(`Module ${module.id} registers its tables with an adapter`);
          return dice.registerModule({
            ...adapter,
            id: module.id,
            freeRolls: module.dice.freeRolls,
          });
        },
      },
      // The table service's methods a module may use, spelled out so that what the service adds
      // (its collection of records, say) reaches modules only when it is added here.
      tables: {
        ...(module === investigation && { admission }),
        seats: tables.seats,
        module: tables.module,
        sync: tables.sync,
        get: tables.get,
        access: tables.access,
        accessMany: tables.accessMany,
        isHost: tables.isHost,
        refresh: tables.refresh,
        involving: async (user, options) => {
          if (!genericHandle)
            throw new Error(`Module ${module.id} runs its own tables; it lists them itself`);
          const limit = options?.limit ?? 200;
          if (!Number.isInteger(limit) || limit < 1 || limit > moduleTableLimit)
            throw new Error(`ctx.tables.involving lists 1 to ${moduleTableLimit} tables`);
          return generic.involving(user, module.id, limit);
        },
        find: async (user, ids) => {
          if (!genericHandle)
            throw new Error(`Module ${module.id} runs its own tables; it finds them itself`);
          if (ids.length > moduleTableLimit)
            throw new Error(`ctx.tables.find looks up at most ${moduleTableLimit} tables at once`);
          return generic.find(user, module.id, ids);
        },
        registerModule: (adapter) => {
          if (genericHandle)
            throw new Error(
              `Module ${module.id} uses the platform's table flow, which registers its tables`,
            );
          tables.registerModule({
            ...adapter,
            id: module.id,
            openHosting: module.tables.openHosting,
            peerHosting: !!module.tables.peerHosting,
          });
        },
      },
      chat: {
        system: async (tableId, text, operationId) => {
          await tableChat.system(module.id, tableId, text, operationId);
        },
      },
      ...(supportsBridge(module.id)
        ? {
            diceBridge: diceBridge.forModule(module.id),
          }
        : {}),
      ...(featuresOf(module).autoCombat ? { autoCombat } : {}),
      ...(featuresOf(module).tacticalMap
        ? {
            tactical: {
              board: (tableId: string) =>
                moduleBoard(
                  db,
                  { tables, generic, instance: (m) => started.require(m) },
                  module,
                  tableId,
                ),
              visibleTokens: (tableId: string, userId: string) =>
                moduleVisibleTokens(
                  db,
                  { tables, generic, instance: (m) => started.require(m) },
                  module,
                  tableId,
                  userId,
                ),
              invalidate(tableId: string) {
                void notifyTactical(module.id, tableId).catch((e) => app.log.error(e));
              },
              scenes: {
                tag: scenes.tag,
                stamp: scenes.stamp,
                ofCard: scenes.ofCard,
                reader: scenes.reader,
                audiences: scenes.audiences,
                speakIn: inChannel,
              },
            },
          }
        : {}),
      sheets: sheetsContextFor(module, storage),
      grants: moduleGrants,
      accounts,
      realtime: realtimeFor(module),
      mail,
      announcements,
    };
  };
  await started.start(registry.modules, async (module) => {
    const context = contextFor(module);
    // The module's sheets are ready before it is: the store's indexes, and the sheets the platform
    // kept before SDK 0.3.0 copied into it (a failure fails the module's start; the next start
    // tries again).
    const entry = sheetEntries.get(module);
    if (entry) {
      await entry.store.prepare();
      const moved = await migrateLegacySheets(db, module.id, entry.store);
      if (moved.copied || moved.moved)
        app.log.info(
          { module: module.id, ...moved },
          `Moved ${moved.copied + moved.moved} sheets of ${module.id} into the module's collection`,
        );
    }
    return module.register(context);
  });
  // Sheet work a stop interrupted is cleared first: a hand-over the grants resume below waits for
  // a host's work at the table, and nothing would ever finish that work.
  for (const module of registry.modules)
    if (module.tables.generic && started.ready(module)) await generic.clearWork(module);
  // Only now, with every module through its onReady hooks, do host grants reach module adapters:
  // a module that failed on the way is not running and is left out.
  await grants.reconcile((err, message) => app.log.error({ err }, message));
  await music.recover(registry.modules.map((m) => m.id));
  await tableChat.recoverOwn();
  // Free rolls a stop left on generic tables are recorded (in the background, retried).
  for (const module of registry.modules)
    if (module.tables.generic && started.ready(module)) await generic.recover(module);
  // Each module's sheets finish starting in the background (the default implementation recomputes
  // the values another version of the module computed).
  for (const [module, entry] of sheetEntries)
    if (started.ready(module) && entry.provider.started)
      void entry.provider
        .started()
        .catch((err) => app.log.error({ err }, `Could not start the sheets of ${module.id}`));
  // Only data-only modules are safe to attach to the current route set. Complete
  // SDK packages must go through normal startup and contract composition.
  await sdk.finish(registry, ready);
  let installing = false;
  registerAdmin(app, db, {
    registration,
    registry: () => registry,
    ready,
    hasTables: (id) => !!tables.module(id),
    policies,
    openHosting,
    deliver: options.mailDelivery,
    reloadApi: options.reloadApi,
    disconnect(id, revision) {
      for (const socket of io.sockets.sockets.values())
        if (socket.data.user.id === id && socket.data.passwordRevision !== revision)
          socket.disconnect(true);
    },
    async install(json, installedBy) {
      if (installing) throw new ApiError(409, "PACKAGE_BUSY", "正在安装其他模块，请稍后重试。");
      installing = true;
      try {
        const module = packageModule(json);
        const next = [...installed, { index: installed.length, manifest: module }];
        const checked = createModuleRegistry(built, { bundled: bundledModules, installed: next });
        const refusal = checked.refused.find((r) => r.manifest === module);
        if (refusal) throw new ApiError(409, refusal.code, refusal.message);
        if (registry.refused.some((r) => (r.manifest as AnyModule | undefined)?.id === module.id))
          throw new ApiError(409, "PACKAGE_RESERVED", "该 ID 已被安装配置占用。");
        // Prepare the data-only store before advertising a usable module. No script is run.
        if (module.sheets) {
          sheetsContextFor(module, moduleStorage(db, module, legacy));
          try {
            await sheetEntries.get(module)!.store.prepare();
          } catch {
            sheetEntries.delete(module);
            throw new ApiError(503, "PACKAGE_PREPARE", "角色卡存储准备失败，模块未启用。");
          }
        }
        try {
          await packages.insertOne({ _id: module.id, json, installedBy, createdAt: new Date() });
        } catch (error) {
          sheetEntries.delete(module);
          throw error;
        }
        generic.register(module);
        started.activatePackage(module.id);
        installed = next;
        registry = checked;
        return module;
      } finally {
        installing = false;
      }
    },
  });
  await registerCharacterPacks(app, db);
  registerUnavailableRoutes(app, openapi, registry, started.ready);
  registerOffline(app, {
    registry,
    instance: (module) => started.require(module),
    sessionExpiry: async (sessionId) =>
      (await sessions.findOne({ _id: sessionId }, { projection: { expiresAt: 1 } }))?.expiresAt,
  });
  app.post("/api/v1/auth/logout", async (req, reply) => {
    const browserToken = readBrowserSession(req);
    await sessions.deleteOne({ _id: req.sessionId });
    if (browserToken && tokenHash(browserToken) === req.sessionId) setBrowserSession(reply);
    for (const socket of io.sockets.sockets.values())
      if (socket.data.sessionId === req.sessionId) socket.disconnect(true);
    return { data: { loggedOut: true } };
  });

  io.use(async (socket, next) => {
    try {
      const token =
        typeof socket.handshake.auth.token === "string" ? socket.handshake.auth.token : undefined;
      const auth = await authenticate(token);
      socket.data.user = auth.user;
      // Connections for other modules remain usable when the user has no TA membership.
      const requested = socket.handshake.auth.taBranchId;
      if (requested !== null) {
        const office = await communications.resolve(auth.user, requested).catch(() => null);
        if (office) socket.data.companyRoom = companyRoom(office.id, auth.user.id);
      }
      socket.data.sessionId = auth.session._id;
      socket.data.passwordRevision = auth.session.passwordRevision;
      const timeout = setTimeout(
        () => socket.disconnect(true),
        Math.max(1, auth.session.expiresAt.getTime() - Date.now()),
      );
      timeout.unref();
      socket.once("disconnect", () => clearTimeout(timeout));
      next();
    } catch {
      next(new Error("UNAUTHENTICATED"));
    }
  });
  // Socket.IO rooms come from the modules that serve them (today Triangle Agency's mission
  // rooms): the first that admits the user decides; otherwise the first refusal answers.
  const roomModules = registry.modules.filter((m) => m.realtime?.roomAccess);
  async function joinableRoom(roomId: string, user: AuthUser) {
    let refusal: unknown;
    for (const module of roomModules) {
      try {
        await module.realtime!.roomAccess!(started.require(module), roomId, user);
        return;
      } catch (error) {
        refusal ??= error;
      }
    }
    throw refusal ?? new Error("No rules module serves rooms");
  }
  io.on("connection", (socket) => {
    void socket.join(userRoom(socket.data.user.id));
    if (socket.data.companyRoom) void socket.join(socket.data.companyRoom);
    socket.on("room:join", async (payload: unknown, ack?: unknown) => {
      const respond = typeof ack === "function" ? ack : () => {};
      try {
        const { roomId } = z.object({ roomId: z.string().uuid() }).parse(payload);
        await activeSession(socket.data.sessionId);
        await joinableRoom(roomId, socket.data.user);
        await socket.join(roomOf(roomId));
        respond({ ok: true });
      } catch (error) {
        respond({ ok: false, error: error instanceof ApiError ? error.code : "INVALID_ROOM" });
      }
    });
    socket.on("room:leave", async (payload: unknown) => {
      const body = z.object({ roomId: z.string().uuid() }).safeParse(payload);
      if (body.success) await socket.leave(roomOf(body.data.roomId));
    });
    // A table's channel, for any module: admitted as its hosts, players and, where the module
    // allows, observers; what each receives is decided again for every event.
    socket.on("table:join", async (payload: unknown, ack?: unknown) => {
      const respond = typeof ack === "function" ? ack : () => {};
      try {
        const { tableId } = z.object({ tableId: z.uuid() }).parse(payload);
        await tableChannel.join(socket, tableId, async () => {
          await activeSession(socket.data.sessionId);
        });
        respond({ ok: true });
      } catch (error) {
        respond({ ok: false, error: error instanceof ApiError ? error.code : "INVALID_TABLE" });
      }
    });
    socket.on("table:leave", async (payload: unknown) => {
      const body = z.object({ tableId: z.uuid() }).safeParse(payload);
      if (body.success) await tableChannel.leave(socket, body.data.tableId);
    });
  });
  app.addHook("onClose", async () => {
    dice.stop();
    await generic.stop();
    await new Promise<void>((resolve) => io.close(() => resolve()));
    await client.close();
    await sdk.close();
  });
  return { app, client, db, io, dice, tables, grants, studio };
}
