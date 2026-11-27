// Offline card fields are reviewed independently of the online views and response schemas.
// Named objects and the values of user-defined dictionaries both need an explicit projection.
interface Fields {
  [name: string]: Rule;
}

type Rule = true | Fields | ((value: unknown) => unknown);

const fields = (...names: string[]): Fields =>
  Object.fromEntries(names.map((name) => [name, true]));

function project(value: unknown, rule: Rule): unknown {
  if (typeof rule === "function") return rule(value);
  if (Array.isArray(value)) return value.map((item) => project(item, rule));
  if (value === null || typeof value !== "object" || value instanceof Date) return value;
  if (rule === true) return undefined;

  return Object.fromEntries(
    Object.entries(rule)
      .filter(([key]) => Object.hasOwn(value, key))
      .map(([key, child]) => [key, project((value as Record<string, unknown>)[key], child)])
      .filter(([, item]) => item !== undefined),
  );
}

function dictionary(rule: true | Fields) {
  return (value: unknown) => {
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value)
        .map(([key, item]) => [key, project(item, rule)])
        .filter(([, item]) => item !== undefined),
    );
  };
}

const taCard: Fields = {
  ...fields(
    "id",
    "ownerId",
    "ownerName",
    "name",
    "codename",
    "pronouns",
    "agencyTitle",
    "agencyStanding",
    "mvpCount",
    "probationCount",
    "anomaly",
    "reality",
    "competency",
    "portraitMediaId",
    "appearance",
    "notes",
    "realityTrigger",
    "burnoutRelease",
    "primeDirective",
    "sanctionedBehaviors",
    "commendations",
    "demerits",
    "additionalBurnout",
    "unlockedCodes",
    "version",
    "createdAt",
    "updatedAt",
    "timeSpent",
    "timeBudget",
    "timeAllocationIds",
    "peekCount",
  ),
  qualities: dictionary(fields("current", "max")),
  abilities: {
    ...fields(
      "id",
      "name",
      "trigger",
      "quality",
      "onSuccess",
      "onFailure",
      "extraCondition",
      "extraEffect",
      "sourceReference",
      "practiced",
      "question",
    ),
    answers: fields("text", "code", "progress", "capacity"),
  },
  requisitions: fields("id", "name", "effect", "uses", "maxUses", "code"),
  relationships: fields(
    "id",
    "name",
    "playedBy",
    "description",
    "connection",
    "networked",
    "bonus",
    "active",
  ),
  customTracks: fields("id", "name", "capacity", "value"),
  customCounters: fields("id", "name", "max", "value"),
  workLife: fields("competency", "reality", "anomaly"),
  onboarding: dictionary(true),
  growthEvents: {
    ...fields("id", "kind", "track", "position", "actorId", "missionId", "at"),
    struck: fields("track", "position"),
  },
  peekReads: fields("id", "code", "count", "commendations", "demerits", "at"),
};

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

export const offlineTaCard = (card: unknown) => project(card, taCard);
export const offlineCocCard = (card: unknown) => project(card, cocCard);
