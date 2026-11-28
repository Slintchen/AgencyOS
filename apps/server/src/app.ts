import { protocolInfo } from "./protocol.js";
import { registerOffline } from "./offline.js";
import Fastify from "fastify";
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
import type { ArchiveData } from "./archives.js";
import { registerQuotes } from "./quotes.js";
import { proxyTrust } from "./proxy.js";
import {
  initializeRules,
  registerUnavailableRoutes,
  requireRules,
  rulesForRoute,
  rulesModules,
  RulesUnavailable,
  type PublishedContract,
  type RulesModule,
} from "./rule-readiness.js";
import { ApiError } from "./platform/errors.js";
import {
  type AuthUser,
  type UserDoc,
  publicUser,
  hashPassword,
  verifyPassword,
  tokenHash,
  registerSchema,
  loginSchema,
} from "./platform/accounts.js";
import { createDiceService, registerDiceRoutes } from "./platform/dice/index.js";
import { createTableService } from "./platform/tables.js";
import { createGrantService, registerGrantRoutes } from "./platform/grants.js";

declare module "fastify" {
  interface FastifyRequest {
    user: AuthUser;
    sessionId: string;
  }
}
type SessionDoc = { _id: string; userId: string; expiresAt: Date; createdAt: Date };

export type AppOptions = {
  mongoUri?: string;
  dbName?: string;
  webOrigin?: string;
  logger?: boolean;
  sessionDays?: number;
  archiveData?: ArchiveData;
  /**
   * Open hosting (multi-GM mode): every signed-in user may start tables in modules that support
   * it and hosts only their own. Defaults to OPEN_HOSTING=true in the environment; off otherwise.
   */
  openHosting?: boolean;
};

export async function buildApp(options: AppOptions = {}) {
  // The build verifies the published contract. Serving it does not load either rules module.
  const openapi: PublishedContract = JSON.parse(
    await readFile(new URL("../../../contracts/openapi-v1.json", import.meta.url), "utf8"),
  );
  const app = Fastify({
    logger: options.logger ?? true,
    bodyLimit: 128 * 1024,
    trustProxy: proxyTrust(process.env.TRUST_PROXY),
  });
  if (process.env.AGENCY_VALIDATE_CONTRACT === "1" && process.env.NODE_ENV !== "production")
    (await import("./contract-validator.js")).registerContractValidator(app, openapi);
  const client = new MongoClient(
    options.mongoUri ?? process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/triangle_agency",
    { serverSelectionTimeoutMS: 5000 },
  );
  await client.connect();
  const db = client.db(options.dbName);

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
    allowedHeaders: ["Content-Type", "Authorization"],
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
          ? rulesModules.find((m) => m === (req.query as { module?: unknown }).module)
          : rulesForRoute(req.routeOptions.url);
      return `user:${req.user.id}:${module ?? "platform"}`;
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
  app.decorateRequest("user", null as unknown as AuthUser);
  app.decorateRequest("sessionId", "");
  const io = new Server(app.server, {
    cors: { origin: origins, credentials: false },
    maxHttpBufferSize: 16 * 1024,
  });

  async function authenticate(token: string | undefined) {
    if (!token || !/^[A-Za-z0-9_-]{40,100}$/.test(token))
      throw new ApiError(401, "UNAUTHENTICATED", "请先完成员工登录。");
    const session = await sessions.findOne({
      _id: tokenHash(token),
      expiresAt: { $gt: new Date() },
    });
    if (!session) throw new ApiError(401, "SESSION_EXPIRED", "登录已失效，请重新登录。");
    const user = await users.findOne({ _id: session.userId });
    if (!user) throw new ApiError(401, "UNAUTHENTICATED", "员工档案不存在。");
    return { user: publicUser(user), session };
  }
  const publicRoutes = new Set([
    "/api/v1/health",
    "/api/v1/protocol",
    "/api/v1/openapi.json",
    "/api/v1/catalog",
    "/api/v1/auth/register",
    "/api/v1/auth/login",
    "/api/v1/auth/quotes",
    "/api/v1/auth/quotes/random",
  ]);
  app.addHook("onRequest", async (req) => {
    if (req.method === "OPTIONS") return;
    if (!publicRoutes.has(req.url.split("?")[0])) {
      const match = req.headers.authorization?.match(/^Bearer (\S+)$/);
      const auth = await authenticate(match?.[1]);
      req.user = auth.user;
      req.sessionId = auth.session._id;
    }
    const module = rulesForRoute(req.routeOptions.url);
    if (module) requireRules(module, rules[module]);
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

  async function sessionFor(user: UserDoc) {
    const token = randomBytes(32).toString("base64url");
    const createdAt = new Date();
    const expiresAt = new Date(
      createdAt.getTime() +
        (options.sessionDays ?? Number(process.env.SESSION_TTL_DAYS ?? 7)) * 86400000,
    );
    await sessions.insertOne({ _id: tokenHash(token), userId: user._id, createdAt, expiresAt });
    return { token, user: publicUser(user), expiresAt };
  }

  // Every player gets their one Triangle Agency card when they sign in. A platform GM may also
  // have one, but only asks for it (GET /characters/me creates it), so GMs who never play keep
  // an empty card shelf of their own.
  async function ensurePlayerCard(user: UserDoc) {
    if (user.role !== "player" || !ta) return;
    try {
      await ta.ensureCard(publicUser(user));
    } catch (err) {
      app.log.error(
        { errorType: err instanceof Error ? err.name : typeof err },
        "TA could not provision a card during authentication",
      );
    }
  }

  app.get("/api/v1/protocol", async () => ({ data: protocolInfo }));
  app.get("/api/v1/health", async (_req, reply) => {
    await db.command({ ping: 1 });
    reply.header("Cache-Control", "no-store");
    reply.header("X-Agency-TA-Ready", String(ready.ta));
    reply.header("X-Agency-CoC7-Ready", String(ready.coc7));
    return { data: { status: "ok", database: "mongodb", apiVersion: "v1" } };
  });
  await registerQuotes(app, db);
  app.get("/api/v1/openapi.json", async () => openapi);
  app.post(
    "/api/v1/auth/register",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const body = registerSchema.parse(req.body);
      const user: UserDoc = {
        _id: randomUUID(),
        email: body.email,
        displayName: body.displayName,
        role: "player",
        passwordHash: await hashPassword(body.password),
        createdAt: new Date(),
      };
      await users.insertOne(user);
      await ensurePlayerCard(user);
      return reply.code(201).send({ data: await sessionFor(user) });
    },
  );
  app.post(
    "/api/v1/auth/login",
    { config: { rateLimit: { max: 15, timeWindow: "1 minute" } } },
    async (req) => {
      const body = loginSchema.parse(req.body);
      const user = await users.findOne({ email: body.email });
      const valid = await verifyPassword(
        body.password,
        user?.passwordHash ?? "scrypt:00000000000000000000000000000000:" + "0".repeat(128),
      );
      if (!user || !valid || (body.role && body.role !== user.role))
        throw new ApiError(401, "INVALID_CREDENTIALS", "邮箱、密码或登录入口不匹配。");
      await ensurePlayerCard(user);
      return { data: await sessionFor(user) };
    },
  );
  const notificationOutbox = createNotificationOutbox(app);
  const notify = await registerNotifications(app, db, io, notificationOutbox);
  await registerMail(app, db, notificationOutbox, notify);
  await registerAnnouncements(app, db, notificationOutbox, notify);
  const dice = await createDiceService(db, {
    // A dice route touching a module that did not initialize answers like that module's routes.
    unavailable: (module) =>
      rulesModules.includes(module as RulesModule)
        ? new RulesUnavailable(module as RulesModule)
        : new Error(`Unknown rules module ${module} used the dice service.`),
    log: (err, message) => app.log.error({ err }, message),
  });
  registerDiceRoutes(app, dice);
  const tables = await createTableService(db);
  const grants = await createGrantService(db, tables, {
    openHosting:
      options.openHosting ?? ["1", "true"].includes((process.env.OPEN_HOSTING ?? "").toLowerCase()),
  });
  registerGrantRoutes(app, grants);
  // The account, its host grants in effect, and the modules where it may start a table now.
  app.get("/api/v1/auth/me", async (req) => ({
    data: {
      ...req.user,
      grants: await grants.views(await grants.effective(req.user.id)),
      canLaunch: await grants.launchModules(req.user, rulesModules),
    },
  }));
  const [ta, coc7] = await Promise.all([
    initializeRules(app, "ta", async () => {
      const { registerTriangle } = await import("./triangle.js");
      return registerTriangle(app, db, io, {
        dice,
        tables,
        grants,
        archiveData: options.archiveData,
        mail: createMailQueries(db),
        announcement: createAnnouncementQueries(db),
      });
    }),
    initializeRules(app, "coc7", async () => {
      const [{ registerCoc7 }, { createCoc7Queries }] = await Promise.all([
        import("./coc7/api.js"),
        import("./coc7/queries.js"),
      ]);
      const queries = createCoc7Queries(db);
      await registerCoc7(app, db, queries, { dice, tables, grants });
      return queries;
    }),
  ]);
  const rules = { ta, coc7 };
  const ready = { ta: !!ta, coc7: !!coc7 };
  for (const module of rulesModules) if (ready[module]) dice.markReady(module);
  await grants.reconcile((err, message) => app.log.error({ err }, message));
  registerUnavailableRoutes(app, openapi, ready);
  registerOffline(app, {
    ta: () => requireRules("ta", ta),
    coc7: () => requireRules("coc7", coc7),
    sessionExpiry: async (sessionId) =>
      (await sessions.findOne({ _id: sessionId }, { projection: { expiresAt: 1 } }))?.expiresAt,
  });
  app.post("/api/v1/auth/logout", async (req) => {
    await sessions.deleteOne({ _id: req.sessionId });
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
      socket.data.sessionId = auth.session._id;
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
  io.on("connection", (socket) => {
    void socket.join(userRoom(socket.data.user.id));
    socket.on("room:join", async (payload: unknown, ack?: unknown) => {
      const respond = typeof ack === "function" ? ack : () => {};
      try {
        const { roomId } = z.object({ roomId: z.string().uuid() }).parse(payload);
        const session = await sessions.findOne({
          _id: socket.data.sessionId,
          expiresAt: { $gt: new Date() },
        });
        if (!session) throw new ApiError(401, "SESSION_EXPIRED", "登录已失效。");
        await requireRules("ta", ta).roomAccess(roomId, socket.data.user);
        await socket.join(`room:${roomId}`);
        respond({ ok: true });
      } catch (error) {
        respond({ ok: false, error: error instanceof ApiError ? error.code : "INVALID_ROOM" });
      }
    });
    socket.on("room:leave", async (payload: unknown) => {
      const body = z.object({ roomId: z.string().uuid() }).safeParse(payload);
      if (body.success) await socket.leave(`room:${body.data.roomId}`);
    });
  });
  app.addHook("onClose", async () => {
    dice.stop();
    await new Promise<void>((resolve) => io.close(() => resolve()));
    await client.close();
  });
  return { app, client, db, io, dice, tables, grants };
}
