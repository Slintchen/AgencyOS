import type { GenericTable, RulesModule, Sheet, SheetKind, SheetTemplate } from "./types";

/** Unrelated modules may use a field named 'multiclass' for something entirely different. */
export function supportsMulticlass(
  module: Pick<RulesModule, "id" | "capabilities"> | undefined,
  hasCapability: (name: string) => boolean,
) {
  return (
    !!module?.id &&
    module.capabilities.includes(`${module.id}.multiclass-v1`) &&
    hasCapability("tables.multiclass-v1")
  );
}

function isMulticlass(sheet: Sheet) {
  return Array.isArray(sheet.values.multiclass) && sheet.values.multiclass.length > 0;
}

/** Apply only after the ordinary ownership, kind and edition checks, for players and NPCs alike. */
export function multiclassSeats(
  sheets: Sheet[],
  table: Pick<GenericTable, "allowMulticlass">,
  supported: boolean,
) {
  if (!supported || table.allowMulticlass === true) return { candidates: sheets, blocked: [] };
  const candidates: Sheet[] = [];
  const blocked: Sheet[] = [];
  for (const sheet of sheets) (isMulticlass(sheet) ? blocked : candidates).push(sheet);
  return { candidates, blocked };
}

export function seatLabel(sheet: Sheet, supported: boolean) {
  if (!supported || !isMulticlass(sheet)) return sheet.name;
  const level = sheet.values.level;
  return `${sheet.name} · 兼职${typeof level === "number" ? ` · 总等级 ${level}` : ""}`;
}

/** Only player kinds offer a choice at creation. An NPC-only kind may share their marker. */
export function tableRuleSets(template: SheetTemplate | null | undefined): string[] {
  return template?.kinds.flatMap((k) => (k.seat !== "none" && k.ruleSet ? [k.ruleSet] : [])) ?? [];
}

/** Narrow the available seats, never the template used to read already-seated sheets. */
export function tableSeats(
  template: SheetTemplate | null | undefined,
  ruleSet: string | undefined,
  supported: boolean,
) {
  const rules = tableRuleSets(template);
  let error = "";
  if (rules.length || ruleSet !== undefined) {
    if (!supported) error = "当前服务端不支持规则版本校验，暂时无法入座。";
    else if (!ruleSet) error = "本桌未标明规则版本，无法匹配角色卡。请联系主持人重新开桌。";
    else if (!rules.includes(ruleSet))
      error = `当前模块不支持本桌的规则版本 ${ruleSet}，无法匹配角色卡。`;
  }
  const kinds = error ? [] : (template?.kinds.filter((k) => k.ruleSet === ruleSet) ?? []);
  return { kinds, player: kinds.find((kind) => kind.seat !== "none"), error };
}

/** The kind, not a user-editable field on the character sheet, identifies the rule set. */
export function joinCandidates(
  sheets: readonly Sheet[],
  table: Pick<GenericTable, "module" | "npcs">,
  player: SheetKind,
  userId: string | undefined,
) {
  return sheets.filter(
    (s) =>
      s.module === table.module &&
      s.access.owner &&
      s.owner.id === userId &&
      s.kind === player.id &&
      !s.snapshot &&
      !table.npcs?.some((npc) => npc.sheetId === s.id),
  );
}
