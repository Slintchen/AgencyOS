import { hasSupportedSheets } from "../../../module-ui/registry";
import { monsterKind } from "../../dungeon/monsters/card";
import type { RulesModule } from "../../types";
import type { LiveScene, View } from "../live";
import { inside, type Point } from "../model";
import type { TacticalTable } from "../presentation";

/** Measurement is shared by everyone. The pieces and the NPC maker are for the DM only. */
export function encounterGrid(table: TacticalTable, rules?: RulesModule) {
  return !!(
    rules?.id === table.module &&
    rules.state === "running" &&
    rules.tables.generic &&
    rules.tables.features?.tacticalMap &&
    rules.capabilities.includes(`${table.module}.board-encounter-v1`)
  );
}

export function pieceEdition(
  table: TacticalTable,
  rules: RulesModule | undefined,
  hasCapability: (name: string) => boolean,
) {
  const edition = table.ruleSet;
  if (
    table.access.host !== true ||
    (table.status !== "recruiting" && table.status !== "active") ||
    (edition !== "2014" && edition !== "2024") ||
    !rules ||
    !encounterGrid(table, rules) ||
    !hasSupportedSheets(rules) ||
    !monsterKind(rules, edition) ||
    !hasCapability("tables.tactical-v1") ||
    !hasCapability("tables.rule-sets-v1") ||
    !hasCapability("sheets.creation-v1") ||
    !hasCapability("sheets.npc-seats-v1")
  )
    return;
  return edition;
}

/** The drag payload is a one-use local handle, not a card id or any part of the host's view. */
export function pieceDrag() {
  let active: { handle: string; scope: string; id: string } | undefined;
  return {
    begin(scope: string, id: string) {
      const handle = crypto.getRandomValues(new Uint32Array(4)).join("-");
      active = { handle, scope, id };
      return handle;
    },
    take(scope: string, handle: string) {
      const drag = active;
      active = undefined;
      if (drag && drag.scope === scope && drag.handle === handle) return drag.id;
    },
    end() {
      active = undefined;
    },
  };
}

/** Deploy only a seated card from the current view, never a manual scenery pawn or a removed seat. */
export function placement(view: View, scene: LiveScene, id: string, point: Point) {
  if (!view.settings.enabled || !view.scenes.includes(scene) || !inside(scene, point)) return;
  if (!view.cards.some((card) => card.id === id)) return;
  return { op: "deploy", scene: scene.id, id, x: point.x, y: point.y };
}

export function pieceRows(view: Pick<View, "cards" | "scenes">, recent: string, query: string) {
  const positions = new Map<string, string>();
  for (const scene of view.scenes)
    for (const pawn of scene.pawns)
      positions.set(pawn.id, `${pawn.hidden ? "隐藏 · " : ""}${scene.name} (${pawn.x}, ${pawn.y})`);
  // Keep the same number when filtering or pinning a newly seated monster with a duplicate name.
  const text = query.trim().toLowerCase();
  return view.cards
    .map(({ id, name, owner }, i) => ({
      id,
      name,
      number: i + 1,
      role: owner ? "玩家" : "NPC",
      where: positions.get(id) ?? "待部署",
    }))
    .filter((row) => `${row.name} ${row.role} ${row.where}`.toLowerCase().includes(text))
    .sort((a, b) => Number(b.id === recent) - Number(a.id === recent));
}
