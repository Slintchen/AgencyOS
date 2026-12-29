import { kindFields } from "../../sheets/helpers";
import type { RulesModule, SheetKind } from "../../types";

/** Capabilities and the installed edition's writable declarations must agree. */
export function monsterFeatures(module: RulesModule, kind: SheetKind) {
  const supports = (name: string) => module.capabilities.includes(`${module.id}.${name}-v1`);
  const fields = kindFields(kind).filter(
    (field) => !field.computed && (field.edit === "owner" || field.edit === "both"),
  );
  const has = (id: string, type: string) => fields.find((f) => f.id === id && f.type === type);
  const actions = fields.filter(
    (f) =>
      f.type === "boolean" &&
      ((supports("monster-actions") && ["monsterMultiattack", "monsterFlame"].includes(f.id)) ||
        (supports("legendary") && ["monsterLegendary", "monsterLair"].includes(f.id))),
  );
  const list = has("monsterDefenses", "list");
  const choices = (id: string) =>
    list?.item?.find((f) => f.id === id && f.type === "choice")?.options;
  const types = choices("damageType");
  const effects = choices("effect");
  const max = list?.maxItems ?? 0;
  const defenses =
    supports("monster-defenses") && types?.length && effects?.length && max > 0
      ? { types, effects, max, hint: list?.hint }
      : null;
  const templates = !!(
    supports("monster-templates") &&
    has("monsterTemplateId", "text") &&
    has("monsterNpc", "boolean")
  );
  const recharge = templates ? has("monsterRecharge", "list") : undefined;
  const name = recharge?.item?.find((f) => f.id === "name" && f.type === "text");
  const charges =
    name?.maxLength &&
    recharge?.maxItems &&
    recharge.item?.some((f) => f.id === "ready" && f.type === "boolean")
      ? { max: recharge.maxItems, length: name.maxLength }
      : null;
  return { templates, actions, defenses, charges };
}

export function monsterConfiguration(module: RulesModule, kind: SheetKind, form: FormData) {
  const { actions, defenses, charges } = monsterFeatures(module, kind);
  const values: Record<string, unknown> = {};
  for (const action of actions) if (form.has(action.id)) values[action.id] = true;
  if (defenses) {
    const types = form.getAll("damageType");
    const effects = form.getAll("effect");
    if (types.length !== effects.length || types.length > defenses.max)
      throw new Error("请核对防御条数和效果。");
    const seen = new Set<string>();
    if (types.length)
      values.monsterDefenses = types.map((damageType, i) => {
        const effect = effects[i];
        if (
          !defenses.types.some((o) => o.value === damageType) ||
          !defenses.effects.some((o) => o.value === effect)
        )
          throw new Error("请选择本版支持的伤害类型和防御效果。");
        const key = JSON.stringify([damageType, effect]);
        if (seen.has(key)) throw new Error("同一伤害类型的相同效果不叠加，请移除重复防御。");
        seen.add(key);
        return { damageType, effect };
      });
  }
  if (charges) {
    const names = form.getAll("rechargeName");
    if (names.length > charges.max) throw new Error("手动充能条目过多。");
    if (names.length)
      values.monsterRecharge = names.map((name) => {
        if (
          typeof name !== "string" ||
          !name.trim() ||
          name.length > charges.length ||
          /[<>\p{Cc}\p{Cf}]/u.test(name)
        )
          throw new Error("请核对手动充能能力名称。");
        return { name: name.trim(), ready: true };
      });
  }
  return values;
}
