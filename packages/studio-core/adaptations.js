// Portable author data, never executable actions. Local archives validate the envelope;
// publication additionally requires an exact match against a live module declaration.
const only = (v, keys) =>
  v !== null &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  Object.keys(v).every((k) => keys.includes(k));
const text = (v, n) => typeof v === "string" && !!v.trim() && v.length <= n;
const line = (v, n) => text(v, n) && v.trim() === v && !/[\r\n]/.test(v);
const finite = (v) => Number.isFinite(v) && Math.abs(v) <= 1e9;
const fieldKey = (v) => line(v, 40) && /^[a-zA-Z][a-zA-Z0-9_]*$/.test(v);
const blockLimits = { check: 256, difficulty: 128, success: 2000, failure: 2000 };
const personLimits = { stats: 4000 };
const limits = (scope) => (scope === "blocks" ? blockLimits : personLimits);

// A name is a local identifier only when no code was supplied. Never infer a
// module from it: e.g. a rule named "coc7" is distinct from the module coc7.
export const ruleKey = (r) =>
  JSON.stringify(
    r.module === undefined ? ["name", r.name, r.edition] : ["module", r.module, r.edition],
  );
export const ruleLabel = (r) => `${r.module ?? `「${r.name}」`} · ${r.edition ?? "未填版次"}`;
export const ruleIdentity = (r) => ({
  ...(r.module === undefined ? { name: r.name } : { module: r.module }),
  ...(r.edition !== undefined && { edition: r.edition }),
});
export const validModuleCode = (value) =>
  line(value, 40) && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value);
const validRuleRef = (rule) =>
  (rule.module === undefined ? line(rule.name, 80) : validModuleCode(rule.module)) &&
  (rule.name === undefined || line(rule.name, 80)) &&
  (rule.edition === undefined || line(rule.edition, 40));

function validField(f) {
  const base = ["key", "label", "type", "required"];
  if (!fieldKey(f?.key) || !line(f.label, 80)) return false;
  if (f.required !== undefined && typeof f.required !== "boolean") return false;
  switch (f.type) {
    case "text":
      return (
        only(f, [...base, "maxLength"]) &&
        (f.maxLength === undefined ||
          (Number.isInteger(f.maxLength) && f.maxLength > 0 && f.maxLength <= 2000))
      );
    case "number":
      return (
        only(f, [...base, "min", "max"]) &&
        (f.min === undefined || finite(f.min)) &&
        (f.max === undefined || finite(f.max)) &&
        (f.min ?? -1e9) <= (f.max ?? 1e9)
      );
    case "enum":
      return (
        only(f, [...base, "options"]) &&
        Array.isArray(f.options) &&
        f.options.length > 0 &&
        f.options.length <= 32 &&
        f.options.every((s) => line(s, 80)) &&
        new Set(f.options).size === f.options.length
      );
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
    if (
      !only(rule, ["version", "edition", "blocks", "people"]) ||
      rule.version !== 1 ||
      (rule.edition !== undefined && !line(rule.edition, 40)) ||
      editions.has(rule.edition)
    )
      return [];
    editions.add(rule.edition);
    for (const fields of [rule.blocks, rule.people]) {
      if (
        !Array.isArray(fields) ||
        fields.length > 24 ||
        !fields.every(validField) ||
        new Set(fields.map((f) => f.key)).size !== fields.length
      )
        return [];
    }
  }
  return globalThis.structuredClone(value);
}

function matches(field, value) {
  switch (field.type) {
    case "boolean":
      return typeof value === "boolean";
    case "number":
      return finite(value) && value >= (field.min ?? -1e9) && value <= (field.max ?? 1e9);
    case "enum":
      return field.options.includes(value);
    case "text":
      return text(value, field.maxLength ?? 2000);
    default:
      return false;
  }
}

export function adaptationIssue(value, scope, declaration) {
  const notes = limits(scope);
  if (
    !only(value, ["module", "name", "edition", "version", "fields", ...Object.keys(notes)]) ||
    !validRuleRef(value) ||
    !Number.isInteger(value.version) ||
    value.version < 1 ||
    value.version > 65535
  )
    return "规则适配格式、规则名称、模块代码或版本无效";
  if (
    declaration &&
    (value.edition !== declaration.edition || value.version !== declaration.version)
  )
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

function ruleListIssue(value, validate) {
  if (!Array.isArray(value) || !value.length || value.length > 32) return "规则适配应有 1 至 32 项";
  const seen = new Set();
  for (const [i, rule] of value.entries()) {
    const issue = validate(rule);
    if (issue) return `第 ${i + 1} 条适配：${issue}`;
    const key = ruleKey(rule);
    if (seen.has(key)) return `${ruleLabel(rule)} 的适配重复`;
    seen.add(key);
  }
}

export function adaptationsIssue(value, scope) {
  return ruleListIssue(value, (rule) => adaptationIssue(rule, scope));
}

const binding = ["id", "eventId", "stepId", "slotId", "kind"];
const effectKeys = new Map([
  ["sanity", [...binding, "source", "success", "failure"]],
  ["item", [...binding, "name", "quantity"]],
  ["status", [...binding, "condition", "major"]],
]);
const effectText = new Set(["source", "success", "failure", "name"]);
const trimmed = (value, max) => typeof value === "string" && text(value.trim(), max);

export function mapEffectIssue(value) {
  const keys = effectKeys.get(value?.kind);
  if (!keys || !only(value, keys)) return "地图联动类型或字段无效";
  if (!text(value.id, 64) || !/^[A-Za-z0-9_-]+$/.test(value.id))
    return "联动编号须为 1 至 64 位英文字母、数字、下划线或短横线";
  if (
    !text(value.eventId, 256) ||
    !text(value.stepId, 256) ||
    (value.slotId !== undefined && !text(value.slotId, 256))
  )
    return "事件、步骤及指定的角色位编号应为 1 至 256 字";
  switch (value.kind) {
    case "sanity":
      if (!trimmed(value.source, 120)) return "理智检定来源须为 1 至 120 字";
      if (!trimmed(value.success, 40) || !trimmed(value.failure, 40))
        return "理智检定的成功与失败说明各须为 1 至 40 字";
      break;
    case "item":
      if (!trimmed(value.name, 100)) return "物品名称须为 1 至 100 字";
      if (!Number.isInteger(value.quantity) || value.quantity < 1 || value.quantity > 99999)
        return "物品数量须为 1 至 99999 的整数";
      break;
    case "status":
      if (
        !["normal", "unconscious", "dying", "dead"].includes(value.condition) ||
        typeof value.major !== "boolean"
      )
        return "意识状态或重伤标记无效";
  }
}

// Backups can contain detached rule tags and unfinished maps. Resolve references
// only against the selected release's final template, never the editor source.
export function mapEffectsIssue(value) {
  return ruleListIssue(value, (rule) => {
    if (
      !only(rule, ["module", "name", "edition", "version", "effects"]) ||
      !validRuleRef(rule) ||
      rule.version !== 1
    )
      return "地图联动的规则标记、版本或字段无效";
    if (!Array.isArray(rule.effects) || !rule.effects.length || rule.effects.length > 32)
      return "每张地图的每条规则须有 1 至 32 项联动";
    const ids = new Set();
    for (const [index, effect] of rule.effects.entries()) {
      const issue = mapEffectIssue(effect);
      if (issue) return `第 ${index + 1} 项联动：${issue}`;
      if (ids.has(effect.id)) return `第 ${index + 1} 项联动编号重复`;
      ids.add(effect.id);
    }
  });
}

// A condition is a step, but its branches (including else) are only containers.
function hasStep(steps, id, depth = 0) {
  if (!Array.isArray(steps) || depth > 8) return false;
  for (const step of steps) {
    if (step?.id === id) return true;
    if (step?.kind !== "condition") continue;
    if (
      Array.isArray(step.branches) &&
      step.branches.some((branch) => hasStep(branch?.steps, id, depth + 1))
    )
      return true;
    if (hasStep(step.else?.steps, id, depth + 1)) return true;
  }
  return false;
}

export function mapEffectReferenceIssue(effect, setup) {
  if (!Array.isArray(setup?.events)) return "联动缺少实桌地图模板";
  const event = setup.events.find((item) => item?.id === effect.eventId);
  if (!event) return `找不到地图事件「${effect.eventId}」`;
  if (!hasStep(event.steps, effect.stepId))
    return `地图事件「${effect.eventId}」中找不到步骤「${effect.stepId}」`;
  if (
    effect.slotId !== undefined &&
    (!Array.isArray(setup.slots) || !setup.slots.some((slot) => slot?.id === effect.slotId))
  )
    return `找不到地图角色位「${effect.slotId}」`;
}

export function findAdaptation(item, rule) {
  const key = ruleKey(rule);
  return item.adaptations?.find((r) => ruleKey(r) === key);
}

// Before a destination is chosen, include all local work, even detached rules.
function* adaptationLists(project, targetModule) {
  for (const chapter of project.chapters) {
    for (const block of chapter.blocks) if (block.adaptations?.length) yield block.adaptations;
  }
  for (const resource of project.library) {
    if (resource.adaptations?.length) yield resource.adaptations;
    if (
      (targetModule === undefined || targetModule === "coc7") &&
      resource.kind === "地图" &&
      resource.mapEffects?.length
    )
      yield resource.mapEffects;
  }
}

export function hasAdaptations(project, targetModule) {
  return !adaptationLists(project, targetModule).next().done;
}

export function adaptedRules(project, targetModule) {
  const used = new Set();
  for (const list of adaptationLists(project, targetModule)) {
    for (const rule of list) used.add(ruleKey(rule));
  }
  return project.rules.filter((r) => used.has(ruleKey(r))).map(ruleIdentity);
}

function projectMapEffects(project, rule) {
  const key = ruleKey(rule);
  const effects = [];
  for (const resource of project.library) {
    if (resource.mapEffects === undefined || resource.mapUse === "reference") continue;
    const where = `地图「${resource.name}」`;
    if (project.formatVersion !== 4 || resource.kind !== "地图")
      throw Error(`${where}：仅格式 4 的地图资源可以携带联动。`);
    const issue = mapEffectsIssue(resource.mapEffects);
    if (issue) throw Error(`${where}：${issue}`);
    const selected = resource.mapEffects.find((entry) => ruleKey(entry) === key);
    if (!selected) continue;
    if (!project.chapters.some((chapter) => chapter.resources?.includes(resource.id)))
      throw Error(`${where}未关联任何章节，不能发布地图联动。`);
    if (effects.length + selected.effects.length > 256)
      throw Error("每份发布稿最多 256 项地图联动。");
    for (const [index, effect] of selected.effects.entries()) {
      const problem = mapEffectReferenceIssue(effect, resource.setup);
      if (problem) throw Error(`${where}第 ${index + 1} 项联动：${problem}`);
      const row = { resourceId: resource.id };
      for (const field of effectKeys.get(effect.kind)) {
        const value = effect[field];
        if (value !== undefined) row[field] = effectText.has(field) ? value.trim() : value;
      }
      effects.push(row);
    }
  }
  return effects;
}

// The selected local key identifies the author's notes. Only the actual destination
// belongs on the wire, not the author's name, alias or other editions.
export function projectAdaptation(project, rule, declaration, mapChapter, targetModule) {
  if (!project.rules.some((r) => ruleKey(r) === ruleKey(rule)))
    throw Error("请先恢复所选规则标记。");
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
      append(
        block,
        "blocks",
        { chapterId, blockId: block.id },
        `第 ${i + 1} 章「${chapter.title}」第 ${j + 1} 块`,
      );
    }
  }
  for (const person of project.library) {
    if (person.kind === "人物")
      append(person, "people", { resourceId: person.id }, `人物「${person.name}」`);
  }
  if (targetModule === "coc7") {
    const effects = projectMapEffects(project, rule);
    if (effects.length) result.mapEffects = effects;
  }
  if (!result.blocks.length && !result.people.length && !result.mapEffects)
    throw Error("所选规则没有可发布的适配内容，请改选纯文本发布。");
  return result;
}
