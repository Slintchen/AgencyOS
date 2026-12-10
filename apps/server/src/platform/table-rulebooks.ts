import { createHash, randomUUID } from "node:crypto";
import { Transform, type TransformCallback } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { GridFSBucket, ObjectId, type Db } from "mongodb";
import { z } from "zod";
import type { AuthUser } from "./accounts.js";
import { ApiError } from "./errors.js";
import type { TableAudience } from "./realtime.js";
import type { TableService } from "./tables.js";

// Rulebooks of a generic table: PDFs a host uploads and Markdown documents a host writes, for
// everyone at the table to read. Hosts add, replace, rename and remove them while the table has
// not ended (and may still remove them afterwards); its hosts, players and observing platform
// GMs read them, also after the end.
//
// Every rulebook carries the SHA-256 of its content. Its content URL names that hash
// (`?v=<sha256>`), and a response to such a URL is immutable: clients keep the bytes under the
// hash and fetch again only when the list shows another one. A replaced file gets a new hash, so
// old copies are simply never asked for again. PDFs live in the GridFS bucket
// `tableRulebookFiles`; a Markdown document lives in its record.
//
// A table's rulebooks hold at most `tableBytes` together. When a table ends, the server removes
// its rulebooks (records and files) unless the deployment keeps them (`keepAfterEnd`); kept ones
// stay readable, and hosts may still remove them.

export const rulebookLimits = {
  /** The largest PDF, in bytes. */
  pdfBytes: 50 * 1024 * 1024,
  /** The largest Markdown document, in bytes of UTF-8. */
  markdownBytes: 200 * 1024,
  /** The most rulebooks one table holds. */
  perTable: 10,
  /** The most bytes of content (PDFs and Markdown together) one table holds. */
  tableBytes: 100 * 1024 * 1024,
  /** The longest title, in characters. */
  title: 80,
} as const;

export const rulebookKinds = ["pdf", "markdown"] as const;
export type RulebookKind = (typeof rulebookKinds)[number];

export type RulebookDoc = {
  _id: string;
  tableId: string;
  module: string;
  kind: RulebookKind;
  title: string;
  /** Bytes of the content (the PDF, or the Markdown as UTF-8). */
  size: number;
  /** Lowercase hex SHA-256 of the content. */
  sha256: string;
  /** Bumped by every change of title or content. */
  version: number;
  /** The PDF's file in `tableRulebookFiles`. */
  fileId?: ObjectId;
  markdown?: string;
  createdBy: string;
  createdAt: Date;
  updatedBy: string;
  updatedAt: Date;
};

export type RulebookView = {
  id: string;
  tableId: string;
  kind: RulebookKind;
  title: string;
  size: number;
  sha256: string;
  version: number;
  /** Where the content of this version is, relative to the server: immutable. */
  contentUrl: string;
  createdBy: string;
  createdAt: Date;
  updatedBy: string;
  updatedAt: Date;
};

const titleSchema = z.string().trim().min(1).max(rulebookLimits.title);
export const createMarkdownSchema = z.object({ title: titleSchema, markdown: z.string() }).strict();
export const patchRulebookSchema = z
  .object({
    title: titleSchema.optional(),
    markdown: z.string().optional(),
    version: z.number().int().min(1).optional(),
  })
  .strict()
  .refine((b) => b.title !== undefined || b.markdown !== undefined, {
    message: "title 和 markdown 至少要有一个",
  });
export const uploadQuerySchema = z
  .object({ title: z.string().trim().max(rulebookLimits.title).optional() })
  .strict();
const contentQuerySchema = z
  .object({
    v: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
  })
  .strict();
export const tableRulebookRequestSchemas = {
  "POST /tables/{id}/rulebooks/markdown": createMarkdownSchema,
  "PATCH /tables/{id}/rulebooks/{rulebookId}": patchRulebookSchema,
};

const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

const contentUrl = (doc: Pick<RulebookDoc, "_id" | "tableId" | "sha256">) =>
  `/api/v1/tables/${doc.tableId}/rulebooks/${doc._id}/content?v=${doc.sha256}`;

export const rulebookView = (doc: RulebookDoc): RulebookView => ({
  id: doc._id,
  tableId: doc.tableId,
  kind: doc.kind,
  title: doc.title,
  size: doc.size,
  sha256: doc.sha256,
  version: doc.version,
  contentUrl: contentUrl(doc),
  createdBy: doc.createdBy,
  createdAt: doc.createdAt,
  updatedBy: doc.updatedBy,
  updatedAt: doc.updatedAt,
});

const notFound = () => new ApiError(404, "RULEBOOK_NOT_FOUND", "没有找到这本规则书。");
const hostRequired = () =>
  new ApiError(403, "TABLE_HOST_REQUIRED", "只有这张桌的主持人可以这样做。");
const wrongStatus = () => new ApiError(409, "TABLE_STATUS", "这张桌当前的状态不能这样操作。");
const limitReached = () => new ApiError(409, "RULEBOOK_LIMIT", "每张桌最多 10 本规则书。");
const markdownTooLarge = () =>
  new ApiError(413, "RULEBOOK_MARKDOWN_TOO_LARGE", "Markdown 文档最大 200 KB。");
const storageFull = () =>
  new ApiError(409, "RULEBOOK_STORAGE_FULL", "这张桌的规则书总共最多 100 MB，先删掉一些再添加。");

/** A Markdown document as stored: line ends normalised, within the size limit. */
function markdownOf(text: string) {
  const markdown = text.replace(/\r\n?/g, "\n");
  const bytes = Buffer.byteLength(markdown, "utf8");
  if (bytes > rulebookLimits.markdownBytes) throw markdownTooLarge();
  return { markdown, size: bytes, sha256: sha256(markdown) };
}

/**
 * Passes a PDF through while hashing it. Its first kilobyte must hold `%PDF-` (readers allow a
 * few bytes before it); anything else is drained without being stored, so the request is read
 * to its end and the route can answer.
 */
class PdfIntake extends Transform {
  readonly hash = createHash("sha256");
  size = 0;
  rejected = false;
  private head: Buffer[] = [];
  private headBytes = 0;
  private checked = false;

  override _transform(chunk: Buffer, _enc: BufferEncoding, done: TransformCallback) {
    if (this.rejected) return done();
    this.size += chunk.length;
    this.hash.update(chunk);
    if (this.checked) return done(null, chunk);
    this.head.push(chunk);
    this.headBytes += chunk.length;
    if (this.headBytes < 1024) return done();
    this.check();
    done();
  }

  override _flush(done: TransformCallback) {
    if (!this.checked && !this.rejected) this.check();
    done();
  }

  private check() {
    const head = Buffer.concat(this.head);
    this.checked = true;
    this.head = [];
    if (head.subarray(0, 1024).indexOf("%PDF-") === -1) this.rejected = true;
    else this.push(head);
  }
}

export type TableRulebooks = Awaited<ReturnType<typeof createTableRulebooks>>;

export async function createTableRulebooks(
  db: Db,
  deps: {
    tables: TableService;
    /** "on": the module runs the generic table flow; "off": it does not; "down": not running. */
    available(module: string): "on" | "off" | "down";
    push(
      module: string,
      tableId: string,
      audience: TableAudience,
      event: string,
      payload: unknown,
    ): Promise<void>;
    log(err: unknown, message: string): void;
    /** Keep a table's rulebooks when it ends (otherwise they are removed). */
    keepAfterEnd: boolean;
    /** The most bytes one table holds; `rulebookLimits.tableBytes` unless a test sets less. */
    tableBytes?: number;
  },
) {
  const tableBytes = deps.tableBytes ?? rulebookLimits.tableBytes;
  const books = db.collection<RulebookDoc>("tableRulebooks");
  const bucket = new GridFSBucket(db, { bucketName: "tableRulebookFiles" });
  await Promise.all([
    books.createIndex({ tableId: 1, createdAt: 1, _id: 1 }),
    books.createIndex({ fileId: 1 }, { sparse: true }),
  ]);

  /** The table, its module and the caller's access; 404 or 503 where there are no rulebooks. */
  async function seat(tableId: string, user: AuthUser) {
    const record = await deps.tables.get(tableId);
    if (!record) throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
    const available = deps.available(record.module);
    if (available === "down")
      throw new ApiError(503, "TABLE_UNAVAILABLE", "这张桌所属的规则模块暂不可用。");
    if (available === "off")
      throw new ApiError(
        404,
        "TABLE_RULEBOOKS_UNSUPPORTED",
        "这张桌所属的规则模块不使用平台通用桌，没有桌内规则书。",
      );
    const seats = await deps.tables.seats(tableId);
    if (!seats) throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
    return { module: seats.module, status: seats.table.status, access: seats.of(user) };
  }
  async function reader(tableId: string, user: AuthUser) {
    const at = await seat(tableId, user);
    if (!at.access.viewer)
      throw new ApiError(
        403,
        "TABLE_READ_FORBIDDEN",
        "只有这张桌的主持人、玩家和旁观的平台 GM 可以查看它的记录。",
      );
    return at;
  }
  /** A host of a table that has not ended, or (`ended`) of any table. */
  async function host(tableId: string, user: AuthUser, ended = false) {
    const at = await seat(tableId, user);
    if (!at.access.host) throw hostRequired();
    if (!ended && at.status === "ended") throw wrongStatus();
    return at;
  }
  async function find(tableId: string, id: string) {
    const doc = await books.findOne({ _id: id, tableId });
    if (!doc) throw notFound();
    return doc;
  }
  function announce(module: string, tableId: string) {
    void deps
      .push(module, tableId, "table", "table:rulebooks", { tableId, module })
      .catch((err) => deps.log(err, "Could not push a rulebook notice"));
  }
  const removeFile = (fileId: ObjectId | undefined) =>
    fileId
      ? bucket.delete(fileId).catch((err) => {
          // Already gone is fine; anything else leaves a file the sweep removes later.
          if (!/FileNotFound|File not found/i.test(String(err)))
            deps.log(err, "Could not remove a rulebook file");
        })
      : Promise.resolve();

  /** Bytes of the rulebooks of a table matching `filter` (all of them by default). */
  async function bytesOf(tableId: string, filter: Record<string, unknown> = {}) {
    const [sum] = await books
      .aggregate<{ bytes: number }>([
        { $match: { tableId, ...filter } },
        { $group: { _id: null, bytes: { $sum: "$size" } } },
      ])
      .toArray();
    return sum?.bytes ?? 0;
  }
  /** Why `user` may not change the table's rulebooks now (it ended, they lost the seat), if so. */
  async function refusalNow(tableId: string, user: AuthUser) {
    const seats = await deps.tables.seats(tableId);
    if (!seats?.of(user).host) return hostRequired();
    if (seats.table.status === "ended") return wrongStatus();
    return null;
  }

  /**
   * Keeps `doc` only if it is among the first `perTable` rulebooks of its table (by creation
   * time, then id), those hold no more than `tableBytes` together, and the table still has not
   * ended with its creator hosting it: concurrent additions never leave more, and an addition
   * overtaken by the end leaves nothing.
   */
  async function settle(doc: RulebookDoc, user: AuthUser) {
    const earlier = {
      $or: [
        { createdAt: { $lt: doc.createdAt } },
        { createdAt: doc.createdAt, _id: { $lt: doc._id } },
      ],
    };
    const before = await books.countDocuments({ tableId: doc.tableId, ...earlier });
    let refusal: ApiError | null = before >= rulebookLimits.perTable ? limitReached() : null;
    if (!refusal && (await bytesOf(doc.tableId, earlier)) + doc.size > tableBytes)
      refusal = storageFull();
    refusal ??= await refusalNow(doc.tableId, user);
    if (!refusal) return;
    await books.deleteOne({ _id: doc._id });
    await removeFile(doc.fileId);
    throw refusal;
  }

  /** Removes every rulebook of a table and its files; tells the table when there were some. */
  async function purge(tableId: string) {
    const docs = await books.find({ tableId }, { projection: { fileId: 1, module: 1 } }).toArray();
    if (!docs.length) return;
    await books.deleteMany({ tableId, _id: { $in: docs.map((d) => d._id) } });
    for (const doc of docs) await removeFile(doc.fileId);
    announce(docs[0].module, tableId);
  }
  /** After a change of the table: an ended table's rulebooks go, unless the server keeps them. */
  async function tableChanged(tableId: string) {
    if (deps.keepAfterEnd) return;
    if ((await deps.tables.get(tableId))?.status === "ended") await purge(tableId);
  }

  /**
   * Stores an uploaded PDF in the bucket: its file id, size and hash. `room` is what the table
   * has left: a larger file is refused as soon as it passes that.
   */
  async function intake(req: FastifyRequest, tableId: string, room: number) {
    if (room <= 0) throw storageFull();
    const limit = Math.min(rulebookLimits.pdfBytes, room);
    const part = await req.file({
      limits: { fileSize: limit, files: 1 },
      throwFileSizeLimit: false,
    });
    if (!part) throw new ApiError(400, "RULEBOOK_FILE", "请选择要上传的 PDF 文件。");
    const pdf = new PdfIntake();
    const upload = bucket.openUploadStream(part.filename || "rulebook.pdf", {
      metadata: { tableId, uploadedBy: req.user.id, contentType: "application/pdf" },
    });
    try {
      await pipeline(part.file, pdf, upload);
    } catch (err) {
      await removeFile(upload.id);
      throw err;
    }
    const refusal = part.file.truncated
      ? limit < rulebookLimits.pdfBytes
        ? storageFull()
        : new ApiError(413, "RULEBOOK_TOO_LARGE", "PDF 规则书最大 50 MB。")
      : pdf.rejected || pdf.size === 0
        ? new ApiError(415, "RULEBOOK_TYPE", "只能上传 PDF 文件。")
        : null;
    if (refusal) {
      await removeFile(upload.id);
      throw refusal;
    }
    return {
      fileId: upload.id,
      size: pdf.size,
      sha256: pdf.hash.digest("hex"),
      filename: part.filename,
    };
  }

  /** The title of an upload: as given, else the file's name without `.pdf`. */
  function uploadTitle(given: string | undefined, filename: string | undefined) {
    const fromName = (filename ?? "")
      .trim()
      .replace(/\.pdf$/i, "")
      .trim()
      .slice(0, rulebookLimits.title);
    return given || fromName || "规则书";
  }

  /**
   * Removes the rulebooks of ended tables (unless kept; in case a removal at the end was cut
   * short) and files no rulebook names that are older than an hour (uploads cut short).
   */
  async function sweep() {
    if (!deps.keepAfterEnd)
      for (const tableId of await books.distinct("tableId"))
        await tableChanged(tableId).catch((err) =>
          deps.log(err, "Could not remove the rulebooks of an ended table"),
        );
    const cutoff = new Date(Date.now() - 60 * 60 * 1000);
    const files = bucket.find({ uploadDate: { $lt: cutoff } }, { projection: { _id: 1 } });
    for await (const file of files) {
      const named = await books.countDocuments({ fileId: file._id }, { limit: 1 });
      if (!named) await removeFile(file._id);
    }
  }

  return {
    sweep,
    tableChanged,
    async list(tableId: string, user: AuthUser) {
      await reader(tableId, user);
      const docs = await books
        .find({ tableId }, { projection: { markdown: 0 } })
        .sort({ createdAt: 1, _id: 1 })
        .toArray();
      return docs.map(rulebookView);
    },
    async uploadPdf(req: FastifyRequest, tableId: string, title: string | undefined) {
      const at = await host(tableId, req.user);
      if ((await books.countDocuments({ tableId })) >= rulebookLimits.perTable)
        throw limitReached();
      const file = await intake(req, tableId, tableBytes - (await bytesOf(tableId)));
      const now = new Date();
      const doc: RulebookDoc = {
        _id: randomUUID(),
        tableId,
        module: at.module,
        kind: "pdf",
        title: uploadTitle(title, file.filename),
        size: file.size,
        sha256: file.sha256,
        version: 1,
        fileId: file.fileId,
        createdBy: req.user.id,
        createdAt: now,
        updatedBy: req.user.id,
        updatedAt: now,
      };
      try {
        await books.insertOne(doc);
      } catch (err) {
        await removeFile(file.fileId);
        throw err;
      }
      await settle(doc, req.user);
      announce(at.module, tableId);
      return rulebookView(doc);
    },
    async replacePdf(req: FastifyRequest, tableId: string, id: string) {
      const at = await host(tableId, req.user);
      const current = await find(tableId, id);
      if (current.kind !== "pdf")
        throw new ApiError(400, "RULEBOOK_KIND", "这本规则书不是这种格式，不能这样修改。");
      const others = await bytesOf(tableId, { _id: { $ne: id } });
      const file = await intake(req, tableId, tableBytes - others);
      // The upload may have taken a while: the table may have ended, the host left.
      const late = await refusalNow(tableId, req.user);
      if (late) {
        await removeFile(file.fileId);
        throw late;
      }
      const updatedAt = new Date();
      const before = await books.findOneAndUpdate(
        { _id: id, tableId, kind: "pdf" },
        {
          $set: {
            fileId: file.fileId,
            size: file.size,
            sha256: file.sha256,
            updatedBy: req.user.id,
            updatedAt,
          },
          $inc: { version: 1 },
        },
        { returnDocument: "before", projection: { markdown: 0 } },
      );
      if (!before) {
        await removeFile(file.fileId);
        throw notFound();
      }
      // As with additions: a replacement overtaken by the end, or by additions that filled the
      // table meanwhile, is taken back.
      const refusal =
        (await refusalNow(tableId, req.user)) ??
        ((await bytesOf(tableId)) > tableBytes ? storageFull() : null);
      if (refusal) {
        const undone = await books.updateOne(
          { _id: id, fileId: file.fileId },
          {
            $set: {
              fileId: before.fileId,
              size: before.size,
              sha256: before.sha256,
              updatedBy: before.updatedBy,
              updatedAt: before.updatedAt,
            },
            $inc: { version: 1 },
          },
        );
        // Not taken back: it was replaced again or removed since, and the new file with it.
        await removeFile(undone.matchedCount ? file.fileId : before.fileId);
        throw refusal;
      }
      await removeFile(before.fileId);
      announce(at.module, tableId);
      return rulebookView({
        ...before,
        fileId: file.fileId,
        size: file.size,
        sha256: file.sha256,
        updatedBy: req.user.id,
        updatedAt,
        version: before.version + 1,
      });
    },
    async createMarkdown(
      tableId: string,
      user: AuthUser,
      body: z.infer<typeof createMarkdownSchema>,
    ) {
      const at = await host(tableId, user);
      if ((await books.countDocuments({ tableId })) >= rulebookLimits.perTable)
        throw limitReached();
      const content = markdownOf(body.markdown);
      if ((await bytesOf(tableId)) + content.size > tableBytes) throw storageFull();
      const now = new Date();
      const doc: RulebookDoc = {
        _id: randomUUID(),
        tableId,
        module: at.module,
        kind: "markdown",
        title: body.title,
        ...content,
        version: 1,
        createdBy: user.id,
        createdAt: now,
        updatedBy: user.id,
        updatedAt: now,
      };
      await books.insertOne(doc);
      await settle(doc, user);
      announce(at.module, tableId);
      return rulebookView(doc);
    },
    async patch(
      tableId: string,
      id: string,
      user: AuthUser,
      body: z.infer<typeof patchRulebookSchema>,
    ) {
      const at = await host(tableId, user);
      const current = await find(tableId, id);
      if (body.markdown !== undefined && current.kind !== "markdown")
        throw new ApiError(400, "RULEBOOK_KIND", "这本规则书不是这种格式，不能这样修改。");
      const set: Partial<RulebookDoc> = { updatedBy: user.id, updatedAt: new Date() };
      if (body.title !== undefined) set.title = body.title;
      if (body.markdown !== undefined) {
        const content = markdownOf(body.markdown);
        if ((await bytesOf(tableId, { _id: { $ne: id } })) + content.size > tableBytes)
          throw storageFull();
        Object.assign(set, content);
      }
      const updated = await books.findOneAndUpdate(
        { _id: id, tableId, ...(body.version !== undefined ? { version: body.version } : {}) },
        { $set: set, $inc: { version: 1 } },
        { returnDocument: "after", projection: { markdown: 0 } },
      );
      if (!updated) {
        if (await books.countDocuments({ _id: id, tableId }, { limit: 1 }))
          throw new ApiError(409, "RULEBOOK_VERSION", "这本规则书已被修改，请重新载入后再保存。");
        throw notFound();
      }
      announce(at.module, tableId);
      return rulebookView(updated);
    },
    async remove(tableId: string, id: string, user: AuthUser) {
      const at = await host(tableId, user, true);
      const removed = await books.findOneAndDelete({ _id: id, tableId });
      if (!removed) throw notFound();
      await removeFile(removed.fileId);
      announce(at.module, tableId);
      return { deleted: true };
    },
    async content(tableId: string, id: string, user: AuthUser, version: string | undefined) {
      await reader(tableId, user);
      const doc = await find(tableId, id);
      if (version !== undefined && version !== doc.sha256)
        throw new ApiError(409, "RULEBOOK_STALE", "这本规则书已经更新，请重新获取规则书列表。");
      return { doc, immutable: version !== undefined };
    },
    openFile(fileId: ObjectId) {
      return bucket.openDownloadStream(fileId);
    },
  };
}

const ids = (params: unknown) => {
  const parsed = z.object({ id: z.uuid(), rulebookId: z.uuid().optional() }).safeParse(params);
  if (!parsed.success) {
    const tableOk = z.object({ id: z.uuid() }).safeParse(params).success;
    throw tableOk ? notFound() : new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
  }
  return { tableId: parsed.data.id, rulebookId: parsed.data.rulebookId ?? "" };
};

/** The filename a client saves the content under. */
function disposition(doc: RulebookDoc) {
  const name =
    doc.title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_") + (doc.kind === "pdf" ? ".pdf" : ".md");
  return `inline; filename="rulebook${doc.kind === "pdf" ? ".pdf" : ".md"}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

async function sendContent(
  req: FastifyRequest,
  reply: FastifyReply,
  rulebooks: TableRulebooks,
  doc: RulebookDoc,
  immutable: boolean,
) {
  const etag = `"${doc.sha256}"`;
  reply
    .header("ETag", etag)
    .header(
      "Cache-Control",
      immutable ? "private, max-age=31536000, immutable" : "private, no-cache",
    )
    .header("X-Content-Type-Options", "nosniff")
    .header("Content-Security-Policy", "sandbox; default-src 'none'")
    .header("Content-Disposition", disposition(doc));
  const match = req.headers["if-none-match"];
  if (match && match.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag))
    return reply.code(304).send();
  if (doc.kind === "markdown")
    return reply.type("text/markdown; charset=utf-8").send(doc.markdown ?? "");
  reply.type("application/pdf").header("Content-Length", String(doc.size));
  return reply.send(rulebooks.openFile(doc.fileId!));
}

export function registerTableRulebookRoutes(app: FastifyInstance, rulebooks: TableRulebooks) {
  app.addHook("onReady", async () => {
    await rulebooks.sweep().catch((err) => app.log.error({ err }, "Rulebook sweep failed"));
  });
  const sweeper = setInterval(
    () => void rulebooks.sweep().catch((err) => app.log.error({ err }, "Rulebook sweep failed")),
    6 * 60 * 60 * 1000,
  );
  sweeper.unref();
  app.addHook("onClose", async () => clearInterval(sweeper));

  app.get("/api/v1/tables/:id/rulebooks", async (req) => ({
    data: await rulebooks.list(ids(req.params).tableId, req.user),
  }));
  app.post(
    "/api/v1/tables/:id/rulebooks/pdf",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { tableId } = ids(req.params);
      const query = uploadQuerySchema.parse(req.query ?? {});
      const view = await rulebooks.uploadPdf(req, tableId, query.title || undefined);
      return reply.code(201).send({ data: view });
    },
  );
  app.put(
    "/api/v1/tables/:id/rulebooks/:rulebookId/file",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req) => {
      const { tableId, rulebookId } = ids(req.params);
      return { data: await rulebooks.replacePdf(req, tableId, rulebookId) };
    },
  );
  app.post(
    "/api/v1/tables/:id/rulebooks/markdown",
    { bodyLimit: 1024 * 1024 },
    async (req, reply) => {
      const { tableId } = ids(req.params);
      const view = await rulebooks.createMarkdown(
        tableId,
        req.user,
        createMarkdownSchema.parse(req.body),
      );
      return reply.code(201).send({ data: view });
    },
  );
  app.patch("/api/v1/tables/:id/rulebooks/:rulebookId", { bodyLimit: 1024 * 1024 }, async (req) => {
    const { tableId, rulebookId } = ids(req.params);
    return {
      data: await rulebooks.patch(
        tableId,
        rulebookId,
        req.user,
        patchRulebookSchema.parse(req.body),
      ),
    };
  });
  app.delete("/api/v1/tables/:id/rulebooks/:rulebookId", async (req) => {
    const { tableId, rulebookId } = ids(req.params);
    return { data: await rulebooks.remove(tableId, rulebookId, req.user) };
  });
  app.get("/api/v1/tables/:id/rulebooks/:rulebookId/content", async (req, reply) => {
    const { tableId, rulebookId } = ids(req.params);
    const query = contentQuerySchema.parse(req.query ?? {});
    const { doc, immutable } = await rulebooks.content(tableId, rulebookId, req.user, query.v);
    return sendContent(req, reply, rulebooks, doc, immutable);
  });
}
