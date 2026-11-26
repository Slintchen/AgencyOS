import type { Card } from "./api.js";
import {
  attributeTotal,
  derived,
  fullSkills,
  occupationDisplay,
  validateAllocation,
} from "./rules.js";
import { equippedWeapons, normalizedSheet, wealthView } from "./sheet.js";

export const cardView = (c: Card) => {
  const { _id, ...rest } = c;
  const { _pendingMessages, _appliedCocOps, editLocks, enrollmentLocks, ...publicFields } = rest;
  // Cards saved before occupationTitle existed read it as empty.
  const profile = {
    ...c.profile,
    occupationTitle: c.profile.occupationTitle ?? "",
    ...normalizedSheet(c.profile),
  };
  const skills = fullSkills(profile, c.stats, c.growth);
  const mythos = skills.find((s: any) => s.id === "left-26")?.value ?? 0;
  return {
    id: _id,
    ...Object.fromEntries(Object.entries(publicFields).filter(([key]) => !key.startsWith("_"))),
    profile,
    // Always present, null without a picture, so clients need not tell "none" from "old server".
    portrait: c.portrait ?? null,
    occupationDisplay: occupationDisplay(profile),
    editAccess: {
      enrolled: !!enrollmentLocks?.length || !!editLocks?.length,
      scenarioIds: [
        ...new Set([...(enrollmentLocks ?? []), ...(editLocks ?? [])].map((l) => l.scenarioId)),
      ],
    },
    total: attributeTotal(c.stats),
    generationRule:
      c.generationRule ?? (c.provenance === "server_random" ? "legacy-uniform-5-90" : null),
    derived: derived(c.stats, c.profile.age, mythos),
    assets: wealthView(
      skills.find((s) => s.id === "left-25")?.value ?? 0,
      profile.era,
      profile.wealth,
    ),
    weapons: equippedWeapons(
      profile.backpack,
      skills,
      derived(c.stats, profile.age, mythos).damageBonus,
    ),
    skills,
    budget: validateAllocation(profile, c.stats, c.provenance === "xlsx_self_declared"),
  };
};
