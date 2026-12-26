import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { BSON, MongoServerError, type Db, type Filter } from "mongodb";
import { z } from "zod";
import {
  ApiError,
  arr,
  bool,
  date,
  en,
  int,
  obj,
  ref,
  str,
  uuid,
  type AnyModule,
  type RouteContract,
  type ScenarioProgress,
  type Schema,
  type StudioCurrentChapter,
  type StudioTableAdapter,
} from "../sdk/index.js";
import type { TableService } from "./tables.js";
import { chapterExecutions } from "./chapter-executions.js";
import {
  authorRules,
  chapterRules,
  publicationRules,
  validateAdaptation,
} from "./studio-adaptations.js";
import {
  authorLibrary,
  chapterResources,
  invalidResource,
  library,
  publicResources,
  resourceKinds,
  setupView,
  validateResources,
} from "./studio-resources.js";
import { tacticalSetup, type TacticalSetup } from "./tactical-setup.js";

// Chapter ids belong to the draft, not an array position or a mutable title.
const block = z
  .object({
    id: z.string().min(1).max(256),
    kind: z.enum(["公开描述", "主持笔记", "人物对白", "分支选择", "演出提示"]),
    text: z.string(),
    target: z.uuid().optional(),
  })
  .strict();
const heading = { id: z.uuid(), title: z.string().trim().min(1).max(256), ...chapterResources };
const chapter = z.union([
  z.object({ ...heading, text: z.string(), hostNotes: z.string() }).strict(),
  z.object({ ...heading, blocks: z.array(block).min(1) }).strict(),
]);
const content = z
  .object({
    title: z.string().trim().min(1).max(256),
    outline: z.string().optional(),
    appendix: z.string().optional(),
    library,
    adaptation: publicationRules.optional(),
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
export type StudioManuscript = z.infer<typeof content>;
const create = content.extend({ module: z.string().trim().min(1).max(40) });
const revision = z.int().positive();
const edit = content.extend({ revision, adaptation: publicationRules.nullish() });
const publish = z.object({ revision }).strict();
const advance = z.object({ version: z.int().nonnegative(), chapterId: z.uuid() }).strict();
const byId = z.object({ id: z.uuid() });
const releaseQuery = z.strictObject({
  module: create.shape.module,
  draftId: z.uuid().optional(),
  before: z.uuid().optional(),
  limit: z
    .string()
    .regex(/^[1-9]\d?$/)
    .transform(Number)
    .pipe(z.int().max(50))
    .default(20),
});
type Draft = z.infer<typeof create> & {
  _id: string;
  ownerId: string;
  revision: number;
  updatedAt: Date;
};
type Release = Omit<Draft, "updatedAt"> & { draftId: string; publishedAt?: Date };
type Edition = Pick<Release, "_id" | "module" | "title" | "revision">;
type ReleaseRow = Edition &
  Pick<Release, "draftId" | "publishedAt"> & { firstChapterTitle: string };
export type ScenarioStudio = Awaited<ReturnType<typeof createScenarioStudio>>;

const fields = (properties: Record<string, Schema>) => obj(properties, Object.keys(properties));
const publicChapter = { id: uuid, title: str, text: str };
const resourceFields = { id: str, kind: en(...resourceKinds), name: str, detail: str };
const edition = { id: uuid, module: str, title: str, revision: int };
const chapters = arr(
  obj(
    {
      ...publicChapter,
      hostNotes: str,
      resources: arr(str),
      publicResources: arr(str),
      blocks: arr(obj({ id: str, kind: str, text: str, target: uuid }, ["id", "kind", "text"])),
    },
    ["id", "title", "text", "hostNotes"],
  ),
);
const manuscript = { ...edition, chapters, outline: str, appendix: str };
const privateContent = { ...manuscript, adaptation: ref("StudioAdaptation") };
const privateLibrary = arr(
  obj(
    { ...resourceFields, setup: ref("TacticalSetup"), requires: arr(str) },
    Object.keys(resourceFields),
  ),
);
// The event steps and conditions are recursive. Zod's local $defs live inside the component,
// not at the root of the published OpenAPI document.
function setupSchema(): Schema {
  const schema = z.toJSONSchema(tacticalSetup, { io: "output" });
  function rebase(node: unknown) {
    if (!node || typeof node !== "object") return;
    if ("$ref" in node && typeof node.$ref === "string" && node.$ref.startsWith("#/$defs/"))
      node.$ref = "#/components/schemas/TacticalSetup" + node.$ref.slice(1);
    for (const value of Object.values(node)) rebase(value);
  }
  rebase(schema);
  return schema;
}
export const scenarioSchemas = {
  TacticalSetup: setupSchema(),
  StudioAdaptation: z.toJSONSchema(publicationRules, { io: "output" }),
  StudioDraft: obj({ ...privateContent, library: privateLibrary }, Object.keys(manuscript)),
  StudioRelease: obj({ ...privateContent, draftId: uuid, library: privateLibrary }, [
    ...Object.keys(manuscript),
    "draftId",
  ]),
  StudioReleaseSummary: obj(
    { ...edition, draftId: uuid, firstChapterTitle: str, publishedAt: date },
    [...Object.keys(edition), "draftId", "firstChapterTitle"],
  ),
  StudioProgress: obj(
    {
      version: int,
      chapter: obj(
        { ...publicChapter, resources: arr(fields(resourceFields)) },
        Object.keys(publicChapter),
      ),
      release: ref("StudioRelease"),
    },
    ["version", "chapter"],
  ),
};
export const scenarioRequests = {
  "POST /scenario-studio/check": create,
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
    response: arr(obj({ ...edition, hasAdaptation: { const: true } }, Object.keys(edition))),
  },
  {
    method: "post",
    path: "/scenario-studio/check",
    summary: "按所选模块校验私有剧本，不保存草稿、不发布、不开桌",
    description:
      "需要 tables.scenario-adapters-v1。仅在作者确认后发送整稿。可选 adaptation 须匹配目标声明的一个版次。与新建草稿的检查一致；成功仅返回 module 与 valid=true，不预留版本或开桌权限。发布与绑定时重新检查。",
    schema: create,
    response: fields({ module: str, valid: bool }),
  },
  {
    method: "post",
    path: "/scenario-studio",
    summary: "创建个人剧本草稿，章节编号由客户端生成且互不重复",
    description:
      "资源在本剧本内按编号复用。章节 resources 默认仅主持可见；publicResources 是其中明确公开的子集。仅地图可带 setup，requires 必须由平台或所选模块提供。可选 adaptation 需要 tables.scenario-rules-v1 及目标模块同名能力，永不进入公开投影。",
    schema: create,
    status: ["201"],
    response: ref("StudioDraft"),
  },
  {
    method: "get",
    path: "/scenario-studio/releases",
    summary: "列出本人在指定模块的发布版摘要，标题和首章取自冻结版本",
    description:
      "需要 tables.scenario-releases-v1 和模块的剧本工作室能力。按发布时间倒序，旧记录无 publishedAt，排在最后；同时发布或无时间时按修订号、发布号倒序。将 nextBefore 作为下一页 before，末页省略。游标不属于本人或当前筛选范围时返回 404 STUDIO_NOT_FOUND。",
    parameters: [
      {
        name: "module",
        in: "query",
        required: true,
        schema: { type: "string", minLength: 1, maxLength: 40 },
      },
      { name: "draftId", in: "query", schema: uuid },
      { name: "before", in: "query", schema: uuid },
      {
        name: "limit",
        in: "query",
        schema: { type: "integer", minimum: 1, maximum: 50, default: 20 },
      },
    ],
    response: obj({ items: arr(ref("StudioReleaseSummary")), nextBefore: uuid }, ["items"]),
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
    description:
      "已有非空资源库时必须提交 library；明确提交空数组才会移除全部资源。含适配的原稿必须提交 adaptation 或明确用 null 清除。版次、字段或引用冲突时返回 409 STUDIO_ADAPTATION。",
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
    description:
      "公开资源按章节引用顺序返回编号、类型、名称与说明；完整资源库、地图工程和依赖仅随主持的 release 返回。",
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
const summary = (d: Edition) => ({
  id: d._id,
  module: d.module,
  title: d.title,
  revision: d.revision,
});
type Chapter = z.infer<typeof chapter>;
// Only this allow-list reaches the current table member. Never trust a cached text
// projection on a structured chapter, even if an older document contains both.
export function publicChapterView(c: Chapter, assets?: Draft["library"]) {
  const text =
    "blocks" in c
      ? c.blocks
          .filter((b) => b.kind === "公开描述" || b.kind === "人物对白" || b.kind === "分支选择")
          .map((b) => b.text)
          .join("\n\n")
      : c.text;
  const resources = publicResources(c, assets);
  return { id: c.id, title: c.title, text, ...(resources.length ? { resources } : {}) };
}

const authorReferences = (c: Chapter) => ({
  ...(c.resources ? { resources: c.resources } : {}),
  ...(c.publicResources ? { publicResources: c.publicResources } : {}),
});

function authorChapter(c: Chapter) {
  const { id, title, text } = publicChapterView(c);
  const visible = { id, title, text, ...authorReferences(c) };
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
function snapshot(d: StudioManuscript) {
  return {
    title: d.title,
    outline: d.outline ?? "",
    appendix: d.appendix ?? "",
    ...authorRules(d.adaptation),
    ...authorLibrary(d.library),
    chapters: d.chapters.map((c) => {
      const chapter = authorChapter(c);
      return "blocks" in chapter
        ? { id: c.id, title: c.title, blocks: chapter.blocks, ...authorReferences(c) }
        : chapter;
    }),
  };
}
const body = (d: Draft | Release) => ({
  title: d.title,
  outline: d.outline ?? "",
  appendix: d.appendix ?? "",
  ...authorRules(d.adaptation),
  ...authorLibrary(d.library),
  chapters: d.chapters.map(authorChapter),
});
const draftView = (d: Draft) => ({ ...summary(d), ...body(d) });
const releaseView = (r: Release) => ({ ...summary(r), ...body(r), draftId: r.draftId });
const missing = () => new ApiError(404, "STUDIO_NOT_FOUND", "找不到可用的剧本或发布版本。");
const conflict = () => new ApiError(409, "STUDIO_REVISION", "草稿已更新，请重新读取。");
const stale = () => new ApiError(409, "STUDIO_PROGRESS", "桌内进度或主持状态已变化，请重新读取。");
function chapterOf(release: Release, id: string) {
  const chapter = release.chapters.find((c) => c.id === id);
  if (!chapter) throw new ApiError(409, "STUDIO_CHAPTER", "该发布版本不包含此章节。");
  return chapter;
}

// Match the descending index exactly. Mongo's date comparison does not include missing
// fields; the undated releases from earlier servers form a separate, stable last group.
function olderReleases({ _id, publishedAt, revision }: Release): Filter<Release> {
  const undated = { $exists: false };
  const sameTime = publishedAt ?? undated;
  return {
    $or: [
      ...(publishedAt ? [{ publishedAt: { $lt: publishedAt } }, { publishedAt: undated }] : []),
      { publishedAt: sameTime, revision: { $lt: revision } },
      { publishedAt: sameTime, revision, _id: { $lt: _id } },
    ],
  };
}

// A dense layer of small integers costs much more as a BSON array than the 8 MiB JSON body.
// The 64 KiB reserve already covers storage metadata and the update command. Measure the
// same fields at preflight, save, freeze and bind, including the defaults added at freeze.
export function checkManuscriptSize(manuscript: StudioManuscript) {
  const { title, outline = "", appendix = "", library, chapters } = manuscript;
  const size = BSON.calculateObjectSize({
    title,
    outline,
    appendix,
    library,
    chapters,
    ...(manuscript.adaptation && { adaptation: manuscript.adaptation }),
  });
  if (size > 16 * 1024 * 1024 - 64 * 1024)
    throw new ApiError(413, "STUDIO_SIZE", "剧本存储体积过大，请减少地图图层或拆分工程。");
}

export async function createScenarioStudio(
  db: Db,
  tables: TableService,
  running: (id: string) => AnyModule | undefined,
) {
  const drafts = db.collection<Draft>("scenarioDrafts");
  const releases = db.collection<Release>("scenarioReleases");
  await Promise.all([
    drafts.createIndex({ ownerId: 1, updatedAt: -1 }),
    releases.createIndex({ draftId: 1, revision: -1 }, { unique: true }),
    releases.createIndex({ ownerId: 1, module: 1, publishedAt: -1, revision: -1, _id: -1 }),
  ]);
  // An advertised capability alone is not an adapter. Discovery and every write
  // resolve the same live pair, including after a module start failure.
  function target(id: string) {
    const manifest = running(id);
    const adapter = tables.module(id)?.studio;
    if (
      id.length > 40 ||
      !manifest?.capabilities.includes(`${id}.scenario-studio-v1`) ||
      typeof adapter?.load !== "function" ||
      typeof adapter.advance !== "function" ||
      (adapter.check !== undefined && typeof adapter.check !== "function")
    )
      return;
    return { manifest, adapter };
  }
  function requireModule(module: string) {
    const selected = target(module);
    if (!selected) throw new ApiError(409, "STUDIO_MODULE", "该模块未启用剧本工作室。");
    return selected;
  }
  async function check(
    manuscript: StudioManuscript,
    { manifest, adapter }: { manifest: AnyModule; adapter: StudioTableAdapter },
  ) {
    checkManuscriptSize(manuscript);
    validateResources(manuscript, manifest);
    validateAdaptation(manuscript, manifest);
    if (!adapter.check) return;
    // No owner, document metadata or mutable references to the data we will save.
    const issue = await adapter.check(structuredClone(snapshot(manuscript)));
    if (issue !== undefined)
      throw new ApiError(409, "STUDIO_RULE", issue || "剧本不符合所选模块的发布要求。");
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
    const selected = requireModule(module);
    if (!z.uuid().safeParse(releaseId).success) throw missing();
    const r = await releases.findOne({ _id: releaseId, ownerId, module });
    if (!r) throw missing();
    await check(r, selected);
    return { releaseId, chapterId: r.chapters[0].id, version: 0 };
  }
  async function bound(userId: string, id: string, hostOnly: boolean, expectedModule?: string) {
    // Only route by the platform record. Seats and progress come from one authoritative read.
    const record = await tables.get(id);
    if (!record || (expectedModule && record.module !== expectedModule)) throw missing();
    const selected = target(record.module);
    if (!selected) throw missing();
    const { adapter } = selected;
    const t = await adapter.load(id);
    if (
      !t?.scenario ||
      t.id !== id ||
      t.module !== record.module ||
      t.createdBy !== record.createdBy
    )
      throw missing();
    const host = t.hostIds.includes(userId);
    if (
      !host &&
      (hostOnly || !t.started || t.status === "recruiting" || !t.participantIds.includes(userId))
    )
      throw new ApiError(403, "STUDIO_ACCESS", "不能查看或修改该桌的剧本进度。");
    const r = await releases.findOne({
      _id: t.scenario.releaseId,
      module: record.module,
      ownerId: record.createdBy,
    });
    if (!r) throw missing();
    return { t, host, r, adapter };
  }
  async function current(
    userId: string,
    tableId: string,
    module: string,
  ): Promise<StudioCurrentChapter> {
    const { t, r } = await bound(userId, tableId, true, module);
    if (t.status !== "active" || !t.started) throw stale();
    const { chapterId, version } = t.scenario;
    const chapter = chapterOf(r, chapterId);
    // Reuse the member projection's field allow-list. Only this host-only copy selects
    // every linked resource; the chapter's actual public selection stays unchanged.
    const { text, resources = [] } = publicChapterView(
      { ...chapter, publicResources: chapter.resources },
      r.library,
    );
    return {
      releaseId: r._id,
      chapterId,
      version,
      text,
      resources,
      ...chapterRules(r.adaptation, chapter),
    };
  }
  async function executions(userId: string, tableId: string, module: string) {
    const { t, r } = await bound(userId, tableId, true, module);
    if (t.status !== "active" || !t.started) throw stale();
    return chapterExecutions(db, tableId, r);
  }
  /** Only the currently pinned chapter may supply a new map. Nothing from the
   * draft, another chapter, or a textual reference without a setup is deployable. */
  async function chapterMaps(userId: string, tableId: string, module: string) {
    const { t, r, adapter } = await bound(userId, tableId, true, module);
    if (t.status !== "active" || !t.started || !adapter.withMapSwitch) throw stale();
    const chapter = chapterOf(r, t.scenario.chapterId);
    const linked = new Set(chapter.resources);
    const maps = (r.library ?? []).flatMap((item) =>
      item.kind === "地图" && item.setup && linked.has(item.id)
        ? [
            {
              id: item.id,
              name: item.name,
              setup: item.setup,
              eventIds: (r.adaptation?.mapEffects ?? [])
                .filter((e) => e.resourceId === item.id)
                .map((e) => e.eventId),
            },
          ]
        : [],
    );
    return {
      progress: t.scenario,
      title: chapter.title,
      maps,
      reserve: adapter.withMapSwitch.bind(adapter),
    };
  }
  /** The caller also checks recruitment and tactical permissions before deployment. */
  async function loadChapterSetup(
    userId: string,
    tableId: string,
    module: string,
    resourceId: string,
  ): Promise<TacticalSetup> {
    const { t, r } = await bound(userId, tableId, true, module);
    const chapter = r.chapters.find((c) => c.id === t.scenario.chapterId);
    if (!chapter?.resources?.includes(resourceId)) throw missing();
    const asset = r.library?.find((item) => item.id === resourceId);
    if (asset?.kind !== "地图" || !asset.setup) throw missing();
    return setupView(asset.setup);
  }
  async function progress(userId: string, id: string, change?: z.infer<typeof advance>) {
    const { t, host, r, adapter } = await bound(userId, id, !!change);
    const target = change?.chapterId ?? t.scenario.chapterId;
    const current = chapterOf(r, target);
    let version = t.scenario.version;
    if (change) {
      if (t.status !== "active" || change.version !== version) throw stale();
      const advanced = await adapter.advance({
        tableId: id,
        hostId: userId,
        releaseId: r._id,
        version,
        chapterId: current.id,
      });
      if (advanced !== true) throw stale();
      version = change.version + 1;
    }
    // A reader is not the author. Effects come from actual steps. Modules may
    // restrict a sealed table to its final public chapter, even for the host.
    const archived =
      t.status === "ended" &&
      running(t.module)?.capabilities.includes(`${t.module}.studio-recap-v1`);
    const release = host && !archived ? releaseView(r) : undefined;
    if (release?.adaptation) delete release.adaptation.mapEffects;
    return { version, chapter: publicChapterView(current, r.library), ...(release && { release }) };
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
          .find(
            { ownerId: req.user.id },
            {
              projection: { module: 1, title: 1, revision: 1, "adaptation.version": 1 },
            },
          )
          .sort({ updatedAt: -1 })
          .limit(200)
          .toArray()
      ).map((d) => ({ ...summary(d), ...(d.adaptation && { hasAdaptation: true }) })),
    }));
    app.get(base + "/releases", async (req) => {
      const { module, draftId, limit, before } = releaseQuery.parse(req.query);
      requireModule(module);
      const scope = { ownerId: req.user.id, module, ...(draftId ? { draftId } : {}) };
      const filter: Filter<Release> = { ...scope };
      if (before) {
        const anchor = await releases.findOne(
          { ...scope, _id: before },
          { projection: { publishedAt: 1, revision: 1 } },
        );
        if (!anchor) throw missing();
        Object.assign(filter, olderReleases(anchor));
      }
      // Project on the server: even a page of summaries must not fetch entire maps and scripts.
      const rows = await releases
        .find(filter)
        .sort({ publishedAt: -1, revision: -1, _id: -1 })
        .limit(limit + 1)
        .project<ReleaseRow>({
          module: 1,
          title: 1,
          draftId: 1,
          revision: 1,
          publishedAt: 1,
          firstChapterTitle: { $arrayElemAt: ["$chapters.title", 0] },
        })
        .toArray();
      const items = rows.slice(0, limit).map((r) => ({
        ...summary(r),
        draftId: r.draftId,
        firstChapterTitle: r.firstChapterTitle,
        ...(r.publishedAt ? { publishedAt: r.publishedAt.toISOString() } : {}),
      }));
      return {
        data: { items, ...(rows.length > limit ? { nextBefore: rows[limit - 1]._id } : {}) },
      };
    });
    const textUpload = { bodyLimit: 8 * 1024 * 1024 };
    app.post(base + "/check", textUpload, async (req) => {
      const input = create.parse(req.body);
      await check(input, requireModule(input.module));
      return { data: { module: input.module, valid: true } };
    });
    app.post(base, textUpload, async (req, reply) => {
      const input = create.parse(req.body);
      await check(input, requireModule(input.module));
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
      const { revision, adaptation, ...manuscript } = edit.parse(req.body);
      const changes = { ...manuscript, ...(adaptation && { adaptation }) };
      const d = await owned(req.user.id, id);
      const module = requireModule(d.module);
      if (d.revision !== revision) throw conflict();
      if (d.library?.length && !changes.library)
        throw invalidResource("请使用支持资源库的客户端保存；清空资源库请明确提交空数组。");
      if (d.adaptation && adaptation === undefined)
        throw new ApiError(
          409,
          "STUDIO_ADAPTATION",
          "当前草稿有规则适配，移除前请明确确认并提交 adaptation: null。",
        );
      await check(changes, module);
      const saved = await drafts.findOneAndUpdate(
        { _id: id, ownerId: req.user.id, revision },
        {
          $set: { outline: "", appendix: "", ...changes, updatedAt: new Date() },
          ...(adaptation === null && { $unset: { adaptation: "" as const } }),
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
      const module = requireModule(d.module);
      const key = { draftId: id, revision, ownerId: req.user.id };
      const previous = await releases.findOne(key);
      if (previous) return { data: releaseView(previous) };
      if (d.revision !== revision) throw conflict();
      const r = {
        ...key,
        _id: randomUUID(),
        module: d.module,
        publishedAt: new Date(),
        ...snapshot(d),
      };
      await check(r, module);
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
  return {
    initial,
    current,
    executions,
    register,
    loadChapterSetup,
    chapterMaps,
    enabled: (id: string) => !!target(id),
  };
}
