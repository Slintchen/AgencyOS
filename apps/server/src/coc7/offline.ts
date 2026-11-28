// Fields of a CoC7 card that an offline snapshot carries. Reviewed on their own, apart from the
// online views and response schemas.
import { dictionary, fields, project, type Fields } from "../sdk/index.js";

const skill = fields("id", "specialty", "occupation", "personal", "growth", "base", "name");
const resources = fields("hp", "mp", "san", "luck");
const weaponProperties = fields(
  "skill",
  "damage",
  "range",
  "attacks",
  "ammo",
  "malfunction",
  "impale",
);
const cocCard: Fields = {
  ...fields(
    "id",
    "ownerId",
    "ownerName",
    "method",
    "provenance",
    "occupationDisplay",
    "generationRule",
    "initialLuck",
    "total",
    "sourceHash",
    "masteredSkills",
    "version",
    "createdAt",
    "updatedAt",
  ),
  // Only the reference: the picture itself is not part of a snapshot.
  portrait: fields("id", "mimeType", "size", "updatedAt"),
  profile: {
    ...fields(
      "name",
      "age",
      "gender",
      "era",
      "residence",
      "birthplace",
      "occupationId",
      "occupationTitle",
      "occupationSkills",
      "occupationTemplateVersion",
      "backstory",
      "possessions",
    ),
    skills: skill,
    backpack: {
      items: fields("name", "quantity", "icon"),
      weapons: { ...fields("typeId", "name", "skillId"), custom: weaponProperties },
    },
    background: { story: true, rows: fields("key", "value", "marked") },
    wealth: {
      ...fields("era", "currency", "description"),
      customTiers: fields("cash", "assets", "spending"),
    },
  },
  stats: fields("STR", "CON", "SIZ", "DEX", "APP", "INT", "POW", "EDU"),
  resources,
  resourceHistory: {
    ...fields("at", "actorId", "actorName", "reason"),
    before: resources,
    after: resources,
  },
  growth: dictionary(true),
  ammunition: dictionary(fields("key", "rounds", "reserve", "jammed")),
  combatStatus: fields("condition", "major"),
  editAccess: fields("enrolled", "scenarioIds"),
  derived: fields("hpMax", "mpMax", "sanMax", "build", "damageBonus", "move"),
  skills: {
    ...skill,
    ...fields("nameCell", "baseCell", "specialtyCell", "side", "defaultSpecialty", "row", "value"),
    options: fields("name", "base"),
  },
  budget: fields("occupation", "occupationMax", "personal", "personalMax"),
  assets: fields(
    "credit",
    "tier",
    "threshold",
    "label",
    "description",
    "residence",
    "travel",
    "era",
    "currency",
    "cash",
    "assets",
    "spending",
    "assetDescription",
    "custom",
  ),
  weapons: {
    ...weaponProperties,
    ...fields(
      "id",
      "type",
      "eras",
      "price",
      "source",
      "slot",
      "customized",
      "name",
      "skillId",
      "success",
      "hard",
      "extreme",
      "damageFormula",
      "invalidSkill",
    ),
    skillChoices: fields("id", "label", "value"),
  },
  importAudit: {
    template: true,
    checkedAt: true,
    filled: fields("field", "label", "source", "value", "sheetValue"),
    skillChecks: fields("level", "code", "message", "skillIds"),
  },
};

export const offlineCocCard = (card: unknown) => project(card, cocCard);
