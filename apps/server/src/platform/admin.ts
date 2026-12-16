import { randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Db } from "mongodb";
import { z } from "zod";
import { ApiError } from "./errors.js";
import {
  hashPassword,
  verifyPassword,
  isPlatformGm,
  publicUser,
  type UserDoc,
} from "./accounts.js";
import {
  cloudPolicy,
  cloudWrite,
  accountsQuery,
  createGm,
  mailUpdate,
  resetAccount,
  sdkConfirm,
  policyUpdate,
} from "./admin-contract.js";
import { checkSdkId, sdkPreviews } from "./sdk-packages.js";
import { readPackage, packagesOf } from "./module-packages.js";
import { createSender, type MailDelivery } from "./sender.js";
import type { AnyModule, ModuleRegistry } from "../sdk/index.js";

type Policy = { _id: string; peers: boolean };
export function hostingPolicies(db: Db) {
  const policies = db.collection<Policy>("hostingPolicies");
  return {
    get: async (id: string) => (await policies.findOne({ _id: id }))?.peers,
    async all() {
      return new Map((await policies.find().toArray()).map((p) => [p._id, p.peers]));
    },
    async set(id: string, policy: "default" | "gm" | "peers") {
      if (policy === "default") await policies.deleteOne({ _id: id });
      else
        await policies.updateOne(
          { _id: id },
          { $set: { peers: policy === "peers" } },
          { upsert: true },
        );
    },
  };
}
const accountView = (u: UserDoc) => ({
  ...publicUser(u),
  createdAt: u.createdAt,
  temporaryPasswordUntil: u.temporaryPasswordUntil ?? null,
});
const limited = { config: { rateLimit: { max: 6, timeWindow: "1 minute" } } };
export function registerAdmin(
  app: FastifyInstance,
  db: Db,
  options: {
    registry: () => ModuleRegistry;
    ready: (id: string) => boolean;
    hasTables: (id: string) => boolean;
    policies: ReturnType<typeof hostingPolicies>;
    openHosting: boolean;
    disconnect: (id: string, revision: string) => void;
    install: (json: string, actor: string) => Promise<AnyModule>;
    deliver?: MailDelivery;
    reloadApi?: () => void;
  },
) {
  const previews = sdkPreviews();
  const packages = packagesOf(db);
  const users = db.collection<UserDoc>("users");
  const sender = createSender(db, options.deliver);
  const actor = async (req: FastifyRequest, password: string) => {
    const user = await users.findOne({ _id: req.user.id, role: "gm" });
    if (
      !user ||
      user.temporaryPasswordUntil ||
      !(await verifyPassword(password, user.passwordHash))
    )
      throw new ApiError(403, "ADMIN_CONFIRMATION", "请核对当前平台 GM 的密码。");
  };
  const cloud = db.collection<{ _id: string; revision: number; updatedAt: Date; payload: string }>(
    "privateBackups",
  );
  const configuration = db.collection<{ _id: string; enabled: boolean }>("platformSettings");
  const enabled = async () =>
    (await configuration.findOne({ _id: "cloudStorage" }))?.enabled === true;
  const backupId = (req: FastifyRequest) =>
    `${req.user.id}:${z.object({ kind: z.enum(["map", "studio"]) }).parse(req.params).kind}`;
  const settings = async () => {
    const [policies, installed, smtp] = await Promise.all([
      options.policies.all(),
      packages
        .find(
          {},
          {
            projection: {
              _id: 1,
              "sdkPackage.descriptor": 1,
              "sdkPackage.state": 1,
              "sdkPackage.startedAt": 1,
              "sdkPackage.sha256": 1,
            },
          },
        )
        .toArray(),
      sender.current(),
    ]);
    const hosting = options
      .registry()
      .modules.filter((m) => options.ready(m.id) && options.hasTables(m.id))
      .map((m) => {
        const override = policies.get(m.id);
        return {
          id: m.id,
          name: m.name,
          policy: override === undefined ? "default" : override ? "peers" : "gm",
          enabled:
            override ?? (!!m.tables.peerHosting || (options.openHosting && m.tables.openHosting)),
          installed: installed.some((d) => d._id === m.id && !d.sdkPackage),
        };
      });
    const sdkModules = installed.flatMap(({ _id, sdkPackage: pack }) => {
      if (!pack) return [];
      const { name, version } = pack.descriptor;
      const interrupted =
        pack.state === "loading" &&
        pack.startedAt &&
        pack.startedAt.getTime() < Date.now() - 300_000;
      const state = interrupted
        ? "failed"
        : pack.state === "running" && !options.ready(_id)
          ? "pending"
          : pack.state;
      return [{ id: _id, name, version, state, sha256: pack.sha256 }];
    });
    return { hosting, smtp: sender.view(smtp), sdkModules, cloudEnabled: await enabled() };
  };
  // Central authorization precedes parsing, including multipart uploads. A table GM
  // and a platform GM are distinct roles even with peer hosting turned on.
  app.addHook("onRequest", async (req, reply) => {
    if (!req.routeOptions.url?.startsWith("/api/v1/admin/")) return;
    reply.header("Cache-Control", "private, no-store");
    if (!req.user || !isPlatformGm(req.user))
      throw new ApiError(403, "GM_REQUIRED", "只有平台 GM 可以管理系统设置。");
  });
  app.put("/api/v1/admin/cloud-storage", async (req) => {
    const data = cloudPolicy.parse(req.body);
    await configuration.updateOne({ _id: "cloudStorage" }, { $set: data }, { upsert: true });
    return { data };
  });
  app.get("/api/v1/cloud/:kind", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const _id = backupId(req);
    const active = await enabled();
    const item = active ? await cloud.findOne({ _id }) : null;
    return {
      data: {
        enabled: active,
        revision: item?.revision ?? 0,
        updatedAt: item?.updatedAt ?? null,
        payload: item?.payload ?? null,
      },
    };
  });
  app.put(
    "/api/v1/cloud/:kind",
    { bodyLimit: 12 * 1024 * 1024, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req) => {
      const _id = backupId(req);
      const { revision, payload } = cloudWrite.parse(req.body);
      if (!(await enabled())) throw new ApiError(403, "CLOUD_DISABLED", "平台未开启云存储。");
      const updatedAt = new Date();
      const conflict = () =>
        new ApiError(409, "CLOUD_CONFLICT", "云端工程已更新，请重新核对版本。");
      if (revision === 0) {
        try {
          await cloud.insertOne({ _id, revision: 1, payload, updatedAt });
        } catch (e) {
          if (e && typeof e === "object" && "code" in e && e.code === 11000) throw conflict();
          throw e;
        }
      } else if (
        !(
          await cloud.updateOne(
            { _id, revision },
            { $set: { payload, updatedAt }, $inc: { revision: 1 } },
          )
        ).matchedCount
      )
        throw conflict();
      return { data: { revision: revision + 1, updatedAt } };
    },
  );
  app.get("/api/v1/admin/settings", async () => ({ data: await settings() }));
  app.put("/api/v1/admin/hosting/:id", async (req) => {
    const { id } = z.object({ id: z.string().min(1).max(100) }).parse(req.params);
    if (!options.ready(id) || !options.hasTables(id))
      throw new ApiError(404, "ADMIN_MODULE", "该模块不可用或未注册桌服务。");
    await options.policies.set(id, policyUpdate.parse(req.body).policy);
    return { data: (await settings()).hosting.find((m) => m.id === id)! };
  });
  app.get("/api/v1/admin/users", async (req) => {
    const { q, role, limit, offset } = accountsQuery.parse(req.query);
    const term = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const filter = {
      ...(role && { role }),
      ...(q && { $or: [{ displayName: term }, { email: term }, { _id: term }] }),
    };
    const [list, total] = await Promise.all([
      users
        .find(filter, {
          projection: {
            _id: 1,
            displayName: 1,
            email: 1,
            role: 1,
            createdAt: 1,
            temporaryPasswordUntil: 1,
          },
        })
        .sort({ createdAt: -1, _id: -1 })
        .skip(offset)
        .limit(limit)
        .toArray(),
      users.countDocuments(filter),
    ]);
    return { data: { items: list.map(accountView), total, limit, offset } };
  });
  app.post("/api/v1/admin/gms", limited, async (req, reply) => {
    const body = createGm.parse(req.body);
    await actor(req, body.currentPassword);
    const user: UserDoc = {
      _id: randomUUID(),
      displayName: body.displayName,
      email: body.email,
      role: "gm",
      createdAt: new Date(),
      passwordHash: await hashPassword(body.password),
    };
    await users.insertOne(user);
    return reply.code(201).send({ data: accountView(user) });
  });
  app.put("/api/v1/admin/smtp", limited, async (req) => {
    const body = mailUpdate.parse(req.body);
    await actor(req, body.currentPassword);
    return { data: await sender.save(body) };
  });
  app.post("/api/v1/admin/smtp/test", limited, async (req) => {
    const smtp = await sender.current();
    if (!smtp) throw new ApiError(409, "SMTP_UNCONFIGURED", "请先保存发信邮箱。");
    await sender.sendMessage(
      smtp,
      req.user.email,
      "AgencyOS · 发信测试",
      "这是一封测试邮件。平台发信服务已成功连接。",
    );
    return { data: { sent: true } };
  });
  app.post("/api/v1/admin/users/:id/password", limited, async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const body = resetAccount.parse(req.body);
    await actor(req, body.currentPassword);
    if (id === req.user.id)
      throw new ApiError(409, "ADMIN_SELF_PASSWORD", "请在个人资料中修改自己的密码。");
    const target = await users.findOne({ _id: id });
    if (!target) throw new ApiError(404, "ADMIN_USER", "找不到该用户。");
    const smtp = await sender.current();
    if (smtp?.enabled ? body.temporaryPassword !== undefined : !body.temporaryPassword)
      throw new ApiError(409, "ADMIN_DELIVERY", "发信设置与当前操作不符，请刷新页面后重试。");
    const password = body.temporaryPassword ?? randomBytes(18).toString("base64url");
    if (await verifyPassword(password, target.passwordHash))
      throw new ApiError(400, "ADMIN_PASSWORD_SAME", "临时密码不能与原密码相同。");
    const passwordHash = await hashPassword(password),
      revision = randomUUID();
    const expiresAt = new Date(Date.now() + 30 * 60_000);
    if (smtp?.enabled)
      await sender.sendMessage(
        smtp,
        target.email,
        "AgencyOS · 密码已重置",
        `平台 GM 已为您的账号重置密码。临时密码：${password}\n请在 30 分钟内通过${target.role === "gm" ? "管理员" : "员工"}登录入口输入临时密码，并设置新密码。请勿转发本邮件。如非本人申请，请联系平台 GM。`,
      );
    const result = await users.updateOne(
      { _id: id, passwordHash: target.passwordHash, email: target.email },
      {
        $set: {
          passwordHash,
          temporaryPasswordUntil: expiresAt,
          passwordChange: { revision, sessionId: "" },
        },
      },
    );
    if (!result.matchedCount)
      throw new ApiError(
        409,
        "ADMIN_RESET_CONFLICT",
        "账号已被更新，本次临时密码未生效，请重新核对。",
      );
    options.disconnect(id, revision);
    return { data: { delivery: smtp?.enabled ? "email" : "manual", expiresAt } };
  });
  app.post("/api/v1/admin/modules", limited, async (req, reply) => {
    const pack = await readPackage(req);
    if (pack.kind === "sdk") {
      checkSdkId(pack.descriptor.id, options.registry());
      if (await packages.findOne({ _id: pack.descriptor.id }, { projection: { _id: 1 } }))
        throw new ApiError(409, "PACKAGE_CONFLICT", "该 ID 已被其他模块占用。");
      return reply.code(202).send({ data: previews.stage(req.sessionId, pack) });
    }
    const { id, name, version } = await options.install(pack.json, req.user.id);
    return reply.code(201).send({ data: { id, name, version } });
  });
  app.delete("/api/v1/admin/modules/previews/:id", async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    previews.cancel(req.sessionId, id);
    return { data: { cancelled: true } };
  });
  app.delete("/api/v1/admin/modules/failed/:id", async (req, reply) => {
    const { id } = z.object({ id: z.string().min(1).max(40) }).parse(req.params);
    const removed = await packages.deleteOne({
      _id: id,
      $or: [
        { "sdkPackage.state": "failed" },
        {
          "sdkPackage.state": "loading",
          "sdkPackage.startedAt": { $lt: new Date(Date.now() - 300_000) },
        },
      ],
    });
    if (!removed.deletedCount)
      throw new ApiError(409, "PACKAGE_NOT_FAILED", "只允许移除未能加载的 SDK 模块包。");
    if (options.reloadApi) reply.raw.once("finish", options.reloadApi);
    return { data: { removed: true } };
  });
  app.post("/api/v1/admin/modules/confirm", limited, async (req, reply) => {
    const body = sdkConfirm.parse(req.body);
    await actor(req, body.currentPassword);
    const pack = await previews.take(req.sessionId, body.previewId, body.sha256);
    const id = pack.descriptor.id;
    checkSdkId(id, options.registry());
    await packages.insertOne({
      _id: id,
      json: JSON.stringify(pack.descriptor),
      installedBy: req.user.id,
      createdAt: new Date(),
      sdkPackage: {
        sha256: pack.sha256,
        descriptor: pack.descriptor,
        archive: pack.archive.toString("base64"),
        state: "pending",
      },
    });
    if (options.reloadApi) reply.raw.once("finish", options.reloadApi);
    return reply.code(202).send({ data: { id, reloading: !!options.reloadApi } });
  });
}
