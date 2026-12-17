import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Binary, type Db } from "mongodb";
import { z } from "zod";
import type { AuthUser } from "./accounts.js";
import { ApiError } from "./errors.js";

// Each account's token catalog: tokens (pawn looks) it keeps for the tactical map. A generated
// token is the recipe the character generator makes (`lpc1:…` or `mini1:…`), drawn by the
// client; an uploaded token is a PNG sprite sheet. The two kinds have separate quotas.
//
// An uploaded sheet's image URL names the SHA-256 of its bytes (`?v=<sha256>`), and a response to
// such a URL is immutable: clients keep the image under the hash and fetch it again only when
// the list shows another one.

export const tokenLimits = {
  /** The most generated tokens one account keeps. */
  generated: 50,
  /** The most uploaded tokens one account keeps. */
  uploaded: 10,
  /** The largest uploaded PNG, in bytes. Every saved sheet also fits a tactical map design. */
  pngBytes: 300 * 1024,
  /** The longest name, in characters. */
  name: 40,
} as const;

export const tokenKinds = ["generated", "uploaded"] as const;
export type TokenKind = (typeof tokenKinds)[number];

type TokenDoc = {
  _id: string;
  owner: string;
  kind: TokenKind;
  name: string;
  /** A generated token's recipe. */
  recipe?: string;
  /** An uploaded token's PNG. */
  png?: Binary;
  size?: number;
  sha256?: string;
  width?: number;
  height?: number;
  version: number;
  createdAt: Date;
  updatedAt: Date;
};

type QuotaDoc = { _id: string; generated: number; uploaded: number };

export type TokenView = {
  id: string;
  kind: TokenKind;
  name: string;
  /** lpc: the LPC generator (64 px frames); mini: the chibi generator (32 px); png: uploaded. */
  style: "lpc" | "mini" | "png";
  /** Pixels per frame. */
  frame: number;
  recipe?: string;
  imageUrl?: string;
  sha256?: string;
  size?: number;
  version: number;
  createdAt: Date;
  updatedAt: Date;
};

const recipePattern = /^(?:lpc1|mini1):[a-z0-9_:]{1,150}$/;
const pngPrefix = "data:image/png;base64,";
const nameSchema = z.string().trim().min(1).max(tokenLimits.name);
export const createTokenSchema = z
  .object({ kind: z.enum(tokenKinds), name: nameSchema, sprite: z.string().max(450_000) })
  .strict();
export const patchTokenSchema = z
  .object({
    name: nameSchema.optional(),
    sprite: z.string().max(450_000).optional(),
    version: z.number().int().min(1).optional(),
  })
  .strict()
  .refine((b) => b.name !== undefined || b.sprite !== undefined, {
    message: "name 和 sprite 至少要有一个",
  });
const imageQuerySchema = z
  .object({
    v: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
  })
  .strict();
const idSchema = z.object({ tokenId: z.string().uuid() });
export const tokenLibraryRequestSchemas = {
  "POST /tokens": createTokenSchema,
  "PATCH /tokens/{tokenId}": patchTokenSchema,
};

const notFound = () => new ApiError(404, "TOKEN_NOT_FOUND", "没有找到这个棋子。");
const limitReached = (kind: TokenKind) =>
  kind === "generated"
    ? new ApiError(409, "TOKEN_LIMIT", "生成的棋子最多保存 50 个，先删掉一些再保存。")
    : new ApiError(409, "TOKEN_LIMIT", "上传的棋子最多保存 10 个，先删掉一些再上传。");
const badRecipe = () =>
  new ApiError(400, "TOKEN_SPRITE", "棋子配方无效，请在角色生成器里重新生成。");
const badPng = () =>
  new ApiError(
    400,
    "TOKEN_SPRITE",
    "请上传 96×160 或 192×320 的 PNG 精灵图（每帧 32 或 64 像素，三列五行）。",
  );
const tooLarge = () => new ApiError(413, "TOKEN_TOO_LARGE", "PNG 精灵图最大 300 KB。");
const wrongKind = () =>
  new ApiError(400, "TOKEN_KIND", "生成的棋子只能换配方，上传的棋子只能换 PNG。");
const stale = () => new ApiError(409, "TOKEN_STALE", "这张精灵图已经换过了，请重新读取棋子目录。");
const versionConflict = () =>
  new ApiError(409, "TOKEN_VERSION", "这个棋子刚刚在别处改过，请重新读取后再改。");

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

/** A sprite sheet as stored: an uploaded PNG's bytes and size, checked. */
function pngOf(sprite: string) {
  if (!sprite.startsWith(pngPrefix) || !/^[A-Za-z0-9+/]+=*$/.test(sprite.slice(pngPrefix.length)))
    throw badPng();
  const bytes = Buffer.from(sprite.slice(pngPrefix.length), "base64");
  if (bytes.length > tokenLimits.pngBytes) throw tooLarge();
  if (
    bytes.length < 33 ||
    bytes.readUInt32BE(0) !== 0x89504e47 ||
    bytes.readUInt32BE(4) !== 0x0d0a1a0a ||
    bytes.toString("latin1", 12, 16) !== "IHDR"
  )
    throw badPng();
  const width = bytes.readUInt32BE(16),
    height = bytes.readUInt32BE(20);
  if (![96, 192].includes(width) || width * 5 !== height * 3) throw badPng();
  return { bytes, width, height };
}

function recipeOf(sprite: string) {
  if (!recipePattern.test(sprite)) throw badRecipe();
  return sprite;
}

const imageUrl = (doc: Pick<TokenDoc, "_id" | "sha256">) =>
  `/api/v1/tokens/${doc._id}/image?v=${doc.sha256}`;

export function tokenView(doc: TokenDoc): TokenView {
  const base = {
    id: doc._id,
    kind: doc.kind,
    name: doc.name,
    version: doc.version,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
  if (doc.kind === "generated") {
    const mini = doc.recipe!.startsWith("mini1:");
    return { ...base, style: mini ? "mini" : "lpc", frame: mini ? 32 : 64, recipe: doc.recipe };
  }
  return {
    ...base,
    style: "png",
    frame: (doc.width ?? 96) / 3,
    imageUrl: imageUrl(doc),
    sha256: doc.sha256,
    size: doc.size,
  };
}

export type TokenLibrary = Awaited<ReturnType<typeof createTokenLibrary>>;

export async function createTokenLibrary(db: Db) {
  const tokens = db.collection<TokenDoc>("tokenLibrary");
  const quotas = db.collection<QuotaDoc>("tokenLibraryQuota");
  await tokens.createIndex({ owner: 1, createdAt: -1 });

  async function counts(owner: string) {
    const rows = await tokens
      .aggregate<{ _id: TokenKind; n: number }>([
        { $match: { owner } },
        { $group: { _id: "$kind", n: { $sum: 1 } } },
      ])
      .toArray();
    const found = Object.fromEntries(rows.map((r) => [r._id, r.n]));
    return { generated: found.generated ?? 0, uploaded: found.uploaded ?? 0 };
  }

  /** Takes one place of `kind` for `owner`, or answers TOKEN_LIMIT; concurrent saves never exceed it. */
  async function reserve(owner: string, kind: TokenKind) {
    await quotas.updateOne({ _id: owner }, { $setOnInsert: await counts(owner) }, { upsert: true });
    const taken = await quotas.findOneAndUpdate(
      { _id: owner, [kind]: { $lt: tokenLimits[kind] } },
      { $inc: { [kind]: 1 } },
    );
    if (!taken) throw limitReached(kind);
  }
  const release = (owner: string, kind: TokenKind) =>
    quotas.updateOne({ _id: owner, [kind]: { $gt: 0 } }, { $inc: { [kind]: -1 } });

  async function own(id: string, user: AuthUser) {
    const doc = await tokens.findOne({ _id: id, owner: user.id });
    if (!doc) throw notFound();
    return doc;
  }

  function content(kind: TokenKind, sprite: string) {
    if (kind === "generated") return { recipe: recipeOf(sprite) };
    const { bytes, width, height } = pngOf(sprite);
    return { png: new Binary(bytes), size: bytes.length, sha256: sha256(bytes), width, height };
  }

  return {
    async list(user: AuthUser) {
      const items = await tokens
        .find({ owner: user.id }, { projection: { png: 0 } })
        .sort({ createdAt: -1, _id: 1 })
        .toArray();
      const used = { generated: 0, uploaded: 0 };
      for (const doc of items) used[doc.kind]++;
      // The counter heals here if a save stopped between taking a place and storing the token.
      await quotas.updateOne({ _id: user.id }, { $set: used }, { upsert: true });
      return { items: items.map(tokenView), counts: used, limits: { ...tokenLimits } };
    },

    async create(user: AuthUser, body: z.infer<typeof createTokenSchema>) {
      const stored = content(body.kind, body.sprite);
      await reserve(user.id, body.kind);
      const now = new Date();
      const doc: TokenDoc = {
        _id: randomUUID(),
        owner: user.id,
        kind: body.kind,
        name: body.name,
        ...stored,
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      try {
        await tokens.insertOne(doc);
      } catch (err) {
        await release(user.id, body.kind);
        throw err;
      }
      return tokenView(doc);
    },

    async patch(id: string, user: AuthUser, body: z.infer<typeof patchTokenSchema>) {
      const doc = await own(id, user);
      if (body.version !== undefined && body.version !== doc.version) throw versionConflict();
      const set: Partial<TokenDoc> = { updatedAt: new Date() };
      if (body.name !== undefined) set.name = body.name;
      if (body.sprite !== undefined) {
        const generated = recipePattern.test(body.sprite);
        if (generated !== (doc.kind === "generated")) throw wrongKind();
        Object.assign(set, content(doc.kind, body.sprite));
      }
      const updated = await tokens.findOneAndUpdate(
        { _id: id, owner: user.id, version: doc.version },
        { $set: set, $inc: { version: 1 } },
        { returnDocument: "after", projection: { png: 0 } },
      );
      if (!updated) throw versionConflict();
      return tokenView(updated);
    },

    async remove(id: string, user: AuthUser) {
      const doc = await tokens.findOneAndDelete(
        { _id: id, owner: user.id },
        { projection: { png: 0 } },
      );
      if (!doc) throw notFound();
      await release(user.id, doc.kind);
      return { deleted: true };
    },

    async image(id: string, user: AuthUser, v: string | undefined) {
      const doc = await own(id, user);
      if (doc.kind !== "uploaded" || !doc.png) throw notFound();
      if (v !== undefined && v !== doc.sha256) throw stale();
      return {
        bytes: Buffer.from(doc.png.buffer),
        sha256: doc.sha256!,
        immutable: v !== undefined,
      };
    },
  };
}

function ids(params: unknown) {
  const parsed = idSchema.safeParse(params);
  if (!parsed.success) throw notFound();
  return parsed.data.tokenId;
}

function sendImage(
  req: FastifyRequest,
  reply: FastifyReply,
  image: { bytes: Buffer; sha256: string; immutable: boolean },
) {
  const etag = `"${image.sha256}"`;
  reply
    .header("ETag", etag)
    .header(
      "Cache-Control",
      image.immutable ? "private, max-age=31536000, immutable" : "private, no-cache",
    )
    .header("X-Content-Type-Options", "nosniff")
    .header("Content-Security-Policy", "sandbox; default-src 'none'");
  const match = req.headers["if-none-match"];
  if (match && match.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag))
    return reply.code(304).send();
  return reply.type("image/png").send(image.bytes);
}

export function registerTokenLibraryRoutes(app: FastifyInstance, library: TokenLibrary) {
  app.get("/api/v1/tokens", async (req) => ({ data: await library.list(req.user) }));
  app.post(
    "/api/v1/tokens",
    { bodyLimit: 512 * 1024, config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (req, reply) =>
      reply
        .code(201)
        .send({ data: await library.create(req.user, createTokenSchema.parse(req.body)) }),
  );
  app.patch("/api/v1/tokens/:tokenId", { bodyLimit: 512 * 1024 }, async (req) => ({
    data: await library.patch(ids(req.params), req.user, patchTokenSchema.parse(req.body)),
  }));
  app.delete("/api/v1/tokens/:tokenId", async (req) => ({
    data: await library.remove(ids(req.params), req.user),
  }));
  app.get("/api/v1/tokens/:tokenId/image", async (req, reply) => {
    const query = imageQuerySchema.parse(req.query ?? {});
    return sendImage(req, reply, await library.image(ids(req.params), req.user, query.v));
  });
}
