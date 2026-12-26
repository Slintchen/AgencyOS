import { z } from "zod";
import {
  adaptationIssue,
  mapEffectReferenceIssue,
  readDeclarations,
  type PublishedAdaptation,
} from "../../../../packages/studio-core/adaptations.js";
import type { AnyModule } from "../sdk/index.js";
import { ApiError } from "./errors.js";
import type { TacticalSetup } from "./tactical-setup.js";

const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/);
const amount = z.number().min(-1e9).max(1e9);
const option = z.string().min(1).max(80);
const edition = z.string().min(1).max(40).optional();
const field = z.strictObject({
  key,
  label: option,
  type: z.enum(["text", "number", "enum", "boolean"]),
  required: z.boolean().optional(),
  min: amount.optional(),
  max: amount.optional(),
  maxLength: z.int().min(1).max(2000).optional(),
  options: z.array(option).min(1).max(32).optional(),
});
export const ruleDeclarations = z
  .array(
    z.strictObject({
      edition,
      version: z.literal(1),
      blocks: z.array(field).max(24),
      people: z.array(field).max(24),
    }),
  )
  .min(1)
  .max(32);

const value = z.union([z.string().min(1).max(2000), amount, z.boolean()]);
const entry = z.strictObject({ key, value });
const fields = z.array(entry).max(24).optional();
const localId = z.string().min(1).max(256);
const block = z.strictObject({
  chapterId: z.uuid(),
  blockId: localId,
  check: z.string().min(1).max(256).optional(),
  difficulty: z.string().min(1).max(128).optional(),
  success: z.string().min(1).max(2000).optional(),
  failure: z.string().min(1).max(2000).optional(),
  fields,
});
const person = z.strictObject({
  resourceId: localId,
  stats: z.string().min(1).max(4000).optional(),
  fields,
});
// References and descriptive data only. Neither a command nor a live card identifier
// belongs in a portable suggestion; the module resolves witnesses at run time.
const effectRef = {
  resourceId: localId,
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  eventId: localId,
  stepId: localId,
  slotId: localId.optional(),
};
const note = (max: number) => z.string().trim().min(1).max(max);
const sanity = z.strictObject({
  ...effectRef,
  kind: z.literal("sanity"),
  source: note(120),
  success: note(40),
  failure: note(40),
});
const item = z.strictObject({
  ...effectRef,
  kind: z.literal("item"),
  name: note(100),
  quantity: z.int().min(1).max(99_999),
});
const status = z.strictObject({
  ...effectRef,
  kind: z.literal("status"),
  condition: z.enum(["normal", "unconscious", "dying", "dead"]),
  major: z.boolean(),
});
const mapEffects = z
  .array(z.discriminatedUnion("kind", [sanity, item, status]))
  .min(1)
  .max(256);
export const publicationRules = z.strictObject({
  module: z.string().min(1).max(40),
  edition,
  version: z.literal(1),
  blocks: z.array(block),
  people: z.array(person).max(2048),
  mapEffects: mapEffects.optional(),
});

// Strict on input, allow-listed on output (including the nested field entries).
const valuesView = z.array(entry.strip()).optional();
const chapterView = publicationRules
  .omit({ mapEffects: true })
  .strip()
  .extend({
    blocks: z.array(block.strip().extend({ fields: valuesView })),
    people: z.array(person.strip().extend({ fields: valuesView })),
  });
const view = chapterView.extend({
  mapEffects: z
    .array(z.discriminatedUnion("kind", [sanity.strip(), item.strip(), status.strip()]))
    .optional(),
});
export function authorRules(data?: PublishedAdaptation) {
  return data ? { adaptation: view.parse(data) } : {};
}

export function chapterRules(
  data: PublishedAdaptation | undefined,
  chapter: { id: string; resources?: string[] },
) {
  if (!data) return {};
  const linked = new Set(chapter.resources);
  const blocks = data.blocks.filter((b) => b.chapterId === chapter.id);
  const people = data.people.filter((person) => linked.has(person.resourceId));
  // Even a host-only chapter read must not reveal triggers or suggestions from the release.
  return blocks.length || people.length
    ? { adaptation: chapterView.parse({ ...data, blocks, people }) }
    : {};
}

function reject(message: string): never {
  throw new ApiError(409, "STUDIO_ADAPTATION", message);
}

type Manuscript = {
  adaptation?: PublishedAdaptation;
  chapters: { id: string; title: string; blocks?: { id: string }[]; resources?: string[] }[];
  library?: { id: string; name: string; kind: string; setup?: TacticalSetup }[];
};

function validateMapEffects(
  { chapters, library }: Manuscript,
  effects: unknown,
  manifest: AnyModule,
) {
  if (manifest.id !== "coc7" || !manifest.capabilities.includes("coc7.studio-suggestions-v1"))
    reject("仅已启用地图事件联动的 CoC7 模块支持联动建议。");
  // Binding a stored release does not pass through the HTTP request schema again.
  const checked = mapEffects.safeParse(effects);
  if (!checked.success) reject("地图联动建议格式无效，或数量不在 1 至 256 条之间。");

  // validateResources already preflights every setup against the target module's map policy.
  const maps = new Map(
    library
      ?.filter((r) => r.kind === "地图")
      .map((r) => [r.id, { name: r.name, setup: r.setup, ids: new Set<string>() }]),
  );
  const linked = new Set<string>();
  for (const chapter of chapters) for (const id of chapter.resources ?? []) linked.add(id);
  for (const effect of checked.data) {
    const { resourceId, id } = effect;
    const map = maps.get(resourceId);
    if (!map?.setup) reject(`联动建议「${id}」未引用可部署的地图模板：${resourceId}`);
    if (!linked.has(resourceId)) reject(`联动地图「${map.name}」未绑定任何章节。`);
    if (map.ids.has(id)) reject(`地图「${map.name}」的联动建议编号重复：${id}`);
    map.ids.add(id);
    if (map.ids.size > 32) reject(`地图「${map.name}」的联动建议不能超过 32 条。`);
    const issue = mapEffectReferenceIssue(effect, map.setup);
    if (issue) reject(`地图「${map.name}」联动建议「${id}」：${issue}`);
  }
}

/** A binding is local to the immutable manuscript. IDs alone never select a real table actor. */
export function validateAdaptation(manuscript: Manuscript, manifest: AnyModule) {
  const data = manuscript.adaptation;
  if (!data) return;
  const { module, edition, version } = data;
  const header = { module, edition, version };
  const schema = readDeclarations(manifest.studioRules).find((d) => d.edition === edition);
  if (
    module !== manifest.id ||
    !manifest.capabilities.includes(`${manifest.id}.scenario-rules-v1`) ||
    !schema ||
    schema.version !== version
  )
    reject("目标模块不支持此规则、版次或字段版本，请重新选版或明确选择不带适配。");
  if (data.mapEffects !== undefined) validateMapEffects(manuscript, data.mapEffects, manifest);
  else if (!data.blocks.length && !data.people.length) reject("适配内容不能为空。");
  const chapters = new Map(
    manuscript.chapters.map((chapter, i) => [
      chapter.id,
      {
        title: `第 ${i + 1} 章「${chapter.title}」`,
        blocks: new Map(chapter.blocks?.map((b, j) => [b.id, j + 1])),
      },
    ]),
  );
  for (const { chapterId, blockId, ...notes } of data.blocks) {
    const chapter = chapters.get(chapterId);
    if (!chapter) reject(`规则适配引用了不存在的章节：${chapterId}`);
    const position = chapter.blocks.get(blockId);
    if (!position) reject(`${chapter.title}：适配内容块不存在或重复：${blockId}`);
    chapter.blocks.delete(blockId);
    const issue = adaptationIssue({ ...header, ...notes }, "blocks", schema);
    if (issue) reject(`${chapter.title} 第 ${position} 块：${issue}`);
  }
  const people = new Map(
    manuscript.library?.filter((r) => r.kind === "人物").map((r) => [r.id, r.name]),
  );
  for (const { resourceId, ...notes } of data.people) {
    const name = people.get(resourceId);
    if (!name) reject(`规则适配的人物不存在、类型不正确或重复：${resourceId}`);
    people.delete(resourceId);
    const issue = adaptationIssue({ ...header, ...notes }, "people", schema);
    if (issue) reject(`人物「${name}」：${issue}`);
  }
}
