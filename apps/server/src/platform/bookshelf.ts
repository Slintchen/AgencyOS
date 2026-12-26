import { randomUUID, createHash } from "node:crypto";
import { readFile, readdir, lstat } from "node:fs/promises";
import { join } from "node:path";
import { finished } from "node:stream/promises";
import { GridFSBucket, ObjectId, type Db } from "mongodb";
import type { FastifyInstance, FastifyRequest } from "fastify";
import png from "pngjs";
import { z } from "zod";
import {
  mapResourceIssue,
  projectAdaptationsIssue,
  readHeader,
} from "../../../../packages/studio-core/project.js";
import { ApiError } from "./errors.js";
import { tacticalSetup } from "./tactical-setup.js";
import { arr, bool, int, nullable, obj, str, uuid, date, en, type Schema } from "../sdk/schema.js";
import type { RouteContract } from "../sdk/index.js";

const MiB = 1024 * 1024;
export const defaultShelfMiB = 50;
const maxProject = 100 * MiB;
const coverString = z
  .string()
  .min(1)
  .max(2796204)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/)
  .nullable();
const upload = z.object({ payload: z.string().min(1), cover: coverString.optional() }).strict();
const publication = z
  .object({
    author: z.string().trim().min(1).max(80),
    summary: z.string().trim().min(1).max(500),
    license: z.string().trim().min(1).max(200),
  })
  .strict();
const share = z.union([
  publication.extend({
    shared: z.literal(true),
    completed: z.literal(true),
    consent: z.literal(true),
  }),
  z.object({ shared: z.literal(false) }).strict(),
]);
const coverUpdate = z.object({ cover: coverString }).strict();
export const shelfRequests = {
  "POST /bookshelf": upload,
  "PUT /bookshelf/{id}/cover": coverUpdate,
  "PUT /bookshelf/{id}/sharing": share,
};
const all = (props: Record<string, Schema>) => obj(props, Object.keys(props));
const item = all({
  id: uuid,
  title: str,
  chapters: int,
  bytes: int,
  hasCover: bool,
  updatedAt: date,
  source: en("repository", "community"),
  publication: nullable(all({ author: str, summary: str, license: str })),
});
const revisionPattern = /^[a-f0-9]{64}$/;
const revision = { ...str, pattern: revisionPattern.source };
const storeItem = obj(
  {
    ...item.properties,
    repository: all({ slug: { ...str, pattern: "^[a-z0-9-]{1,64}$" }, revision }),
  },
  item.required,
);
const pinned = [
  {
    name: "revision",
    in: "query",
    schema: revision,
    description:
      "仓库作品可带列表所示版本；已更新返回 409 SHELF_CHANGED，已下架返回 404 SHELF_MISSING。",
  },
];
export const shelfRoutes: RouteContract[] = [
  {
    method: "get",
    path: "/bookshelf",
    summary: "本人剧本书架及实际字节用量",
    response: all({ enabled: bool, limitBytes: int, usedBytes: int, items: arr(item) }),
  },
  {
    method: "post",
    path: "/bookshelf",
    summary: "上传完整剧本工程 JSON 字符串和可选 PNG 封面（Base64）",
    response: item,
  },
  {
    method: "get",
    path: "/scenario-store",
    summary: "共享剧本商店，含仓库和本站分享",
    description:
      "仓库作品带 repository。更新沿用 slug 和作品 id，正文、署名、许可、简介或封面改变会更新 revision。",
    response: all({ items: arr(storeItem) }),
  },
  {
    method: "get",
    path: "/bookshelf/{id}",
    summary: "读取本人或已分享的完整剧本",
    parameters: pinned,
    response: all({ payload: str }),
  },
  {
    method: "get",
    path: "/bookshelf/{id}/cover",
    summary: "读取可见剧本封面",
    parameters: pinned,
    response: all({ cover: nullable(str) }),
  },
  {
    method: "put",
    path: "/bookshelf/{id}/cover",
    summary: "更新本人未分享的剧本封面，null 移除",
    response: item,
  },
  {
    method: "put",
    path: "/bookshelf/{id}/sharing",
    summary: "确认完整工程可分发并上架，或撤回本人分享",
    response: item,
  },
  {
    method: "delete",
    path: "/bookshelf/{id}",
    summary: "删除本人未分享的剧本并释放配额",
    response: all({ deleted: bool }),
  },
];
const nonempty = z
  .string()
  .min(1)
  .max(256)
  .refine((s) => s.trim().length > 0);
const project = z
  .object({
    // Validated as a single versioned unit by readHeader; keep the original payload verbatim.
    formatVersion: z.unknown().optional(),
    info: z.unknown().optional(),
    rules: z.unknown().optional(),
    id: nonempty,
    title: nonempty,
    outline: z.string(),
    appendix: z.string(),
    library: z.array(
      z
        .object({
          id: nonempty,
          kind: z.enum(["地图", "人物", "线索"]),
          name: nonempty,
          detail: z.string(),
          image: z.string().optional(),
          // Backups preserve unfinished work. Only publishing checks installed capabilities.
          requires: z
            .array(nonempty.refine((name) => name === name.trim() && !/[\r\n]/.test(name)))
            .max(64)
            .refine((names) => new Set(names).size === names.length)
            .optional(),
          setup: tacticalSetup.optional(),
          // Checked together against the manuscript version by mapResourceIssue.
          mapSource: z.unknown().optional(),
          mapUse: z.enum(["reference", "setup"]).optional(),
          // Both kinds of author data are checked by projectAdaptationsIssue below.
          adaptations: z.unknown().optional(),
          mapEffects: z.unknown().optional(),
        })
        .strict()
        .refine((r) => r.setup === undefined || r.kind === "地图"),
    ),
    chapters: z
      .array(
        z
          .object({
            id: nonempty,
            title: nonempty,
            resources: z.array(nonempty),
            publicResources: z.array(nonempty).optional(),
            blocks: z
              .array(
                z
                  .object({
                    id: nonempty,
                    kind: z.enum(["公开描述", "人物对白", "分支选择", "演出提示", "主持笔记"]),
                    text: z.string(),
                    target: z.string().optional(),
                    adaptations: z.unknown().optional(),
                  })
                  .strict(),
              )
              .min(1),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();
const invalid = () =>
  new ApiError(400, "SHELF_PROJECT", "需要完整剧本工程，请检查章节、标题、资源和分支目标。");
export function inspectProject(payload: string) {
  if (Buffer.byteLength(payload) > maxProject)
    throw new ApiError(413, "SHELF_SIZE", "单个工程最大 100 MiB。");
  let value: unknown;
  try {
    value = JSON.parse(payload);
    readHeader(value);
  } catch {
    throw invalid();
  }
  const result = project.safeParse(value);
  if (!result.success) throw invalid();
  const d = result.data;
  const assets = new Set(d.library.map((r) => r.id)),
    ids = new Set(d.chapters.map((c) => c.id));
  if (
    assets.size !== d.library.length ||
    ids.size !== d.chapters.length ||
    projectAdaptationsIssue(d) ||
    d.library.some(
      (r) =>
        mapResourceIssue(r, d.formatVersion, true) ||
        (r.image && !/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/.test(r.image)),
    )
  )
    throw invalid();
  for (const c of d.chapters) {
    const linked = new Set(c.resources);
    const visible = c.publicResources ?? [];
    if (
      new Set(c.blocks.map((b) => b.id)).size !== c.blocks.length ||
      linked.size !== c.resources.length ||
      c.resources.some((id) => !assets.has(id)) ||
      new Set(visible).size !== visible.length ||
      visible.some((id) => !linked.has(id)) ||
      c.blocks.some((b) =>
        b.kind === "分支选择" ? !b.target || !ids.has(b.target) : b.target && !ids.has(b.target),
      )
    )
      throw invalid();
  }
  if (!d.chapters.some((c) => c.blocks.some((b) => b.text.trim()))) throw invalid();
  return { title: d.title, chapters: d.chapters.length };
}
function cleanCover(raw: Buffer) {
  try {
    if (
      raw.length > 2 * MiB ||
      raw.length < 33 ||
      raw.readUInt32BE(16) > 2048 ||
      raw.readUInt32BE(20) > 2048
    )
      throw Error();
    const bytes = png.PNG.sync.write(png.PNG.sync.read(raw, { checkCRC: true }));
    if (bytes.length > 2 * MiB) throw Error();
    return bytes;
  } catch {
    throw new ApiError(400, "SHELF_COVER", "请使用 2048 像素以内且不超过 2 MiB 的 PNG 封面。");
  }
}
type Publication = z.infer<typeof publication>;
type Book = {
  id: string;
  title: string;
  chapters: number;
  bytes: number;
  updatedAt: Date;
  publication: Publication | null;
  file: ObjectId;
  coverFile: ObjectId | null;
  coverBytes: number;
};
type Shelf = { _id: string; books: Book[]; version: number };
function view(b: Book) {
  const { id, title, chapters, bytes, updatedAt, publication: p } = b;
  return {
    id,
    title,
    chapters,
    bytes,
    updatedAt,
    source: "community" as const,
    hasCover: !!b.coverFile,
    publication: p && { author: p.author, summary: p.summary, license: p.license },
  };
}
const quotaError = () =>
  new ApiError(413, "SHELF_QUOTA", "书架剩余空间不足，请移除旧工程或缩小封面。");
export function usage(books: { bytes: number }[]) {
  return books.reduce((n, b) => n + b.bytes, 0);
}
function directoryId(slug: string) {
  const hex = createHash("sha256")
    .update("agencyos-store/" + slug)
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
async function regular(path: string, max: number) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > max) throw invalid();
  return readFile(path);
}
// An update can change only the license or remove a cover. Cheap file stamps
// let a refresh notice both without decoding every large project again.
async function stamp(dir: string) {
  if (!(await lstat(dir)).isDirectory()) throw invalid();
  const stats = await Promise.all(
    ["manifest.json", "project.json", "cover.png"].map(async (name) => {
      const stat = await lstat(join(dir, name)).catch(() => null);
      if (stat?.isFile()) return stat;
      if (name !== "cover.png") throw invalid();
      return null;
    }),
  );
  return {
    key: JSON.stringify(stats.map((s) => s && [s.ino, s.size, s.mtimeMs, s.ctimeMs])),
    updatedAt: new Date(Math.max(...stats.map((s) => s?.mtimeMs ?? 0))),
  };
}
async function readCover(dir: string) {
  try {
    return cleanCover(await regular(join(dir, "cover.png"), 2 * MiB));
  } catch {
    return null; // Missing and malformed covers both use the platform mark.
  }
}
async function entry(root: string, slug: string, files: Awaited<ReturnType<typeof stamp>>) {
  const dir = join(root, slug);
  const manifest = publication
    .extend({ format: z.literal(1) })
    .parse(JSON.parse((await regular(join(dir, "manifest.json"), 8192)).toString()));
  const payload = (await regular(join(dir, "project.json"), maxProject)).toString();
  const meta = inspectProject(payload);
  const cover = await readCover(dir);
  if ((await stamp(dir)).key !== files.key) throw invalid();
  const { author, summary, license } = manifest;
  const revision = createHash("sha256")
    .update(JSON.stringify([slug, author, summary, license, Buffer.byteLength(payload)]))
    .update(payload)
    .update(cover ?? "")
    .digest("hex");
  return {
    info: {
      id: directoryId(slug),
      ...meta,
      source: "repository" as const,
      repository: { slug, revision },
      updatedAt: files.updatedAt,
      bytes: Buffer.byteLength(payload) + (cover?.length ?? 0),
      hasCover: !!cover,
      publication: { author, summary, license },
    },
    payload,
    cover,
  };
}
type CatalogEntry = {
  info: Awaited<ReturnType<typeof entry>>["info"];
  slug: string;
  stamp: string;
};
export async function catalog(path: string, previous?: Map<string, CatalogEntry>) {
  const root = join(path, "scenarios");
  if (path && !(await lstat(root)).isDirectory()) throw invalid();
  const items: CatalogEntry[] = [];
  if (path)
    for (const file of await readdir(root, { withFileTypes: true })) {
      if (!file.isDirectory() || !/^[a-z0-9-]{1,64}$/.test(file.name)) continue;
      try {
        const files = await stamp(join(root, file.name));
        const prior = previous?.get(file.name);
        if (prior?.stamp === files.key) items.push(prior);
        else {
          const { info } = await entry(root, file.name, files);
          items.push({ info, slug: file.name, stamp: files.key });
        }
      } catch {
        /* One malformed submission must not hide other works. */
      }
    }
  return { root, items };
}
export function registerShelf(app: FastifyInstance, db: Db) {
  const settings = db.collection<{ _id: string; enabled?: boolean; quotaMiB?: number }>(
    "platformSettings",
  );
  const shelves = db.collection<Shelf>("scenarioShelves");
  const bucket = new GridFSBucket(db, { bucketName: "scenarioFiles" });
  const policy = async () => {
    const s = await settings.findOne({ _id: "cloudStorage" });
    return { enabled: s?.enabled === true, limitBytes: (s?.quotaMiB ?? defaultShelfMiB) * MiB };
  };
  const missing = () => new ApiError(404, "SHELF_MISSING", "剧本不存在或已停止分享。");
  const disabled = () => new ApiError(403, "SHELF_DISABLED", "平台尚未开启剧本书架存储。");
  const readId = (req: FastifyRequest) => z.object({ id: z.uuid() }).parse(req.params).id;
  let cached: Promise<Awaited<ReturnType<typeof catalog>>> | undefined;
  let until = 0;
  let scanning = false;
  function repository(refresh = false) {
    if (!cached || (!scanning && (refresh || Date.now() >= until))) {
      const path = process.env.AGENCY_SCENARIO_STORE ?? "";
      const prior = Date.now() < until ? cached : undefined;
      if (!prior) until = Date.now() + 30000;
      scanning = true;
      cached = (async () => {
        const old = await prior;
        return catalog(
          path,
          old?.root === join(path, "scenarios")
            ? new Map(old.items.map((i) => [i.slug, i]))
            : undefined,
        );
      })()
        .catch((err) => {
          app.log.warn({ err }, "Scenario store unavailable");
          return { root: "", items: [] };
        })
        .finally(() => {
          scanning = false;
        });
    }
    return cached;
  }
  const own = async (user: string): Promise<Shelf> =>
    (await shelves.findOne({ _id: user })) ?? { _id: user, books: [], version: 0 };
  const drop = async (id: ObjectId | null) => {
    if (id)
      await bucket.delete(id).catch((err) => app.log.error({ err }, "Shelf file cleanup failed"));
  };
  async function write(data: Buffer) {
    const stream = bucket.openUploadStream(randomUUID());
    const done = finished(stream);
    stream.end(data);
    try {
      await done;
      return stream.id;
    } catch (e) {
      await drop(stream.id);
      throw e;
    }
  }
  // Each write replaces the same versioned metadata document. The winner alone
  // reserves the bytes. Losing uploads discard their unreferenced GridFS files.
  async function commit(s: Shelf, books: Book[]) {
    const cfg = await policy();
    if (!cfg.enabled) throw disabled();
    if (usage(books) > cfg.limitBytes && usage(books) > usage(s.books)) throw quotaError();
    const conflict = () => new ApiError(409, "SHELF_CHANGED", "书架内容已更新，请刷新后重试。");
    try {
      const r = await shelves.updateOne(
        { _id: s._id, version: s.version },
        { $set: { books }, $inc: { version: 1 } },
        { upsert: s.version === 0 },
      );
      if (!r.matchedCount && !r.upsertedCount) throw conflict();
    } catch (e) {
      if ((e as { code?: number }).code === 11000) throw conflict();
      throw e;
    }
  }
  async function get(req: FastifyRequest, cover: boolean) {
    const id = readId(req);
    const { revision } = z
      .object({ revision: z.string().regex(revisionPattern).optional() })
      .parse(req.query);
    const repo = await repository();
    const origin = repo.items.find((i) => i.info.id === id);
    if (origin) {
      const dir = join(repo.root, origin.slug);
      const current = await (async () => {
        if (!(await lstat(repo.root)).isDirectory()) throw missing();
        const files = await stamp(dir);
        if (cover && files.key === origin.stamp) {
          const png = origin.info.hasCover ? await readCover(dir) : null;
          if ((await stamp(dir)).key === files.key) return { info: origin.info, bytes: png };
        }
        const data = await entry(repo.root, origin.slug, files);
        return { info: data.info, bytes: cover ? data.cover : Buffer.from(data.payload) };
      })().catch(() => {
        until = 0;
        throw missing();
      });
      if (revision && revision !== current.info.repository.revision) {
        until = 0;
        throw new ApiError(
          409,
          "SHELF_CHANGED",
          "收录版本已更新，请刷新商店并重新核对署名和许可。",
        );
      }
      return current.bytes;
    }
    if (revision) throw missing();
    if (!(await policy()).enabled) throw missing();
    const shelf = await shelves.findOne({ "books.id": id });
    const book = shelf?.books.find((b) => b.id === id);
    if (!book || (!book.publication && shelf?._id !== req.user.id)) throw missing();
    const file = cover ? book.coverFile : book.file;
    if (!file) return null;
    const chunks: Buffer[] = [];
    for await (const part of bucket.openDownloadStream(file)) chunks.push(part);
    return Buffer.concat(chunks);
  }
  app.get("/api/v1/bookshelf", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const cfg = await policy();
    const { books } = await own(req.user.id);
    return { data: { ...cfg, usedBytes: usage(books), items: cfg.enabled ? books.map(view) : [] } };
  });
  app.get("/api/v1/scenario-store", async (_req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const { items } = await repository(true);
    const shared = (await policy()).enabled
      ? (await shelves.find({ "books.publication.author": { $exists: true } }).toArray()).flatMap(
          (s) => s.books.filter((b) => b.publication).map(view),
        )
      : [];
    return { data: { items: [...items.map((r) => r.info), ...shared] } };
  });
  app.get("/api/v1/bookshelf/:id", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return { data: { payload: (await get(req, false))!.toString() } };
  });
  app.get("/api/v1/bookshelf/:id/cover", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return { data: { cover: (await get(req, true))?.toString("base64") ?? null } };
  });
  const limits = { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } };
  app.post("/api/v1/bookshelf", { ...limits, bodyLimit: 128 * MiB }, async (req) => {
    const cfg = await policy();
    if (!cfg.enabled) throw disabled();
    const { payload, cover } = upload.parse(req.body);
    const s = await own(req.user.id);
    if (usage(s.books) + Buffer.byteLength(payload) > cfg.limitBytes) throw quotaError();
    const meta = inspectProject(payload);
    const pngData = cover ? cleanCover(Buffer.from(cover, "base64")) : null;
    const coverBytes = pngData?.length ?? 0;
    const bytes = Buffer.byteLength(payload) + coverBytes;
    if (usage(s.books) + bytes > cfg.limitBytes) throw quotaError();
    const file = await write(Buffer.from(payload));
    let coverFile: ObjectId | null = null;
    try {
      if (pngData) coverFile = await write(pngData);
      const book: Book = {
        ...meta,
        id: randomUUID(),
        file,
        coverFile,
        coverBytes,
        bytes,
        publication: null,
        updatedAt: new Date(),
      };
      await commit(s, [book, ...s.books]);
      return { data: view(book) };
    } catch (e) {
      await Promise.all([drop(file), drop(coverFile)]);
      throw e;
    }
  });
  async function owned(req: FastifyRequest) {
    if (!(await policy()).enabled) throw disabled();
    const s = await own(req.user.id);
    const id = readId(req);
    const book = s.books.find((b) => b.id === id);
    if (!book) throw missing();
    return { s, book, others: s.books.filter((b) => b.id !== id) };
  }
  function editable(b: Book) {
    if (b.publication) throw new ApiError(409, "SHELF_SHARED", "请先撤回分享再修改或删除。");
  }
  app.put("/api/v1/bookshelf/:id/cover", { ...limits, bodyLimit: 3 * MiB }, async (req) => {
    const { s, book, others } = await owned(req);
    editable(book);
    const { cover } = coverUpdate.parse(req.body);
    const bytes = cover ? cleanCover(Buffer.from(cover, "base64")) : null;
    const coverBytes = bytes?.length ?? 0;
    const next = {
      ...book,
      updatedAt: new Date(),
      coverBytes,
      bytes: book.bytes - book.coverBytes + coverBytes,
      coverFile: bytes ? await write(bytes) : null,
    };
    try {
      await commit(s, [next, ...others]);
    } catch (e) {
      await drop(next.coverFile);
      throw e;
    }
    await drop(book.coverFile);
    return { data: view(next) };
  });
  app.put("/api/v1/bookshelf/:id/sharing", async (req) => {
    const { s, book, others } = await owned(req);
    const data = share.parse(req.body);
    const next = {
      ...book,
      updatedAt: new Date(),
      publication: data.shared
        ? publication.parse({ author: data.author, summary: data.summary, license: data.license })
        : null,
    };
    await commit(s, [next, ...others]);
    return { data: view(next) };
  });
  app.delete("/api/v1/bookshelf/:id", async (req) => {
    const { s, book, others } = await owned(req);
    editable(book);
    await commit(s, others);
    await Promise.all([drop(book.file), drop(book.coverFile)]);
    return { data: { deleted: true } };
  });
}
