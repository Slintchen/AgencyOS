// Portable author data, never executable actions. Local archives validate the envelope;
// publication additionally requires an exact match against a live module declaration.
const only = (v, keys) =>
  v !== null && typeof v === "object" && !Array.isArray(v) && Object.keys(v).every((k) => keys.includes(k));
const text = (v, n) => typeof v === "string" && !!v.trim() && v.length <= n;
const line = (v, n) => text(v, n) && v.trim() === v && !/[\r\n]/.test(v);
const finite = (v) => Number.isFinite(v) && Math.abs(v) <= 1e9;
const fieldKey = (v) => line(v, 40) && /^[a-zA-Z][a-zA-Z0-9_]*$/.test(v);
const blockLimits = { check: 256, difficulty: 128, success: 2000, failure: 2000 };
const personLimits = { stats: 4000 };
const limits = (scope) => (scope === "blocks" ? blockLimits : personLimits);

// A name is a local identifier only when no code was supplied. Never infer a
// module from it: e.g. a rule named "coc7" is distinct from the module coc7.
export const ruleKey = (r) => JSON.stringify(
  r.module === undefined ? ["name", r.name, r.edition] : ["module", r.module, r.edition],
);
export const ruleLabel = (r) => `${r.module ?? `「${r.name}」`} · ${r.edition ?? "未填版次"}`;
export const ruleIdentity = (r) => ({
  ...(r.module === undefined ? { name: r.name } : { module: r.module }),
  ...(r.edition !== undefined && { edition: r.edition }),
});
export const validModuleCode = (value) => line(value, 40) && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value);

function validField(f) {
  const base = ["key", "label", "type", "required"];
  if (!fieldKey(f?.key) || !line(f.label, 80)) return false;
  if (f.required !== undefined && typeof f.required !== "boolean") return false;
  switch (f.type) {
    case "text":
      return only(f, [...base, "maxLength"]) &&
        (f.maxLength === undefined || (Number.isInteger(f.maxLength) && f.maxLength > 0 && f.maxLength <= 2000));
    case "number":
      return only(f, [...base, "min", "max"]) &&
        (f.min === undefined || finite(f.min)) && (f.max === undefined || finite(f.max)) &&
        (f.min ?? -1e9) <= (f.max ?? 1e9);
    case "enum":
      return only(f, [...base, "options"]) && Array.isArray(f.options) &&
        f.options.length > 0 && f.options.length <= 32 && f.options.every((s) => line(s, 80)) &&
        new Set(f.options).size === f.options.length;
    case "boolean":
      return only(f, base);
    default:
      return false;
  }
}

export function readDeclarations(value) {
  if (!Array.isArray(value) || !value.length || value.length > 32) return [];
  const editions = new Set();
  for (const rule of value) {
    if (!only(rule, ["version", "edition", "blocks", "people"]) || rule.version !== 1 ||
        (rule.edition !== undefined && !line(rule.edition, 40)) || editions.has(rule.edition)) return [];
    editions.add(rule.edition);
    for (const fields of [rule.blocks, rule.people]) {
      if (!Array.isArray(fields) || fields.length > 24 || !fields.every(validField) ||
          new Set(fields.map((f) => f.key)).size !== fields.length) return [];
    }
  }
  return structuredClone(value);
}

function matches(field, value) {
  switch (field.type) {
    case "boolean": return typeof value === "boolean";
    case "number": return finite(value) && value >= (field.min ?? -1e9) && value <= (field.max ?? 1e9);
    case "enum": return field.options.includes(value);
    case "text": return text(value, field.maxLength ?? 2000);
    default: return false;
  }
}

export function adaptationIssue(value, scope, declaration) {
  const notes = limits(scope);
  if (!only(value, ["module", "name", "edition", "version", "fields", ...Object.keys(notes)]) ||
      (value.module === undefined ? !line(value.name, 80) : !validModuleCode(value.module)) ||
      (value.name !== undefined && !line(value.name, 80)) ||
      (value.edition !== undefined && !line(value.edition, 40)) ||
      !Number.isInteger(value.version) || value.version < 1 || value.version > 65535)
    return "规则适配格式、规则名称、模块代码或版本无效";
  if (declaration && (value.edition !== declaration.edition || value.version !== declaration.version))
    return "规则版次或适配版本不匹配，请保留原稿并核对模块";
  let filled = false;
  for (const [key, max] of Object.entries(notes)) {
    if (value[key] === undefined) continue;
    if (!text(value[key], max)) return `${key} 不能为空或超过 ${max} 字`;
    filled = true;
  }
  if (value.fields !== undefined && (!Array.isArray(value.fields) || value.fields.length > 24))
    return "扩展字段必须是列表且不超过 24 项";
  const seen = new Set();
  for (const entry of value.fields ?? []) {
    if (!only(entry, ["key", "value"]) || !fieldKey(entry.key) || seen.has(entry.key))
      return "扩展字段名称无效或重复";
    seen.add(entry.key);
    if (!text(entry.value, 2000) && !finite(entry.value) && typeof entry.value !== "boolean")
      return `扩展字段 ${entry.key} 仅接受非空文本、有限数字或开关`;
    if (declaration) {
      const field = declaration[scope].find((f) => f.key === entry.key);
      if (!field) return `模块未声明扩展字段 ${entry.key}`;
      if (!matches(field, entry.value)) return `「${field.label}」的类型或取值范围不符合声明`;
    }
  }
  const missing = declaration?.[scope].find((field) => field.required && !seen.has(field.key));
  if (missing) return `请填写「${missing.label}」`;
  if (!filled && !seen.size) return "请填写适配内容或移除此条适配";
}

export function adaptationsIssue(value, scope) {
  if (!Array.isArray(value) || !value.length || value.length > 32) return "规则适配应有 1 至 32 项";
  const seen = new Set();
  for (const [i, rule] of value.entries()) {
    const issue = adaptationIssue(rule, scope);
    if (issue) return `第 ${i + 1} 条适配：${issue}`;
    const key = ruleKey(rule);
    if (seen.has(key)) return `${ruleLabel(rule)} 的适配重复`;
    seen.add(key);
  }
}

export function findAdaptation(item, rule) {
  const key = ruleKey(rule);
  return item.adaptations?.find((r) => ruleKey(r) === key);
}

export function hasAdaptations(project) {
  return project.chapters.some((c) => c.blocks.some((b) => b.adaptations?.length)) ||
    project.library.some((r) => r.adaptations?.length);
}

export function adaptedRules(project) {
  const used = new Set();
  const collect = (item) => item.adaptations?.forEach((r) => used.add(ruleKey(r)));
  for (const chapter of project.chapters) chapter.blocks.forEach(collect);
  project.library.forEach(collect);
  return project.rules.filter((r) => used.has(ruleKey(r))).map(ruleIdentity);
}

// The selected local key identifies the author's notes. Only the actual destination
// belongs on the wire, not the author's name, alias or other editions.
export function projectAdaptation(project, rule, declaration, mapChapter, targetModule) {
  if (!project.rules.some((r) => ruleKey(r) === ruleKey(rule))) throw Error("请先恢复所选规则标记。");
  if (!validModuleCode(targetModule)) throw Error("请选择有效的发布模块。");
  const [schema] = readDeclarations([declaration]);
  if (!schema || schema.edition !== rule.edition) throw Error("目标未声明所选版次。");
  const result = {
    module: targetModule,
    ...(schema.edition !== undefined && { edition: schema.edition }),
    version: schema.version,
    blocks: [],
    people: [],
  };
  function append(item, scope, ref, where) {
    if (item.adaptations === undefined) return;
    const duplicate = adaptationsIssue(item.adaptations, scope);
    if (duplicate) throw Error(`${where}：${duplicate}`);
    const data = findAdaptation(item, rule);
    if (!data) return;
    const issue = adaptationIssue(data, scope, schema);
    if (issue) throw Error(`${where}：${issue}`);
    for (const key of Object.keys(limits(scope))) if (data[key] !== undefined) ref[key] = data[key];
    if (data.fields?.length) ref.fields = data.fields.map(({ key, value }) => ({ key, value }));
    result[scope].push(ref);
  }
  for (const [i, chapter] of project.chapters.entries()) {
    const chapterId = mapChapter(chapter.id);
    for (const [j, block] of chapter.blocks.entries()) {
      append(block, "blocks", { chapterId, blockId: block.id }, `第 ${i + 1} 章「${chapter.title}」第 ${j + 1} 块`);
    }
  }
  for (const person of project.library) {
    if (person.kind === "人物") append(person, "people", { resourceId: person.id }, `人物「${person.name}」`);
  }
  if (!result.blocks.length && !result.people.length) throw Error("所选规则没有可发布的适配内容。");
  return result;
}
