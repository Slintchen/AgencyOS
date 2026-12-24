import type { Sheet, SheetTemplate } from "../../types";
import { tableRuleSets, tableSeats } from "../../rule-sets";

/** A table link selects an edition, not a trusted sheet kind. Unknown or unmarked cards stay in All. */
export function sheetFilter(template: SheetTemplate, sheets: Sheet[], requested: string | null) {
  const rules = tableRuleSets(template);
  const selected = requested && rules.includes(requested) ? requested : "";
  const { player, kinds } = tableSeats(template, selected || undefined, true);
  const visible = selected ? sheets.filter((s) => kinds.some((k) => k.id === s.kind)) : sheets;
  return { rules, selected, visible, initialKind: selected && player ? player : template.kinds[0] };
}
