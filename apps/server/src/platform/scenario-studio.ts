import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { MongoServerError, type Db } from "mongodb";
import { z } from "zod";
import {
  ApiError,
  arr,
  int,
  obj,
  ref,
  str,
  uuid,
  type RouteContract,
  type Schema,
} from "../sdk/index.js";
import type { GenericTableDoc } from "./generic-tables.js";

// Chapter ids belong to the draft, not an array position or a mutable title.
const block = z
  .object({
    id: z.string().min(1).max(256),
    kind: z.enum(["公开描述", "主持笔记", "人物对白", "分支选择", "演出提示"]),
    text: z.string(),
    target: z.uuid().optional(),
  })
  .strict();
const heading = { id: z.uuid(), title: z.string().trim().min(1).max(256) };
const chapter = z.union([
  z.object({ ...heading, text: z.string(), hostNotes: z.string() }).strict(),
  z.object({ ...heading, blocks: z.array(block).min(1) }).strict(),
]);
const content = z
  .object({
    title: z.string().trim().min(1).max(256),
    outline: z.string().optional(),
    appendix: z.string().optional(),
    chapters: z
      .array(chapter)
      .min(1)
      .refine((cs) => {
        const ids = new Set(cs.map((c) => c.id));
        return (
          ids.size === cs.length &&
          cs.every(
            (c) =>
              !("blocks" in c) ||
              (new Set(c.blocks.map((b) => b.id)).size === c.blocks.length &&
                c.blocks.every((b) =>
                  b.kind === "分支选择" ? !!b.target && ids.has(b.target) : !b.target,
                )),
          )
        );
      }, "请检查章节、内容块编号和分支目标。"),
  })
  .strict();
const create = content.extend({ module: z.string().trim().min(1).max(40) });
const revision = z.int().positive();
const edit = content.extend({ revision });
const publish = z.object({ revision }).strict();
const advance = z.object({ version: z.int().nonnegative(), chapterId: z.uuid() }).strict();
const byId = z.object({ id: z.uuid() });
type Draft = z.infer<typeof create> & {
  _id: string;
  ownerId: string;
  revision: number;
  updatedAt: Date;
};
type Release = Omit<Draft, "updatedAt"> & { draftId: string };
export type ScenarioProgress = { releaseId: string; chapterId: string; version: number };
const fields = (properties: Record<string, Schema>) => obj(properties, Object.keys(properties));
const publicChapter = { id: uuid, title: str, text: str };
const edition = { id: uuid, module: str, title: str, revision: int };
const chapters = arr(
  obj(
    {
      ...publicChapter,
      hostNotes: str,
      blocks: arr(obj({ id: str, kind: str, text: str, target: uuid }, ["id", "kind", "text"])),
    },
    ["id", "title", "text", "hostNotes"],
  ),
);
const manuscript = { ...edition, chapters, outline: str, appendix: str };
export const scenarioSchemas = {
  StudioDraft: fields(manuscript),
  StudioRelease: fields({ ...manuscript, draftId: uuid }),
  StudioProgress: obj(
    { version: int, chapter: fields(publicChapter), release: ref("StudioRelease") },
    ["version", "chapter"],
  ),
};
export const scenarioRequests = {
  "POST /scenario-studio": create,
  "PUT /scenario-studio/{id}": edit,
  "POST /scenario-studio/{id}/releases": publish,
  "PATCH /tables/{id}/scenario": advance,
};
export const scenarioRoutes: RouteContract[] = [
  {
    method: "get",
    path: "/scenario-studio",
    summary: "列出自己的剧本草稿摘要，最近保存的 200 项",
    response: arr(fields(edition)),
  },
  {
    method: "post",
    path: "/scenario-studio",
    summary: "创建个人剧本草稿，章节编号由客户端生成且互不重复",
    schema: create,
    status: ["201"],
    response: ref("StudioDraft"),
  },
  {
    method: "get",
    path: "/scenario-studio/{id}",
    summary: "作者读取草稿和发布记录，按草稿修订号倒序",
    response: fields({
      draft: ref("StudioDraft"),
      releases: arr(fields({ id: uuid, revision: int })),
    }),
  },
  {
    method: "put",
    path: "/scenario-studio/{id}",
    summary: "作者按 revision 替换草稿内容，版本不符返回 409",
    schema: edit,
    response: ref("StudioDraft"),
  },
  {
    method: "post",
    path: "/scenario-studio/{id}/releases",
    summary: "按 revision 发布只读版本，同一修订始终返回同一个发布版本",
    schema: publish,
    response: ref("StudioRelease"),
  },
  {
    method: "get",
    path: "/tables/{id}/scenario",
    summary: "主持读取固定发布版与进度，开团后本桌成员仅见当前公开章节。未绑定返回 404",
    response: ref("StudioProgress"),
  },
  {
    method: "patch",
    path: "/tables/{id}/scenario",
    summary: "仅当前主持在进行中按 version 切换章节，进度冲突返回 409",
    schema: advance,
    response: ref("StudioProgress"),
  },
];
const summary = (d: Draft | Release) => ({
  id: d._id,
  module: d.module,
  title: d.title,
  revision: d.revision,
});
type Chapter = z.infer<typeof chapter>;
// Only this allow-list reaches the current table member. Never trust a cached text
// projection on a structured chapter, even if an older document contains both.
export function publicChapterView(c: Chapter) {
  const text =
    "blocks" in c
      ? c.blocks
          .filter((b) => b.kind === "公开描述" || b.kind === "人物对白" || b.kind === "分支选择")
          .map((b) => b.text)
          .join("\n\n")
      : c.text;
  return { id: c.id, title: c.title, text };
}
function authorChapter(c: Chapter) {
  const visible = publicChapterView(c);
  if (!("blocks" in c)) return { ...visible, hostNotes: c.hostNotes };
  const blocks = c.blocks.map(({ id, kind, text, target }) => ({
    id,
    kind,
    text,
    ...(target ? { target } : {}),
  }));
  const hostNotes = blocks
    .filter((b) => b.kind === "主持笔记" || b.kind === "演出提示")
    .map((b) => b.text)
    .join("\n\n");
  return { ...visible, hostNotes, blocks };
}
function snapshot(d: Draft | Release) {
  return {
    title: d.title,
    outline: d.outline ?? "",
    appendix: d.appendix ?? "",
    chapters: d.chapters.map((c) => {
      const chapter = authorChapter(c);
      return "blocks" in chapter ? { id: c.id, title: c.title, blocks: chapter.blocks } : chapter;
    }),
  };
}
const body = (d: Draft | Release) => ({
  title: d.title,
  outline: d.outline ?? "",
  appendix: d.appendix ?? "",
  chapters: d.chapters.map(authorChapter),
});
const draftView = (d: Draft) => ({ ...summary(d), ...body(d) });
const releaseView = (r: Release) => ({ ...summary(r), ...body(r), draftId: r.draftId });
const missing = () => new ApiError(404, "STUDIO_NOT_FOUND", "找不到可用的剧本或发布版本。");
const conflict = () => new ApiError(409, "STUDIO_REVISION", "草稿已更新，请重新读取。");
const stale = () => new ApiError(409, "STUDIO_PROGRESS", "桌内进度或主持状态已变化，请重新读取。");

export async function createScenarioStudio(db: Db, enabled: (id: string) => boolean) {
  const drafts = db.collection<Draft>("scenarioDrafts");
  const releases = db.collection<Release>("scenarioReleases");
  const tables = db.collection<GenericTableDoc>("genericTables");
  await Promise.all([
    drafts.createIndex({ ownerId: 1, updatedAt: -1 }),
    releases.createIndex({ draftId: 1, revision: -1 }, { unique: true }),
  ]);
  function requireModule(module: string) {
    if (!enabled(module)) throw new ApiError(409, "STUDIO_MODULE", "该模块未启用剧本工作室。");
  }
  async function owned(ownerId: string, id: string) {
    const d = await drafts.findOne({ _id: id, ownerId });
    if (!d) throw missing();
    return d;
  }
  async function initial(
    ownerId: string,
    module: string,
    releaseId: string,
  ): Promise<ScenarioProgress> {
    requireModule(module);
    const r = await releases.findOne({ _id: releaseId, ownerId, module });
    if (!r) throw missing();
    return { releaseId, chapterId: r.chapters[0].id, version: 0 };
  }
  async function progress(userId: string, id: string, change?: z.infer<typeof advance>) {
    const t = await tables.findOne(
      { _id: id },
      { projection: { module: 1, hostIds: 1, participantIds: 1, status: 1, scenario: 1 } },
    );
    if (!t?.scenario) throw missing();
    const host = t.hostIds.includes(userId);
    if (!host && (change || t.status === "recruiting" || !t.participantIds.includes(userId)))
      throw new ApiError(403, "STUDIO_ACCESS", "不能查看或修改该桌的剧本进度。");
    requireModule(t.module);
    const r = await releases.findOne({ _id: t.scenario.releaseId, module: t.module });
    if (!r) throw missing();
    const target = change?.chapterId ?? t.scenario.chapterId;
    const current = r.chapters.find((c) => c.id === target);
    if (!current) throw new ApiError(409, "STUDIO_CHAPTER", "该发布版本不包含此章节。");
    let version = t.scenario.version;
    if (change) {
      if (change.version !== version) throw stale();
      // Table host, status and cursor must all still match at the instant of the write.
      const result = await tables.updateOne(
        {
          _id: id,
          hostIds: userId,
          status: "active",
          "scenario.releaseId": r._id,
          "scenario.version": change.version,
        },
        { $set: { "scenario.chapterId": current.id }, $inc: { "scenario.version": 1 } },
      );
      if (!result.matchedCount) throw stale();
      version = change.version + 1;
    }
    return {
      version,
      chapter: publicChapterView(current),
      ...(host ? { release: releaseView(r) } : {}),
    };
  }
  function register(app: FastifyInstance) {
    const base = "/api/v1/scenario-studio";
    app.addHook("onRequest", async (req, reply) => {
      const route = req.routeOptions.url;
      if (route?.startsWith(base) || route === "/api/v1/tables/:id/scenario")
        reply.header("Cache-Control", "private, no-store");
    });
    app.get(base, async (req) => ({
      data: (
        await drafts
          .find({ ownerId: req.user.id }, { projection: { module: 1, title: 1, revision: 1 } })
          .sort({ updatedAt: -1 })
          .limit(200)
          .toArray()
      ).map(summary),
    }));
    const textUpload = { bodyLimit: 8 * 1024 * 1024 };
    app.post(base, textUpload, async (req, reply) => {
      const input = create.parse(req.body);
      requireModule(input.module);
      const doc = {
        ...input,
        _id: randomUUID(),
        ownerId: req.user.id,
        revision: 1,
        updatedAt: new Date(),
      };
      await drafts.insertOne(doc);
      return reply.code(201).send({ data: draftView(doc) });
    });
    app.get(base + "/:id", async (req) => {
      const d = await owned(req.user.id, byId.parse(req.params).id);
      const versions = await releases
        .find({ draftId: d._id, ownerId: req.user.id }, { projection: { revision: 1 } })
        .sort({ revision: -1 })
        .toArray();
      return {
        data: {
          draft: draftView(d),
          releases: versions.map((r) => ({ id: r._id, revision: r.revision })),
        },
      };
    });
    app.put(base + "/:id", textUpload, async (req) => {
      const { id } = byId.parse(req.params);
      const { revision, ...changes } = edit.parse(req.body);
      const d = await owned(req.user.id, id);
      requireModule(d.module);
      const saved = await drafts.findOneAndUpdate(
        { _id: id, ownerId: req.user.id, revision },
        {
          $set: { outline: "", appendix: "", ...changes, updatedAt: new Date() },
          $inc: { revision: 1 },
        },
        { returnDocument: "after" },
      );
      if (!saved) throw conflict();
      return { data: draftView(saved) };
    });
    app.post(base + "/:id/releases", async (req) => {
      const { id } = byId.parse(req.params);
      const { revision } = publish.parse(req.body);
      const d = await owned(req.user.id, id);
      requireModule(d.module);
      const key = { draftId: id, revision, ownerId: req.user.id };
      const previous = await releases.findOne(key);
      if (previous) return { data: releaseView(previous) };
      if (d.revision !== revision) throw conflict();
      const r = { ...key, _id: randomUUID(), module: d.module, ...snapshot(d) };
      try {
        await releases.insertOne(r);
      } catch (error) {
        if (error instanceof MongoServerError && error.code === 11000) {
          const winner = await releases.findOne(key);
          if (winner) return { data: releaseView(winner) };
        }
        throw error;
      }
      return { data: releaseView(r) };
    });
    const table = "/api/v1/tables/:id/scenario";
    app.get(table, async (req) => ({
      data: await progress(req.user.id, byId.parse(req.params).id),
    }));
    app.patch(table, async (req) => ({
      data: await progress(req.user.id, byId.parse(req.params).id, advance.parse(req.body)),
    }));
  }
  return { initial, register };
}
