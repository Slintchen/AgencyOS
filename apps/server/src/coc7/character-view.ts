import { dictionary, fields, pick, project, shapeOf, type Fields } from "../sdk/index.js";
import type { Collection } from "mongodb";
import type { Card, Scenario } from "./api.js";
import { visibleScenarios } from "./closed-access.js";
import {
  attributeTotal,
  derived,
  fullSkills,
  occupationDisplay,
  profileSchema,
  skillSchema,
  statsSchema,
  validateAllocation,
} from "./rules.js";
import { equippedWeapons, normalizedSheet, wealthView } from "./sheet.js";

// The stored fields a card view hands out. Locks, pending messages, applied operations and any
// field added later stay inside until they are listed here. The sheet (profile, stats) is kept
// as its request schema describes it; the response schema comes from the same zod schemas.
const storedFields = [
  "ownerId",
  "ownerName",
  "method",
  "provenance",
  "initialLuck",
  "sourceHash",
  "masteredSkills",
  "version",
  "createdAt",
  "updatedAt",
] as const;
const resources = fields("hp", "mp", "san", "luck");
// Also used for independent investigators. History belongs to the original, not the fork.
export const currentSheetFields = {
  stats: shapeOf(statsSchema),
  resources,
  growth: dictionary(true),
  importAudit: {
    ...fields("template", "checkedAt"),
    filled: fields("field", "label", "source", "value", "sheetValue"),
    skillChecks: fields("level", "code", "message", "skillIds"),
  },
  ammunition: dictionary(fields("key", "rounds", "reserve", "jammed")),
  combatStatus: fields("condition", "major"),
};
const nested: Fields = {
  ...currentSheetFields,
  resourceHistory: {
    ...fields("at", "actorId", "actorName", "reason"),
    before: resources,
    after: resources,
  },
};
export const profileFields = shapeOf(profileSchema);
// The rules spread stored sheet entries into these computed lists, so they are projected too.
const skillFields: Fields = {
  ...(shapeOf(skillSchema) as Fields),
  ...fields("nameCell", "baseCell", "specialtyCell", "side", "defaultSpecialty", "row", "value"),
  options: fields("name", "base"),
};
const weaponFields: Fields = {
  ...fields(
    "id",
    "type",
    "skill",
    "damage",
    "range",
    "attacks",
    "ammo",
    "malfunction",
    "eras",
    "price",
    "source",
    "name",
    "damageFormula",
    "slot",
    "impale",
    "customized",
    "skillId",
    "success",
    "hard",
    "extreme",
    "invalidSkill",
  ),
  skillChoices: fields("id", "label", "value"),
};
const portraitFields = fields("id", "mimeType", "size", "updatedAt");

export const cardView = (c: Card) => {
  const { editLocks, enrollmentLocks } = c;
  // Cards saved before occupationTitle existed read it as empty. The rules below read the whole
  // sheet; only the view of it is projected.
  const profile = {
    ...c.profile,
    occupationTitle: c.profile.occupationTitle ?? "",
    ...normalizedSheet(c.profile),
  };
  const skills = fullSkills(profile, c.stats, c.growth);
  const mythos = skills.find((s: any) => s.id === "left-26")?.value ?? 0;
  return {
    id: c._id,
    ...pick(c, storedFields),
    ...(project(c, nested) as Record<string, unknown>),
    profile: project(profile, profileFields) as Card["profile"],
    // Always present, null without a picture, so clients need not tell "none" from "old server".
    portrait: c.portrait ? project(c.portrait, portraitFields) : null,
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
    weapons: project(
      equippedWeapons(profile.backpack, skills, derived(c.stats, profile.age, mythos).damageBonus),
      weaponFields,
    ),
    skills: project(skills, skillFields),
    budget: validateAllocation(
      profile,
      c.stats,
      c.provenance === "xlsx_self_declared",
      c._creationPow,
    ),
  };
};

// Seeing a sheet (e.g. as a GM, or the keeper at another table) does not grant
// access to all its tables. Check even the owner's ids: joining and stale locks
// can exist without an actual seat. One indexed lookup for the whole page.
export async function visibleCardViews(
  scenarios: Collection<Scenario>,
  cards: Card[],
  userId: string,
) {
  const views = cards.map(cardView);
  const ids = new Set(views.flatMap((c) => c.editAccess.scenarioIds));
  if (!ids.size) return views;
  const visible = await scenarios
    .find({ _id: { $in: [...ids] }, ...visibleScenarios(userId) }, { projection: { _id: 1 } })
    .toArray();
  const allowed = new Set(visible.map((s) => s._id));
  for (const c of views) {
    c.editAccess.scenarioIds = c.editAccess.scenarioIds.filter((id) => allowed.has(id));
    // The owner still needs the real edit lock even while a seat change is committing.
    if (c.ownerId !== userId) c.editAccess.enrolled = !!c.editAccess.scenarioIds.length;
  }
  return views;
}
