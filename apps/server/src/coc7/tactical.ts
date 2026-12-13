import type { TacticalCard } from "../sdk/index.js";
import type { Card, Scenario } from "./api.js";
import type { Npc } from "./npc-api.js";
import { derived, fullSkills } from "./rules.js";
import { normalizedSheet } from "./sheet.js";

// Bind the actual enrolled sheet, not its account. A replacement investigator must not inherit
// a deployment, appearance or approved light. Only the limited map projection leaves CoC7.
function down(hp?: number, status?: { condition?: string }) {
  return (
    (hp !== undefined && hp <= 0) ||
    ["unconscious", "dying", "dead"].includes(status?.condition ?? "")
  );
}
export function investigationCards(
  seats: Scenario["participants"],
  cards: Card[],
  npcs: Npc[],
): TacticalCard[] {
  const result: TacticalCard[] = [];
  for (const seat of seats) {
    const c = cards.find((c) => c._id === seat.characterId && c.ownerId === seat.userId);
    if (!c) continue;
    const mythos =
      fullSkills(c.profile, c.stats, c.growth).find((s) => s.id === "left-26")?.value ?? 0;
    const stats = derived(c.stats, c.profile.age, mythos);
    const { hp, mp, san } = c.resources;
    const items = normalizedSheet(c.profile).backpack.items;
    result.push({
      id: `investigator:${c._id}`,
      owner: c.ownerId,
      name: c.profile.name,
      movement: stats.move,
      down: down(hp, c.combatStatus),
      equipment: items.flatMap((item) =>
        item && item.quantity > 0 && item.name.length <= 40 ? [item.name] : [],
      ),
      bars: [
        { name: "HP", current: hp, max: stats.hpMax, see: "owner", color: "red" },
        { name: "MP", current: mp, max: stats.mpMax, see: "owner", color: "blue" },
        { name: "SAN", current: san, max: stats.sanMax, see: "owner", color: "gold" },
      ],
    });
  }
  for (const n of npcs) {
    const move = n.move?.trim() ?? "";
    result.push({
      id: `npc:${n._id}`,
      name: n.name,
      movement: /^\d{1,3}$/.test(move) && Number(move) <= 512 ? Number(move) : undefined,
      down: down(n.hp, n.combatStatus),
      bars:
        n.hp === undefined
          ? []
          : [{ name: "HP", current: n.hp, max: n.hpMax ?? n.hp, see: "hosts", color: "red" }],
    });
  }
  return result;
}
