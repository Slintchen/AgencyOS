import {
  projectAdaptation,
  type RuleDeclaration,
  type RuleRef,
} from "../../../../../packages/studio-core/adaptations.js";
import { validRequirement } from "../../../../../packages/studio-core/project.js";
import { setupIssues } from "../tactical-map/setup";
import type { Chapter, Draft } from "./local";
import type { Resource } from "./sample";

export function setResourcePublic(chapter: Chapter, id: string, visible: boolean): Chapter {
  const current = chapter.publicResources ?? [];
  const show = visible && chapter.resources.includes(id);
  if (current.includes(id) === show) return chapter;
  return {
    ...chapter,
    publicResources: show ? [...current, id] : current.filter((ref) => ref !== id),
  };
}

export function setResourceLink(chapter: Chapter, id: string, linked: boolean): Chapter {
  if (chapter.resources.includes(id) === linked) return chapter;
  // Removing then re-adding the same resource must not restore a previous disclosure.
  return {
    ...setResourcePublic(chapter, id, false),
    resources: linked ? [...chapter.resources, id] : chapter.resources.filter((ref) => ref !== id),
  };
}

// Authorize each reference per chapter, even for an NPC reused across the book.
export function playerResources(chapter: Chapter, library: ReadonlyMap<string, Resource>) {
  const allowed = new Set(chapter.publicResources);
  return chapter.resources.flatMap((ref) => {
    const r = library.get(ref);
    if (!allowed.has(ref) || !r) return [];
    return [{ id: r.id, kind: r.kind, name: r.name, detail: r.detail }];
  });
}

const maxResources = 2048;
const validName = (value: string) => value.trim().length > 0 && value.trim().length <= 256;
const validKey = (id: string) => validName(id) && id === id.trim();
// The editor uses one capability per line. A round trip must not split an entry.
export { validRequirement };

export function mapSourceIssue({ kind, mapSource, mapUse, setup }: Resource) {
  if (mapSource === undefined && mapUse === undefined) return;
  if (kind !== "地图" || !mapSource || (mapUse !== "reference" && mapUse !== "setup"))
    return "地图源稿和发布用途不匹配，请返回资源库核对。";
  if (setup !== undefined) return "地图源稿与旧模板不能同时存在，请返回资源库核对。";
}

function contentIssues(draft: Draft, available?: Set<string>) {
  const issues: string[] = [];
  if (!validName(draft.title)) issues.push("请填写 1 至 256 个字符的剧本标题。");
  if (!draft.chapters.length) issues.push("剧本至少需要一章。");
  if (draft.library.length > maxResources) issues.push(`资源库最多容纳 ${maxResources} 项。`);
  const library = new Set<string>();
  for (const r of draft.library) {
    const where = `${r.kind}「${r.name || r.id}」`;
    if (!validName(r.name)) issues.push(`${where}：请填写 1 至 256 个字符的名称。`);
    if (!validKey(r.id)) issues.push(`${where}：资源编号无效。`);
    if (library.has(r.id)) issues.push(`${where}：资源编号 ${r.id} 重复。`);
    library.add(r.id);
    const required = new Set(r.requires);
    if (required.size > 64 || required.size !== (r.requires?.length ?? 0))
      issues.push(`${where}：必需依赖重复或超过 64 项。`);
    const sourceIssue = mapSourceIssue(r);
    if (sourceIssue) issues.push(`${where}：${sourceIssue}`);
    else if (r.mapUse === "setup")
      issues.push(`${where}：尚未生成随稿实桌模板，请重新打开发布面板。`);
    if (r.setup !== undefined) {
      if (r.kind !== "地图") issues.push(`${where}：只有地图才能关联沙盘工程。`);
      else {
        required.add("tables.tactical-setup-v1");
        for (const issue of setupIssues(r.setup)) issues.push(`${where}：${issue}`);
      }
    }
    for (const key of required) {
      if (!validRequirement(key)) issues.push(`${where}：依赖标识「${key}」无效。`);
      else if (available && !available.has(key)) issues.push(`${where}：缺少必需扩展 ${key}。`);
    }
  }
  const chapters = new Set(draft.chapters.map((c) => c.id));
  if (chapters.size !== draft.chapters.length) issues.push("章节编号重复，请检查分支目标。");
  for (const [i, c] of draft.chapters.entries()) {
    const where = `第 ${i + 1} 章「${c.title}」`;
    if (!validName(c.title)) issues.push(`${where}：请填写 1 至 256 个字符的章节标题。`);
    if (!c.id.trim()) issues.push(`${where}：章节编号为空。`);
    const linked = new Set(c.resources);
    const disclosed = c.publicResources ?? [];
    if (c.resources.length > maxResources || disclosed.length > maxResources)
      issues.push(`${where}：关联资源最多 ${maxResources} 项。`);
    if (linked.size !== c.resources.length || new Set(disclosed).size !== disclosed.length)
      issues.push(`${where}：资源引用重复。`);
    for (const ref of linked) {
      if (!library.has(ref)) issues.push(`${where}：找不到资源 ${ref}。`);
    }
    for (const ref of disclosed) {
      if (!linked.has(ref)) issues.push(`${where}：公开资源 ${ref} 尚未关联本章。`);
    }
    if (!c.blocks.length) issues.push(`${where}：请添加内容块。`);
    const blockIds = new Set<string>();
    for (const [j, b] of c.blocks.entries()) {
      if (!b.id || b.id.length > 256 || blockIds.has(b.id))
        issues.push(`${where}：第 ${j + 1} 块编号无效或重复。`);
      blockIds.add(b.id);
      if (b.kind === "分支选择" && (!b.target || !chapters.has(b.target)))
        issues.push(`${where}：第 ${j + 1} 块的分支缺少目标章节 ${b.target ?? ""}。`);
    }
  }
  return issues;
}

export type RuleGrant = { rule: RuleRef; declaration: RuleDeclaration; targetModule: string };
export const suggestionsCapability = "coc7.studio-suggestions-v1";

// Translate legacy IDs once for chapters, branch targets and adaptation references.
// Keep the base manuscript allowlisted even when a rule is selected.
const uuid = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
function payload(draft: Draft, newId: () => string, grant?: RuleGrant) {
  const remap = new Map<string, string>();
  for (const { id } of draft.chapters) if (!uuid.test(id)) remap.set(id, newId());
  const mapped = (id: string) => remap.get(id) ?? id;
  return {
    title: draft.title.trim(),
    outline: draft.outline,
    appendix: draft.appendix,
    ...(grant
      ? {
          adaptation: projectAdaptation(
            draft,
            grant.rule,
            grant.declaration,
            mapped,
            grant.targetModule,
          ),
        }
      : {}),
    chapters: draft.chapters.map((c) => ({
      id: mapped(c.id),
      title: c.title.trim(),
      blocks: c.blocks.map(({ id, kind, text, target }) => ({
        id,
        kind,
        text,
        ...(kind === "分支选择" && target ? { target: mapped(target) } : {}),
      })),
      resources: c.resources,
      ...(c.publicResources?.length ? { publicResources: c.publicResources } : {}),
    })),
    library: draft.library.map(({ id, kind, name, detail, requires, setup }) => ({
      id,
      kind,
      name: name.trim(),
      detail,
      ...(requires?.length ? { requires } : {}),
      ...(setup ? { setup } : {}),
    })),
  };
}

// Offline checks only know this editor's baseline. The release panel supplies
// the actual server + selected module capability list before enabling upload.
const baseline = [
  "tables.scenario-studio-v1",
  "tables.scenario-resources-v1",
  "tables.tactical-v1",
  "tables.tactical-events-v1",
  "tables.tactical-setup-v1",
];

export function inspectRelease(
  draft: Draft,
  capabilities: readonly string[] = baseline,
  grant?: RuleGrant,
) {
  const issues = contentIssues(draft, new Set(capabilities));
  let effectCount = 0;
  if (!issues.length) {
    try {
      // Count only the selected projection, reserving room for module or PUT metadata.
      const content = payload(draft, () => "0".repeat(36), grant);
      effectCount = content.adaptation?.mapEffects?.length ?? 0;
      if (effectCount && !capabilities.includes(suggestionsCapability))
        issues.push(
          "本服 CoC7 模块不支持所选适配中的地图联动。请升级模块、改选不含联动的适配，或按纯文本发布。",
        );
      const body = JSON.stringify(content);
      if (new TextEncoder().encode(body).length + 256 > 8 * 1024 * 1024)
        issues.push(
          "私有稿超过 8 MiB，请精简文字、规则适配或沙盘工程后再发布。本机资源配图不计入大小。",
        );
    } catch (error) {
      issues.push(error instanceof Error ? error.message : "无法生成发布内容，请核对所选适配。");
    }
  }
  return { issues, effectCount };
}

export function releaseIssues(draft: Draft, capabilities?: readonly string[], grant?: RuleGrant) {
  return inspectRelease(draft, capabilities, grant).issues;
}

export function releaseContent(draft: Draft, grant?: RuleGrant) {
  const [issue] = contentIssues(draft);
  if (issue) throw Error(issue);
  return structuredClone(payload(draft, () => crypto.randomUUID(), grant));
}
