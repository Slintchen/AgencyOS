// Portable manuscript data. No account, installed module, network or storage is needed.
import { adaptationsIssue, mapEffectsIssue, ruleKey, validModuleCode } from "./adaptations.js";
import { assertMapSource } from "./mapSource.js";

export const kinds = Object.freeze(["公开描述", "主持笔记", "人物对白", "分支选择", "演出提示"]);

export function emptyHeader() {
  return { formatVersion: 2, info: {}, rules: [] };
}

const record = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const only = (v, keys) => record(v) && Object.keys(v).every((key) => keys.includes(key));
const string = (v) => typeof v === "string";
const text = (v, max) => string(v) && v.length > 0 && v.length <= max && v.trim() === v;
const line = (v, max) => text(v, max) && !/[\r\n]/.test(v);
const strings = (v) => Array.isArray(v) && v.every(string) && new Set(v).size === v.length;
export const validRequirement = (v) => line(v, 256);

const limits = { author: 100, version: 40, language: 40, description: 2000 };
export function projectInfoIssue(info, rules) {
  if (!only(info, Object.keys(limits))) return "剧本信息格式不正确";
  for (const [key, value] of Object.entries(info)) {
    const valid = key === "description" ? text : line;
    if (!valid(value, limits[key])) return `请检查剧本信息：${key}（最多 ${limits[key]} 字）`;
  }
  if (!Array.isArray(rules) || rules.length > 32) return "规则标记必须是列表，最多 32 项";
  const seen = new Set();
  let primary = 0;
  for (const [index, tag] of rules.entries()) {
    const where = `第 ${index + 1} 条规则`;
    if (!only(tag, ["module", "name", "edition", "primary"])) return `${where}格式不正确`;
    if (tag.module === undefined && tag.name === undefined)
      return `${where}：请填写规则名称或模块代码`;
    if (tag.module !== undefined && !validModuleCode(tag.module))
      return `${where}：模块代码须以小写字母开头，使用小写字母、数字和分隔短横线，最多 40 字`;
    if (tag.name !== undefined && !line(tag.name, 80)) return `${where}：请检查名称（最多 80 字）`;
    if (tag.edition !== undefined && !line(tag.edition, 40))
      return `${where}：请检查版次（最多 40 字）`;
    if (tag.primary !== undefined && typeof tag.primary !== "boolean")
      return `${where}：主规则标记无效`;
    const key = ruleKey(tag);
    if (seen.has(key)) return `${where}：${tag.module ? "模块代码" : "规则名称"}与版次重复`;
    seen.add(key);
    if (tag.primary) primary++;
  }
  if (rules.length && primary !== 1) return "请指定且只指定一条主规则";
}

// This is author guidance, not a capability or release eligibility check.
export function ruleTargetHint(rules, moduleId) {
  if (!rules.length || !moduleId) return;
  const matching = rules.filter((r) => r.module === moduleId);
  if (!matching.length && rules.some((r) => !r.module))
    return "规则名称仅供参考，仍可发布。请按实际玩法选择目标模块。";
  if (!matching.length)
    return `所选模块 ${moduleId} 未列入本稿的适配规则，仍可发布。请自行核对规则差异。`;
  if (matching.some((r) => r.edition)) return "模块代码匹配，未校验规则版次。请自行核对。";
}

// Missing version means the original six-field format, never an incomplete v2.
export function readHeader(value) {
  if (!record(value)) throw Error("工程内容无效，请检查工程格式。");
  if (value.formatVersion === undefined && !("rules" in value) && !("info" in value))
    return emptyHeader();
  if (![2, 3, 4].includes(value.formatVersion))
    throw Error("工程内容无效，不支持此工程版本，请保留原件并检查工作室版本。");
  const issue = projectInfoIssue(value.info, value.rules);
  if (issue) throw Error(`工程内容无效，${issue}。`);
  return { formatVersion: value.formatVersion, info: value.info, rules: value.rules };
}

// A persisted source, never a cached deployment template. Older projects keep
// their original shape until an author commits the first source successfully.
export function mapResourceIssue(resource, version, portable = false) {
  if (!record(resource)) return "资源格式无效";
  const source = Object.hasOwn(resource, "mapSource");
  const use = Object.hasOwn(resource, "mapUse");
  if (!source && !use) return;
  if ((version !== 3 && version !== 4) || resource.kind !== "地图")
    return "仅格式 3 或 4 的地图可以携带源工程";
  if (!source || !use || !["reference", "setup"].includes(resource.mapUse))
    return "地图源工程与用途必须同时填写";
  if (Object.hasOwn(resource, "setup")) return "不能同时保存源工程和实桌模板";
  try {
    assertMapSource(resource.mapSource, portable);
  } catch (error) {
    return error instanceof Error ? error.message : "地图源工程无效";
  }
}

// Called after checking the manuscript structure. Backups retain detached rules
// and unknown extensions; only publishing needs a matching module declaration.
export function projectAdaptationsIssue({ formatVersion, library, chapters }) {
  function issue(values, scope) {
    if (values === undefined) return;
    if (formatVersion !== 4) return "规则适配需要工程格式 4";
    if (!scope) return "仅人物资源可以携带规则适配";
    return adaptationsIssue(values, scope);
  }
  for (const r of library) {
    const problem = issue(r.adaptations, r.kind === "人物" ? "people" : undefined);
    if (problem) return `资源「${r.name}」：${problem}`;
    if (r.mapEffects !== undefined) {
      if (formatVersion !== 4) return "地图联动需要工程格式 4";
      if (r.kind !== "地图") return "仅地图资源可以携带地图联动";
      const error = mapEffectsIssue(r.mapEffects);
      if (error) return `地图「${r.name}」：${error}`;
    }
  }
  for (const c of chapters) {
    for (const [index, b] of c.blocks.entries()) {
      if (b.mapEffects !== undefined) return "仅地图资源可以携带地图联动";
      const problem = issue(b.adaptations, "blocks");
      if (problem) return `「${c.title}」第 ${index + 1} 个内容块：${problem}`;
    }
  }
}

// Supply a map validator instead of importing the browser editor or live-table runtime.
export function readProject(d, id, isSetup) {
  function check(ok, reason = "请检查文件版本和资源") {
    if (!ok) throw Error(`工程内容无效，${reason}。`);
  }
  const header = readHeader(d);
  check(
    only(d, [
      "id",
      "title",
      "chapters",
      "outline",
      "appendix",
      "library",
      "formatVersion",
      "info",
      "rules",
    ]) &&
      (d.id === undefined || string(d.id)) &&
      string(id) &&
      string(d.title) &&
      string(d.appendix) &&
      string(d.outline) &&
      Array.isArray(d.chapters) &&
      d.chapters.length &&
      d.chapters.every((c) => c && string(c.id)) &&
      Array.isArray(d.library) &&
      d.library.every((r) => r && string(r.id)),
  );
  const ids = new Set(d.chapters.map((c) => c.id));
  const assets = new Set(d.library.map((r) => r.id));
  check(ids.size === d.chapters.length && assets.size === d.library.length);
  for (const r of d.library) {
    check(
      only(r, [
        "id",
        "kind",
        "name",
        "detail",
        "image",
        "requires",
        "setup",
        "mapSource",
        "mapUse",
        "mapEffects",
        "adaptations",
      ]) &&
        string(r.name) &&
        string(r.detail) &&
        ["地图", "人物", "线索"].includes(r.kind) &&
        (r.image === undefined ||
          r.image === "" ||
          (string(r.image) &&
            /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(r.image))),
    );
    check(
      r.requires === undefined ||
        (strings(r.requires) && r.requires.length <= 64 && r.requires.every(validRequirement)),
      `「${r.name}」的扩展依赖无效或重复`,
    );
    check(
      r.setup === undefined || (r.kind === "地图" && isSetup(r.setup)),
      `「${r.name}」的沙盘工程格式无效`,
    );
    const issue = mapResourceIssue(r, header.formatVersion);
    if (issue) check(false, `地图「${r.name}」：${issue}`);
  }
  for (const c of d.chapters) {
    check(
      only(c, ["id", "title", "blocks", "resources", "publicResources"]) &&
        string(c.title) &&
        Array.isArray(c.blocks) &&
        c.blocks.length &&
        c.blocks.every((b) => b && string(b.id)) &&
        new Set(c.blocks.map((b) => b.id)).size === c.blocks.length,
    );
    check(strings(c.resources), `「${c.title}」的资源引用无效或重复`);
    for (const ref of c.resources) check(assets.has(ref), `「${c.title}」找不到资源 ${ref}`);
    const linked = new Set(c.resources);
    check(
      c.publicResources === undefined ||
        (strings(c.publicResources) && c.publicResources.every((ref) => linked.has(ref))),
      `「${c.title}」的公开资源重复或未关联`,
    );
    for (const b of c.blocks)
      check(
        only(b, ["id", "kind", "text", "target", "adaptations"]) &&
          string(b.text) &&
          kinds.includes(b.kind) &&
          (b.target === undefined || (string(b.target) && (!b.target || ids.has(b.target)))),
      );
  }
  const issue = projectAdaptationsIssue(d);
  if (issue) check(false, issue);
  return { ...d, ...header, id };
}
