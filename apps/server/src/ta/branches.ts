import { randomUUID, randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Collection, Document } from "mongodb";
import { z } from "zod";
import {
  ApiError,
  isPlatformGm,
  detectImage,
  arr,
  obj,
  str,
  bool,
  int,
  nullable,
  type AuthUser,
  type ModuleStorage,
  type RouteContract,
} from "../sdk/index.js";

export const HQ = "hq";
const code = () => randomBytes(10).toString("hex");
const name = z.string().trim().min(1).max(36);
const site = z
  .object({
    headline: z.string().trim().min(1).max(32),
    intro: z.string().trim().min(1).max(80),
    description: z.string().trim().min(1).max(450),
    about: z.string().trim().min(1).max(800),
    accent: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
    cover: z
      .string()
      .max(720000)
      .regex(/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/)
      .refine((value) => {
        const [head, body] = value.split(",");
        return !!body && head === `data:${detectImage(Buffer.from(body, "base64"))};base64`;
      })
      .nullable(),
  })
  .strict();
const create = z.object({ name }).strict();
const join = z
  .object({
    invite: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[0-9a-f]{20}$/),
  })
  .strict();
const update = z.object({ name, version: z.int().nonnegative(), site: site.nullable() }).strict();
type Branch = {
  _id: string;
  name: string;
  managerId: string | null;
  memberIds: string[];
  invite: string;
  version: number;
  site: z.infer<typeof site> | null;
};
// Scope is attached only to a request-local copy of the account. Never mutate its platform role.
const scopes = new WeakMap<object, { id: string; manager: boolean }>();
export const branchOf = (user: object) => scopes.get(user)?.id ?? HQ;
export const manages = (user: AuthUser) => scopes.get(user)?.manager ?? isPlatformGm(user);
const manager = (b: Branch, u: AuthUser) => (b._id === HQ ? isPlatformGm(u) : b.managerId === u.id);
const summary = (b: Branch, u: AuthUser) => ({
  id: b._id,
  name: b.name,
  manager: manager(b, u),
  version: b.version,
});
const view = (b: Branch, u: AuthUser) => ({
  ...summary(b, u),
  invite: manager(b, u) ? b.invite : null,
  site: b.site ? site.strip().parse(b.site) : null,
});
const info = { id: str, name: str, manager: bool, version: int };
const style = {
  headline: str,
  intro: str,
  description: str,
  about: str,
  accent: str,
  cover: nullable(str),
};
const detail = { ...info, invite: nullable(str), site: nullable(obj(style, Object.keys(style))) };
const response = obj(detail, Object.keys(detail));
export const branchRequests = {
  "POST /ta/branches": create,
  "POST /ta/branches/join": join,
  "PUT /ta/branches/{id}": update,
};
export const branchRoutes: RouteContract[] = [
  {
    method: "get",
    path: "/ta/branches",
    summary: "仅列出本人管理或加入的公司",
    response: arr(obj(info, Object.keys(info))),
  },
  {
    method: "post",
    path: "/ta/branches",
    summary: "成立分公司，创建者成为该公司总经理",
    schema: create,
    status: ["201"],
    response,
  },
  {
    method: "post",
    path: "/ta/branches/join",
    summary: "使用邀请码加入一家分公司",
    schema: join,
    response,
  },
  {
    method: "get",
    path: "/ta/branches/{id}",
    summary: "读取本公司官网设置，仅分公司总经理可见邀请码",
    response,
  },
  {
    method: "put",
    path: "/ta/branches/{id}",
    summary: "总经理修改本公司官网，site 为 null 时恢复默认样式",
    schema: update,
    response,
  },
];

// Create the replacement index before retiring the old global constraint. A restart
// can resume at any step, including between the two collection migrations.
export async function migrateBranchIndex<T extends Document>(
  collection: Collection<T>,
  field: "ownerId" | "code",
) {
  const docs = collection as unknown as Collection<Document>;
  await docs.updateMany({ branchId: { $exists: false } }, { $set: { branchId: HQ } });
  await docs.createIndex({ branchId: 1, [field]: 1 }, { unique: true });
  for (const index of await docs.listIndexes().toArray()) {
    if (
      index.unique &&
      index.name &&
      index.key[field] === 1 &&
      Object.keys(index.key).length === 1
    ) {
      try {
        await docs.dropIndex(index.name);
      } catch (e) {
        if ((e as { code?: number }).code !== 27) throw e;
      }
    }
  }
}
export async function registerBranches(
  app: FastifyInstance,
  storage: ModuleStorage,
  ensureCard: (u: AuthUser, branchId: string) => Promise<unknown>,
  openHQ: boolean,
  canFound: (user: AuthUser) => Promise<boolean>,
) {
  const cards = storage.collection<{ _id: string; branchId: string; ownerId: string }>(
    "characters",
  );
  const branches = storage.collection<Branch>("taBranches");
  await branches.createIndex({ invite: 1 }, { unique: true });
  await branches.createIndex({ memberIds: 1 });
  await branches.updateOne(
    { _id: HQ },
    {
      $setOnInsert: {
        name: "总公司",
        managerId: null,
        memberIds: [],
        invite: code(),
        version: 0,
        site: null,
      },
    },
    { upsert: true },
  );
  const denied = () => new ApiError(404, "TA_BRANCH_NOT_FOUND", "未找到公司或您尚未加入。");
  const hqMember = async (u: AuthUser) =>
    isPlatformGm(u) ||
    openHQ ||
    !!(await cards.findOne({ branchId: HQ, ownerId: u.id }, { projection: { _id: 1 } }));
  const member = async (id: string, u: AuthUser) => {
    if (id === HQ) {
      if (!(await hqMember(u))) throw denied();
      return { _id: id };
    }
    return { _id: id, memberIds: u.id };
  };
  const base = "/api/v1/ta/branches";
  app.addHook("preHandler", async (req, reply) => {
    if (req.method === "OPTIONS" || !req.user) return;
    reply.header("Cache-Control", "private, no-store");
    if (req.routeOptions.url?.startsWith(base)) return;
    const scope = await resolve(req.user, req.headers["x-ta-branch"]);
    req.user = { ...req.user };
    scopes.set(req.user, scope);
  });
  async function resolve(user: AuthUser, header: unknown) {
    const id = header === undefined ? HQ : header;
    if (typeof id !== "string" || (id !== HQ && !z.uuid().safeParse(id).success)) throw denied();
    const b = await branches.findOne(await member(id, user), { projection: { managerId: 1 } });
    if (!b) throw denied();
    return { id: b._id, manager: manager(b, user) };
  }
  app.get(base, async (req) => ({
    data: (
      await branches
        .find(
          {
            $or: [...((await hqMember(req.user)) ? [{ _id: HQ }] : []), { memberIds: req.user.id }],
          },
          { projection: { site: 0, invite: 0, memberIds: 0 } },
        )
        .toArray()
    ).map((b) => summary(b, req.user)),
  }));
  app.post(base, async (req, reply) => {
    const { name } = create.parse(req.body);
    if (!(await canFound(req.user)))
      throw new ApiError(403, "TA_BRANCH_RESTRICTED", "现有平台设置仅允许平台 GM 成立新公司。");
    const b: Branch = {
      _id: randomUUID(),
      name,
      managerId: req.user.id,
      memberIds: [req.user.id],
      invite: code(),
      version: 0,
      site: null,
    };
    await branches.insertOne(b);
    return reply.code(201).send({ data: view(b, req.user) });
  });
  app.post(base + "/join", async (req) => {
    const { invite } = join.parse(req.body);
    const b = await branches.findOne({ invite });
    if (b && b._id !== HQ)
      await branches.updateOne({ _id: b._id, invite }, { $addToSet: { memberIds: req.user.id } });
    if (!b) throw denied();
    if (!manager(b, req.user)) await ensureCard(req.user, b._id);
    return { data: view(b, req.user) };
  });
  const idOf = (params: unknown) =>
    z.object({ id: z.union([z.literal(HQ), z.uuid()]) }).parse(params).id;
  app.get(base + "/:id", async (req, reply) => {
    const b = await branches.findOne(await member(idOf(req.params), req.user));
    if (!b) throw denied();
    reply.header("Cache-Control", "private, no-store");
    return { data: view(b, req.user) };
  });
  app.put(base + "/:id", { bodyLimit: 800000 }, async (req) => {
    const id = idOf(req.params);
    const { version, ...changes } = update.parse(req.body);
    const b = await branches.findOne(await member(id, req.user));
    if (!b) throw denied();
    if (!manager(b, req.user))
      throw new ApiError(403, "TA_BRANCH_MANAGER", "仅本公司的总经理可以修改官网。");
    const saved = await branches.findOneAndUpdate(
      { _id: id, version, managerId: b.managerId },
      { $set: changes, $inc: { version: 1 } },
      { returnDocument: "after" },
    );
    if (!saved) throw new ApiError(409, "TA_BRANCH_VERSION", "官网已更新，请刷新后再编辑。");
    return { data: view(saved, req.user) };
  });
  return {
    hqMember,
    resolve,
    async roster(id: string) {
      if (id === HQ)
        return {
          ids: openHQ ? null : await cards.distinct("ownerId", { branchId: HQ }),
          managerId: null,
        };
      const b = await branches.findOne({ _id: id }, { projection: { managerId: 1, memberIds: 1 } });
      if (!b) throw denied();
      return { ids: b.memberIds, managerId: b.managerId };
    },
    async employeeCount(user: AuthUser) {
      if (branchOf(user) === HQ)
        return cards.countDocuments({ branchId: HQ, ownerId: { $ne: user.id } });
      const b = await branches.findOne({ _id: branchOf(user) }, { projection: { memberIds: 1 } });
      return Math.max(0, (b?.memberIds.length ?? 1) - 1);
    },
    async has(id: string, uid: string) {
      return (
        id === HQ || !!(await branches.countDocuments({ _id: id, memberIds: uid }, { limit: 1 }))
      );
    },
  };
}
