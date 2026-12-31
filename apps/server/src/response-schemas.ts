import {
  arr,
  bool,
  date,
  en,
  int,
  nullable,
  num,
  obj,
  ref,
  str,
  uuid,
  type Schema,
} from "./sdk/schema.js";
import { z } from "zod";
import { moduleCardAppearance } from "./sdk/module-card.js";
import { servedTheme, themeFormat } from "./sdk/theme.js";
import { characterPatchSchema, reportSchema, qualityIds } from "./ta/domain.js";
import { profileSchema, skillSchema, cocCatalog } from "./coc7/rules.js";
import { npcInput } from "./coc7/npc.js";
import { opposedViewSchema } from "./coc7/opposed-schema.js";
import { sanityResponses } from "./coc7/sanity-schema.js";
import { experienceResponses } from "./coc7/experience-schema.js";
import { intermissionResponses } from "./coc7/intermission-schema.js";
import { mythosResponses } from "./coc7/mythos-schema.js";
import { chaseResponses } from "./coc7/chase-schema.js";
import { studioActionResponses } from "./coc7/studio-action-schema.js";
import { studioRecapView, suggestionResult, suggestionView } from "./coc7/suggestion-schema.js";
import { settings as tacticalSettings } from "./platform/tactical-model.js";
import { tacticalPolicy } from "./sdk/tactical.js";
import { boardRejections } from "./platform/table-board.js";
import { musicProviderSchema, neteaseSongIdSchema } from "./platform/music/contract.js";
import { ruleDeclarations } from "./platform/studio-adaptations.js";
const importFieldKeys = [
  "STR",
  "CON",
  "SIZ",
  "DEX",
  "APP",
  "INT",
  "POW",
  "EDU",
  "age",
  "luck",
  "hp",
  "mp",
  "san",
  "occupationId",
];
import { createInitialAbilities } from "./ta/initial-abilities.js";
const map = (s: Schema): Schema => ({ type: "object", additionalProperties: s });
const json = (s: z.ZodType): Schema => z.toJSONSchema(s, { io: "output", unrepresentable: "any" });
// Older stored NPCs and import previews may omit these newly introduced defaults.
const npcResponse = json(npcInput);
npcResponse.properties.weapons.items.required =
  npcResponse.properties.weapons.items.required.filter(
    (k: string) => !["ammo", "malfunction", "impale"].includes(k),
  );
// Catalog structure is inferred from the actual public projection, never from private rulebook indexes.
function union(schemas: Schema[]): Schema {
  const unique = [...new Map(schemas.map((s) => [JSON.stringify(s), s])).values()];
  return unique.length === 1 ? unique[0] : { anyOf: unique };
}
export function infer(value: any): Schema {
  if (value === null) return { type: "null" };
  if (Array.isArray(value)) return arr(value.length ? union(value.map(infer)) : ref("JsonValue"));
  if (typeof value === "object")
    return obj(
      Object.fromEntries(Object.entries(value).map(([k, v]) => [k, infer(v)])),
      Object.keys(value),
    );
  return {
    type:
      typeof value === "number" ? (Number.isInteger(value) ? "integer" : "number") : typeof value,
  };
}
const fields = (names: string[], schema: Schema = str) =>
  Object.fromEntries(names.map((n) => [n, schema]));
const tableVisibility = {
  ...en("public", "unlisted"),
  description:
    "Absent means public. Unlisted tables never appear in public lists and do not admit spectators. The private flag denotes a password, not visibility. Requires social.invitations-v1.",
};
const skill = json(skillSchema);
const patch = json(characterPatchSchema);
const taProperties = { ...patch.properties };
delete taProperties.version;
const contact = obj({ id: uuid, displayName: str, role: en("player", "gm") }, [
  "id",
  "displayName",
  "role",
]);
const quote = obj(fields(["id", "text", "author"]), ["id", "text", "author"]);
const rotation = obj({ intervalMs: int, transitionMs: int, effect: str }, [
  "intervalMs",
  "transitionMs",
  "effect",
]);
const initial = await createInitialAbilities();
const diceTerm: Schema = obj(
  {
    sign: { type: "integer", enum: [1, -1] },
    count: int,
    sides: int,
    keep: nullable(obj({ mode: en("highest", "lowest"), count: int }, ["mode", "count"])),
    faces: arr(int),
    kept: arr(bool),
  },
  ["sign", "count", "sides", "keep", "faces", "kept"],
);
const combatActor = obj(
  {
    ...fields(["key", "kind", "name", "side", "condition", "db", "defense"]),
    id: uuid,
    ownerId: uuid,
    ...fields(
      [
        "dex",
        "con",
        "build",
        "hp",
        "hpMax",
        "armor",
        "dodge",
        "aid",
        "medicine",
        "weapon",
        "initiative",
        "attacks",
        "used",
        "defenses",
        "wound",
        "aidWound",
        "tie",
      ],
      int,
    ),
    readyFirearm: bool,
    skipAttack: bool,
    major: bool,
    weapons: arr(ref("CombatWeapon")),
  },
  ["key", "kind", "id", "ownerId", "name", "side", "dex", "hp", "hpMax", "initiative", "condition"],
);
// Views made before contract 1.25.0 (stored copies in clients) have neither.
const channelOf = {
  scene: {
    ...nullable(obj({ id: str, name: str }, ["id", "name"])),
    description:
      "The scene of the table's tactical map whose channel it was said in. Null with faction null: the whole table. Capability tables.scene-chat-v1.",
  },
  faction: {
    ...nullable(str),
    description: "The faction of the map's tokens it was said to, instead of a scene.",
  },
};
const pawnLook = {
  ...str,
  description:
    "The pawn's look: a built-in figure (elf.png, skeleton.png), a recipe the client draws (lpc1:…, mini1:…, or pack1:agencyos-64px:… for the built-in character pack) or a PNG sheet as a data URL. docs/tactical-map.md describes them. Draw a plain token when it is absent or of a form you do not know.",
};
const responseSchemas: Record<string, Schema> = {
  SceneChannels: obj(
    {
      sceneChat: {
        ...bool,
        description: "Whether messages and rolls can be sent to a scene of this table now.",
      },
      scenes: {
        ...arr(
          obj(
            {
              id: str,
              name: str,
              players: {
                ...nullable(arr(str)),
                description:
                  "Players with a visible token there now; null for readers without the table's secrets.",
              },
            },
            ["id", "name", "players"],
          ),
        ),
        description:
          "Every scene for those who may read the table's secrets; for a player, the scenes they have a visible token in now. Also listed while sceneChat is false: what was said there before can still be read.",
      },
      factionChat: {
        ...bool,
        description:
          "Whether messages and rolls can be sent to the listed factions now: sceneChat is true and players are in at least two factions.",
      },
      factions: {
        ...arr(
          obj(
            {
              name: str,
              players: {
                ...nullable(arr(str)),
                description: "Players in it now; null for readers without the table's secrets.",
              },
            },
            ["name", "players"],
          ),
        ),
        description:
          "Every faction that has players for those who may read the table's secrets; for a player, their own. Empty while sceneChat is false.",
      },
    },
    ["sceneChat", "scenes", "factionChat", "factions"],
  ),
  DiceTerm: diceTerm,
  DiceAdjustment: obj(
    {
      id: uuid,
      actorId: str,
      purpose: str,
      faces: arr(
        obj({ term: int, index: int, from: int, to: int }, ["term", "index", "from", "to"]),
      ),
      result: nullable(obj({ from: int, to: int }, ["from", "to"])),
      createdAt: date,
    },
    ["id", "actorId", "purpose", "faces", "result", "createdAt"],
  ),
  DiceRoll: obj(
    {
      id: uuid,
      module: str,
      tableId: nullable(str),
      actorId: str,
      expression: str,
      terms: arr(ref("DiceTerm")),
      modifier: int,
      total: int,
      purpose: str,
      visibility: en("table", "hosts", "private"),
      ...channelOf,
      createdAt: date,
      adjustments: arr(ref("DiceAdjustment")),
    },
    [
      "id",
      "module",
      "tableId",
      "actorId",
      "expression",
      "terms",
      "modifier",
      "total",
      "purpose",
      "visibility",
      "scene",
      "faction",
      "createdAt",
      "adjustments",
    ],
  ),
  JsonValue: {
    description:
      "Explicit recursive JSON value for user-defined dictionaries / rule data. No executable code.",
    anyOf: [
      { type: ["string", "number", "boolean", "null"] },
      arr(ref("JsonValue")),
      map(ref("JsonValue")),
    ],
  },
  User: {
    ...contact,
    properties: { ...contact.properties, email: { type: "string", format: "email" } },
    required: ["id", "displayName", "role", "email"],
  },
  Contact: contact,
  Grant: obj(
    {
      id: str,
      userId: uuid,
      userName: str,
      module: str,
      tableId: {
        ...nullable(uuid),
        description: "The table to host; null for a grant to start one new table.",
      },
      grantedBy: uuid,
      createdAt: date,
      expiresAt: { ...nullable(date), description: "Only for unused grants to start one table." },
      revokedAt: nullable(date),
      usedTableId: {
        ...nullable(uuid),
        description: "The table the grant is used on. Set when a table grant is given.",
      },
      usedAt: nullable(date),
      tableTitle: str,
      state: {
        ...en("available", "pending", "active", "ended", "expired", "revoked"),
        description:
          "available: unused and valid; pending: used for a table whose write had an unclear outcome and which does not exist (it can start nothing else, gives no rights, and becomes active if the table turns up; it is never given back automatically); active: used on a table that exists and has not ended; ended: that table ended; expired / revoked: unused and no longer valid. Only available and active grants are in effect. Table state is read from its rules module's current state.",
      },
    },
    [
      "id",
      "userId",
      "module",
      "tableId",
      "grantedBy",
      "createdAt",
      "expiresAt",
      "revokedAt",
      "usedTableId",
      "usedAt",
      "state",
    ],
  ),
  AccountProfile: obj({ displayName: str, signature: { ...str, maxLength: 160 } }, [
    "displayName",
    "signature",
  ]),
  Me: {
    ...contact,
    properties: {
      ...contact.properties,
      email: { type: "string", format: "email" },
      signature: {
        ...str,
        maxLength: 160,
        description: "The signed-in account's personal signature.",
      },
      grants: {
        ...arr(ref("Grant")),
        description: "The caller's host grants in effect (available or active).",
      },
      canLaunch: {
        ...arr(str),
        description:
          "Modules where the caller can launch a table now, after per-module settings, platform role, hosting defaults and applicable grants.",
      },
    },
    required: ["id", "displayName", "role", "email", "grants", "canLaunch"],
  },
  Session: obj(
    {
      token: {
        type: "string",
        description: "Opaque bearer token, not a JWT. Never log or decode.",
      },
      user: ref("User"),
      expiresAt: date,
    },
    ["token", "user", "expiresAt"],
  ),
  Protocol: obj(
    {
      apiVersion: str,
      contractVersion: str,
      minimumClientContract: str,
      capabilities: arr(str),
      socketIo: obj({ path: str, protocolVersion: int, engineIoVersion: int }),
      deprecationPolicy: str,
    },
    [
      "apiVersion",
      "contractVersion",
      "minimumClientContract",
      "capabilities",
      "socketIo",
      "deprecationPolicy",
    ],
  ),
  Health: obj({ status: en("ok"), database: en("mongodb"), apiVersion: str }, [
    "status",
    "database",
    "apiVersion",
  ]),
  Catalog: infer(initial.catalog),
  CocCatalog: infer(cocCatalog),
  Quote: quote,
  QuoteCatalog: obj({ items: arr(quote), rotation }, ["items", "rotation"]),
  RandomQuote: obj({ quote, rotation }, ["quote", "rotation"]),
  Character: obj(
    {
      ...taProperties,
      id: uuid,
      ownerId: uuid,
      ownerName: str,
      version: int,
      createdAt: date,
      updatedAt: date,
      timeSpent: int,
      timeBudget: int,
      peekCount: int,
      growthEvents: arr(
        obj({
          id: str,
          kind: en("time", "reward"),
          track: en("competency", "reality", "anomaly"),
          position: int,
          struck: arr(obj({ track: str, position: int })),
          actorId: uuid,
          missionId: uuid,
          at: date,
        }),
      ),
      timeAllocationIds: arr(uuid),
      peekReads: arr(
        obj({ id: uuid, code: str, count: int, commendations: int, demerits: int, at: date }),
      ),
    },
    ["id", "ownerId", "name", "version", "qualities", "workLife"],
  ),
  QaSpend: obj({ operationId: uuid, character: ref("Character"), alreadyApplied: bool }, [
    "operationId",
    "character",
    "alreadyApplied",
  ]),
  Mission: obj(
    {
      id: uuid,
      ...fields(["code", "name", "type", "summary", "createdBy", "status"]),
      scheduledAt: date,
      capacity: int,
      participantIds: arr(uuid),
      participants: arr(obj({ id: uuid, displayName: str }, ["id", "displayName"])),
      roomId: nullable(uuid),
      createdAt: date,
      updatedAt: date,
      completedAt: date,
      finalizedAt: date,
      finalGrade: str,
      gmNotes: {
        ...str,
        description: "GM REST projection only; absent from player replies and broadcasts.",
      },
      chaos: { ...int, description: "GM REST projection only." },
      chaosAtEnd: nullable(int),
      settlement: obj({ outcome: str, reportQuality: str, finalGrade: str, looseEnds: int }),
      hostIds: {
        ...arr(uuid),
        description:
          "The mission's GM (总经理): its creator, or the grantee it was handed to. Only hosts act as GM on the mission; other platform GMs observe.",
      },
      settlementApproval: {
        ...obj(
          {
            status: en("pending", "approved"),
            submittedBy: uuid,
            submittedAt: date,
            approvedBy: uuid,
            approvedAt: date,
            plan: obj({
              outcome: str,
              reportQuality: str,
              finalGrade: str,
              looseEnds: int,
              awards: arr(
                obj({
                  playerId: uuid,
                  commendations: int,
                  demerits: int,
                  growth: ref("JsonValue"),
                }),
              ),
            }),
          },
          ["status", "submittedBy", "submittedAt", "plan"],
        ),
        description:
          "A settlement a temporary GM submitted, until it is paid. Shown to the mission's host and to platform GMs.",
      },
      settlementReview: {
        ...obj({ status: en("rejected"), note: str, reviewedBy: uuid, reviewedAt: date }, [
          "status",
          "note",
        ]),
        description:
          "The last submitted settlement a platform GM sent back, while none is pending.",
      },
    },
    ["id", "status", "participantIds", "participants", "roomId"],
  ),
  Report: obj(
    {
      ...json(reportSchema).properties,
      id: uuid,
      missionId: uuid,
      playerId: uuid,
      playerName: str,
      reviewStatus: en("submitted", "approved", "changes_requested"),
      reviewNote: str,
      submittedAt: date,
      reviewedAt: date,
    },
    ["id", "missionId", "playerId", "reviewStatus", "submittedAt"],
  ),
  Roll: obj(
    {
      dice: { ...arr(int), minItems: 6, maxItems: 6 },
      adjustedDice: arr(int),
      ...fields(["threes", "effectiveThrees", "extraThrees", "chaos", "burnout"], int),
      triscendence: bool,
      success: bool,
      purpose: en("ability", "ask_the_agency", "direct_conflict"),
      quality: nullable(en(...qualityIds)),
      ...fields([
        "label",
        "algorithm",
        "resolution",
        "abilityId",
        "abilityName",
        "abilitySourceReference",
        "abilityExtraCondition",
        "abilityExtraEffect",
      ]),
      adjustments: arr(
        obj({
          dieIndex: int,
          from: int,
          to: { const: 3, type: "integer" },
          chaosDelta: int,
          at: date,
        }),
      ),
    },
    ["dice", "purpose", "effectiveThrees", "success"],
  ),
  Message: obj(
    {
      id: str,
      roomId: uuid,
      senderId: str,
      senderName: str,
      kind: en("text", "image", "roll", "system"),
      text: str,
      mediaId: uuid,
      createdAt: date,
      roll: ref("Roll"),
    },
    ["id", "roomId", "kind", "text", "createdAt"],
  ),
  Room: obj(
    {
      id: uuid,
      mission: ref("Mission"),
      participants: arr(obj({ id: uuid, displayName: str })),
      rollCount: int,
      qaRemaining: nullable(map(int)),
      unlimitedQa: bool,
    },
    ["id", "mission", "participants", "rollCount"],
  ),
  MessagePage: obj({ items: arr(ref("Message")), cursor: nullable(str) }, ["items", "cursor"]),
  Media: obj({ id: uuid, mimeType: str, size: int, url: str }, ["id", "mimeType", "size", "url"]),
  Announcement: obj(
    {
      id: uuid,
      title: str,
      content: str,
      level: en("normal", "important"),
      author: obj({ id: uuid, displayName: str }),
      createdAt: date,
    },
    ["id", "title", "content", "level", "author", "createdAt"],
  ),
  Mail: obj(
    {
      id: uuid,
      sender: contact,
      recipients: arr(contact),
      audience: en("selected", "all"),
      subject: str,
      body: str,
      createdAt: date,
      isRead: bool,
    },
    ["id", "sender", "recipients", "audience", "subject", "createdAt", "isRead"],
  ),
  Notification: obj(
    {
      id: uuid,
      kind: en("mail", "announcement"),
      sourceId: uuid,
      title: str,
      actor: obj({ id: uuid, displayName: str }, ["id", "displayName"]),
      level: nullable(en("important", "normal")),
      createdAt: date,
    },
    ["id", "kind", "sourceId", "title", "actor", "level", "createdAt"],
  ),
  Assets: obj(
    {
      ...fields([
        "label",
        "description",
        "residence",
        "travel",
        "era",
        "currency",
        "assetDescription",
      ]),
      credit: int,
      tier: int,
      threshold: int,
      cash: nullable({ type: ["number", "string"] }),
      assets: nullable({ type: ["number", "string"] }),
      spending: nullable({ type: ["number", "string"] }),
      custom: bool,
    },
    ["credit", "tier", "era", "cash", "assets", "spending", "custom"],
  ),
  Weapon: obj(
    {
      ...fields([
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
      ]),
      slot: int,
      impale: bool,
      customized: bool,
      skillId: nullable(str),
      success: nullable(num),
      hard: nullable(int),
      extreme: nullable(int),
      skillChoices: arr(obj({ id: str, label: str, value: num })),
      invalidSkill: bool,
    },
    ["id", "name", "slot", "customized", "damage", "damageFormula", "success"],
  ),
  Profile: json(profileSchema),
  Stats: obj(fields(["STR", "CON", "SIZ", "DEX", "APP", "INT", "POW", "EDU"], int), [
    "STR",
    "CON",
    "SIZ",
    "DEX",
    "APP",
    "INT",
    "POW",
    "EDU",
  ]),
  Ammunition: map(
    obj({ key: str, rounds: int, reserve: int, jammed: bool }, ["key", "rounds", "reserve"]),
  ),
  CombatStatus: obj({ condition: en("normal", "unconscious", "dying", "dead"), major: bool }, [
    "condition",
    "major",
  ]),
  CocCharacter: obj(
    {
      ammunition: ref("Ammunition"),
      combatStatus: ref("CombatStatus"),
      id: uuid,
      ownerId: uuid,
      ownerName: str,
      profile: ref("Profile"),
      stats: ref("Stats"),
      method: en("random", "point_buy"),
      provenance: en("server_random", "manual", "xlsx_self_declared"),
      occupationDisplay: str,
      portrait: nullable(
        obj({ id: uuid, mimeType: str, size: int, updatedAt: date }, [
          "id",
          "mimeType",
          "size",
          "updatedAt",
        ]),
      ),
      importAudit: ref("ImportAudit"),
      generationRule: nullable(str),
      initialLuck: int,
      total: int,
      sourceHash: str,
      growth: map(num),
      masteredSkills: arr(str),
      version: int,
      createdAt: date,
      updatedAt: date,
      editAccess: obj({ enrolled: bool, scenarioIds: arr(uuid) }, ["enrolled", "scenarioIds"]),
      resources: obj(fields(["hp", "mp", "san", "luck"], num), ["hp", "mp", "san", "luck"]),
      derived: obj({
        hpMax: int,
        mpMax: int,
        sanMax: int,
        build: int,
        damageBonus: str,
        move: int,
      }),
      skills: arr(
        obj(
          {
            ...skill.properties,
            ...fields([
              "name",
              "nameCell",
              "baseCell",
              "specialtyCell",
              "side",
              "defaultSpecialty",
            ]),
            row: int,
            value: num,
            options: arr(obj({ name: str, base: num })),
          },
          ["id", "specialty", "base", "growth", "value"],
        ),
      ),
      budget: obj(fields(["occupation", "occupationMax", "personal", "personalMax"], num)),
      assets: ref("Assets"),
      weapons: arr(nullable(ref("Weapon"))),
      resourceHistory: arr(
        obj({
          at: date,
          actorId: uuid,
          actorName: str,
          reason: str,
          before: map(num),
          after: map(num),
        }),
      ),
    },
    [
      "id",
      "ownerId",
      "profile",
      "stats",
      "version",
      "skills",
      "resources",
      "editAccess",
      "assets",
      "weapons",
      "portrait",
    ],
  ),
  CocGrowth: obj(
    {
      mode: en("direct", "check"),
      check: {
        ...nullable(int),
        description: "The D100 of a growth check; null when added directly.",
      },
      success: bool,
      gain: int,
      before: int,
      after: int,
    },
    ["mode", "check", "success", "gain", "before", "after"],
  ),
  GenerationBatch: obj(
    {
      id: uuid,
      generationRule: str,
      sets: {
        ...arr(obj({ stats: ref("Stats"), total: int }, ["stats", "total"])),
        minItems: 5,
        maxItems: 5,
      },
      luck: int,
      expiresAt: date,
    },
    ["id", "sets", "luck", "expiresAt"],
  ),
  ImportPreview: obj(
    {
      id: uuid,
      template: str,
      sourceHash: str,
      profile: ref("Profile"),
      stats: ref("Stats"),
      luck: int,
      resources: obj(fields(["hp", "mp", "san", "luck"], num)),
      warnings: arr(str),
      missing: arr(ref("ImportField")),
      skillChecks: arr(ref("SkillCheck")),
      expiresAt: date,
    },
    ["id", "profile", "stats", "warnings"],
  ),
  ImportField: {
    ...obj(
      {
        field: en(...importFieldKeys),
        label: str,
        kind: en("integer", "occupation"),
        required: bool,
        min: int,
        max: int,
        sheetValue: str,
        hint: str,
        value: nullable({ anyOf: [int, str] }),
      },
      ["field", "label", "kind", "required", "hint", "value"],
    ),
    description:
      "A value the sheet did not provide. While value is null and required is true, the matching preview value is a placeholder (0, or age 15).",
  },
  SkillCheck: obj({ level: en("error", "notice"), code: str, message: str, skillIds: arr(str) }, [
    "level",
    "code",
    "message",
    "skillIds",
  ]),
  ImportAudit: obj(
    {
      template: str,
      filled: arr(
        obj(
          {
            field: en(...importFieldKeys),
            label: str,
            source: en("manual", "default"),
            value: str,
            sheetValue: str,
          },
          ["field", "label", "source", "value"],
        ),
      ),
      skillChecks: arr(ref("SkillCheck")),
      checkedAt: date,
    },
    ["template", "filled", "skillChecks", "checkedAt"],
  ),
  CocStatistics: obj(
    {
      ...fields(["characters", "hosted", "played", "enrolled", "active", "completed"], {
        ...int,
        minimum: 0,
      }),
      recent: {
        ...arr(
          obj(
            {
              id: uuid,
              title: str,
              era: str,
              keeperName: str,
              status: en("recruiting", "active", "completed"),
              role: en("keeper", "player"),
            },
            ["id", "title", "era", "keeperName", "status", "role"],
          ),
        ),
        maxItems: 6,
      },
    },
    ["characters", "hosted", "played", "enrolled", "active", "completed", "recent"],
  ),
  Scenario: obj(
    {
      id: uuid,
      keeperId: uuid,
      keeperName: str,
      createdBy: {
        ...uuid,
        description:
          "Who started the scenario. Older scenarios have none; their keeper started them.",
      },
      ...fields(["title", "summary", "keeperNotes", "era", "scheduledAt", "recommendation"]),
      hasScenario: {
        ...bool,
        description:
          "Only true for a bound investigation's current keeper or seated player after play started. Read GET /tables/{id}/scenario separately.",
      },
      startMode: en("scheduled", "when_full", "unscheduled", "legacy"),
      scheduledFor: nullable(date),
      capacity: int,
      pointBuy: bool,
      pointCap: nullable(int),
      status: en("recruiting", "active", "completed"),
      snapshotStatus: {
        ...en("frozen", "unavailable"),
        description:
          "Completed scenarios only: frozen investigator sheets or no historical snapshot.",
      },
      version: int,
      createdAt: date,
      updatedAt: date,
      startedAt: date,
      endedAt: date,
      visibility: tableVisibility,
      private: {
        ...bool,
        description: "Joining asks for the keeper's room password. The password is never returned.",
      },
      canStart: bool,
      participants: arr(
        obj({
          userId: uuid,
          displayName: str,
          characterId: uuid,
          characterName: str,
          copied: {
            type: "boolean",
            const: true,
            description: "An independent investigator, not the original sheet.",
          },
          currentCardVersion: int,
          review: obj({
            status: en("pending", "approved", "changes_requested"),
            cardVersion: int,
            note: str,
            reviewedAt: date,
          }),
        }),
      ),
    },
    ["id", "keeperId", "status", "participants", "version"],
  ),
  CocRoom: obj(
    {
      scenario: ref("Scenario"),
      characters: arr(ref("CocCharacter")),
      studioRecap: json(studioRecapView),
    },
    ["scenario", "characters"],
  ),
  CocOpposed: json(opposedViewSchema),
  // RouteContract wraps data itself. Reuse each shared receipt once, without the Zod envelope.
  CocSanity: json(sanityResponses["GET /coc7/scenarios/{id}/sanity"].shape.data),
  CocSanityPrompt: json(sanityResponses["POST /coc7/scenarios/{id}/sanity/prompts"].shape.data),
  CocSanityResult: json(sanityResponses["POST /coc7/scenarios/{id}/sanity/settle"].shape.data),
  CocExperience: json(experienceResponses["GET /coc7/scenarios/{id}/experience"].shape.data),
  CocIntermission: json(intermissionResponses["GET /coc7/scenarios/{id}/intermission"].shape.data),
  CocIntermissionBatch: json(
    intermissionResponses["POST /coc7/scenarios/{id}/intermission/growth"].shape.data,
  ),
  CocMythosSheet: json(mythosResponses["GET /coc7/characters/{id}/mythos"].shape.data),
  CocChase: json(chaseResponses["GET /coc7/scenarios/{id}/chase"].shape.data),
  CocChaseOptions: json(chaseResponses["GET /coc7/scenarios/{id}/chase/options"].shape.data),
  CocStudioResources: json(
    studioActionResponses["GET /coc7/scenarios/{id}/studio/resources"].shape.data,
  ),
  CocStudioNarrate: json(
    studioActionResponses["POST /coc7/scenarios/{id}/studio/narrate"].shape.data,
  ),
  CocStudioClue: json(studioActionResponses["POST /coc7/scenarios/{id}/studio/clues"].shape.data),
  CocStudioNpc: json(studioActionResponses["POST /coc7/scenarios/{id}/studio/npcs"].shape.data),
  CocStudioSuggestions: json(suggestionView),
  CocStudioDecision: json(suggestionResult),
  CocMythos: json(mythosResponses["GET /coc7/scenarios/{id}/mythos"].shape.data),
  CocMythosSecrets: json(mythosResponses["GET /coc7/scenarios/{id}/mythos/secrets"].shape.data),
  CocMythosSecret: json(mythosResponses["POST /coc7/scenarios/{id}/mythos/secrets"].shape.data),
  CocMythosReceipt: json(mythosResponses["POST /coc7/scenarios/{id}/mythos/cast"].shape.data),
  CocMythosNpcCast: json(mythosResponses["POST /coc7/scenarios/{id}/mythos/npc-cast"].shape.data),
  PercentileRoll: obj(
    {
      combatId: uuid,
      attackId: uuid,
      opposedId: uuid,
      opposedRound: int,
      pushRequest: obj(
        {
          status: en("pending", "approved", "rejected", "rolled"),
          justification: { ...str, maxLength: 500 },
          consequence: { ...str, maxLength: 500 },
          bonus: { ...int, minimum: -2, maximum: 2 },
          rejectionNote: { ...str, maxLength: 500 },
          childId: uuid,
        },
        ["status"],
      ),
      pushed: { const: true },
      pushOf: uuid,
      consequence: { ...str, maxLength: 500 },
      rolledByKeeper: bool,
      malfunction: bool,
      growthEligible: bool,
      luck: obj({ operationId: uuid, amount: int, originalValue: int }, [
        "operationId",
        "amount",
        "originalValue",
      ]),
      value: int,
      target: num,
      difficulty: en("regular", "hard", "extreme"),
      level: en("critical", "extreme", "hard", "regular", "failure", "fumble"),
      label: str,
      success: bool,
      units: int,
      tens: arr(int),
      candidates: arr(int),
      bonus: int,
      kind: str,
      key: str,
      characterId: uuid,
      characterName: str,
      npcId: { ...uuid, description: "The NPC who rolled, on a keeper's NPC check." },
      purpose: str,
    },
    ["value", "target", "success", "level"],
  ),
  CustomDice: obj(
    {
      kind: { const: "custom" },
      count: int,
      sides: int,
      results: arr(int),
      total: int,
      expression: str,
      // Only on a free roll (POST /dice/rolls): the platform record, how each die counts and the
      // constant part. `sides` is then 0 when the dice differ in size.
      diceRollId: uuid,
      terms: arr(ref("DiceTerm")),
      modifier: int,
      purpose: str,
    },
    ["kind", "count", "sides", "results", "total", "expression"],
  ),
  CombatWeapon: obj(
    {
      slot: int,
      name: str,
      skill: int,
      damage: str,
      firearm: bool,
      manualOnly: bool,
      manualReason: str,
      capacities: arr(int),
      segments: arr(str),
      rate: str,
      ranges: str,
      volleyOnly: bool,
      projectile: bool,
      impale: bool,
      capacity: int,
      rounds: int,
      reserve: int,
      malfunction: int,
      key: str,
      jammed: bool,
    },
    ["slot", "name", "skill", "damage", "firearm", "capacity", "rounds", "reserve"],
  ),
  CombatActor: combatActor,
  CombatOption: {
    ...obj(
      {
        ...combatActor.properties,
        kind: en("investigator", "npc"),
        eligible: bool,
        reason: str,
      },
      ["key", "id", "kind", "name", "eligible"],
    ),
    description:
      "An eligible member is the actor the combat would start with (keeper only); an ineligible one has only key, id, kind, name and reason.",
  },
  Combat: obj(
    {
      combatId: uuid,
      version: int,
      status: en("active", "ended"),
      mode: en("manual", "auto", "narrative"),
      scene: {
        ...obj({ id: str, name: str }, ["id", "name"]),
        description: "The scene it takes place in, when it was started in a scene channel.",
      },
      round: int,
      index: int,
      order: arr(str),
      autoPaused: bool,
      opening: obj({
        attacker: str,
        target: str,
        awareness: en("aware", "unaware"),
        advantage: en("bonus", "automatic"),
      }),
      pending: nullable(
        obj(
          {
            id: uuid,
            attacker: str,
            target: str,
            weapon: int,
            firearm: bool,
            range: en("base", "long", "extreme", "point_blank"),
            bonus: int,
            phase: en("response", "luck"),
            defense: en("dodge", "fight_back", "dive", "maneuver", "none"),
            intent: en("knockdown", "restrain", "disarm", "advantage", "custom"),
            reason: str,
            tactics: arr(en("aim", "quick_reload", "cover", "prone", "build", "melee")),
            segment: int,
            fireMode: en("rapid", "burst", "full_auto"),
            progressive: bool,
            shots: int,
            groupSize: int,
            fired: int,
            groupIndex: int,
            attackRoll: ref("PercentileRoll"),
            defenseRoll: ref("PercentileRoll"),
            attackMessageId: uuid,
            defenseMessageId: uuid,
            confirmed: arr(str),
            automatic: bool,
          },
          ["id", "attacker", "target", "phase", "confirmed"],
        ),
      ),
      actors: arr(ref("CombatActor")),
      updatedAt: date,
    },
    [
      "combatId",
      "version",
      "status",
      "mode",
      "round",
      "order",
      "index",
      "actors",
      "pending",
      "updatedAt",
    ],
  ),
  CocMessage: obj(
    {
      botPrivate: bool,
      updatedAt: date,
      retractedAt: date,
      retractedBy: uuid,
      npcId: uuid,
      characterId: uuid,
      id: uuid,
      scenarioId: uuid,
      userId: uuid,
      author: str,
      authorRole: en("gm", "player"),
      presentation: en("bubble", "narration"),
      kind: en("text", "roll", "image", "system"),
      content: str,
      createdAt: date,
      roll: { anyOf: [ref("PercentileRoll"), ref("DamageRoll"), ref("CustomDice")] },
      visibility: { type: "string", enum: ["keeper", "table"] },
      ...channelOf,
      mimeType: str,
      imageUrl: str,
    },
    ["id", "scenarioId", "kind", "content", "createdAt"],
  ),
  Whisper: obj(
    {
      updatedAt: date,
      retractedAt: date,
      retractedBy: uuid,
      id: uuid,
      scenarioId: uuid,
      senderId: uuid,
      recipientId: uuid,
      userId: uuid,
      author: str,
      recipientName: str,
      authorRole: en("gm", "player"),
      presentation: { const: "bubble" },
      channel: { const: "whisper" },
      kind: en("text", "roll", "system"),
      content: str,
      roll: { anyOf: [ref("PercentileRoll"), ref("CustomDice")] },
      createdAt: date,
    },
    ["id", "senderId", "recipientId", "channel", "kind", "content", "createdAt"],
  ),
  DamageRoll: obj(
    {
      kind: { const: "damage" },
      expression: str,
      total: int,
      details: arr(obj({ term: str, dice: arr(int) })),
      npcId: uuid,
      characterName: str,
      label: str,
      purpose: str,
      combatId: { ...uuid, description: "The combat whose attack this damage belongs to." },
    },
    ["kind", "expression", "total", "details"],
  ),
  Npc: obj(
    {
      ammunition: ref("Ammunition"),
      combatStatus: ref("CombatStatus"),
      ...npcResponse.properties,
      id: uuid,
      scenarioId: uuid,
      keeperId: uuid,
      version: int,
      createdAt: date,
      updatedAt: date,
    },
    ["id", "name", "stats", "skills", "weapons", "version"],
  ),
  NpcPreview: obj({
    draft: {
      ...npcResponse,
      properties: { ...npcResponse.properties, name: { type: "string", maxLength: 80 } },
      required: ["name", "stats", "skills", "weapons"],
    },
    warnings: arr(str),
    text: str,
    engine: str,
    available: bool,
  }),
  Music: obj(
    {
      scenarioId: uuid,
      version: int,
      tracks: arr(obj({ id: uuid, songId: str, title: str })),
      currentId: nullable(uuid),
      playing: bool,
      loop: bool,
      position: num,
      startedAt: nullable(date),
      updatedAt: date,
      serverTime: date,
      provider: str,
      providerConfigured: bool,
      sourceRevision: str,
    },
    ["version", "tracks", "playing", "position", "serverTime", "sourceRevision"],
  ),
  MusicAccount: obj({
    configured: bool,
    hasStored: bool,
    loggedIn: bool,
    expired: bool,
    reason: str,
    profile: nullable(obj({ userId: str, nickname: str, vipType: int })),
    account: nullable(obj({ userId: str, nickname: str, vipType: int })),
    updatedAt: date,
    checkedAt: date,
  }),
  MusicSource: obj({ songId: str, provider: str, url: str }, ["songId", "provider", "url"]),
  ArchivePreview: obj({
    ...fields([
      "id",
      "title",
      "category",
      "categoryLabel",
      "source",
      "visibility",
      "excerpt",
      "heading",
    ]),
    path: arr(str),
    code: nullable(str),
    recommendedAfterFirstMission: bool,
    matchedTerms: arr(str),
  }),
  Archive: obj({
    ...fields(["id", "title", "category", "categoryLabel", "source", "visibility", "markdown"]),
    path: arr(str),
    code: nullable(str),
    recommendedAfterFirstMission: bool,
    headings: arr(str),
    sourceInfo: map(ref("JsonValue")),
  }),
  Document: obj({
    code: str,
    title: str,
    sourceCommit: nullable(str),
    sourceInfo: map(ref("JsonValue")),
    sections: arr(obj({ sourceId: str, printedPages: nullable(str), markdown: str })),
    accessMode: en("peek", "authorized"),
    penalty: ref("PeekPenalty"),
  }),
  PeekPenalty: obj({ count: int, commendations: int, demerits: int, tone: str, message: str }),
  DocumentAccess: obj({
    characterId: uuid,
    version: int,
    unlockedCodes: arr(str),
    documents: arr(obj({ code: str, title: str, access: en("initial", "track", "privilege") })),
    peekableCodes: arr(str),
    peekCount: int,
    nextPeek: nullable(ref("PeekPenalty")),
    tracks: arr(
      obj({
        id: str,
        name: str,
        milestones: arr(obj({ position: int, code: str, unlocked: bool, title: str })),
      }),
    ),
  }),
};
const preview = obj({
  id: uuid,
  ...fields(["code", "name", "type", "scheduledAt", "status"]),
  capacity: int,
  participantCount: int,
  roomId: nullable(uuid),
  joined: bool,
});
const offlineSnapshot = (modules: readonly string[]) =>
  obj(
    {
      schemaVersion: { const: 1 },
      module: en(...modules),
      account: ref("User"),
      generatedAt: date,
      expiresAt: date,
      resources: arr(
        obj(
          {
            path: en(
              "/catalog",
              "/coc7/catalog",
              "/characters/me",
              "/gm/characters",
              "/missions",
              "/coc7/characters",
              "/coc7/scenarios",
            ),
            value: {
              anyOf: [
                ref("Catalog"),
                ref("CocCatalog"),
                ref("Character"),
                arr(ref("Character")),
                arr(ref("CocCharacter")),
                arr(ref("OfflineBrief")),
                { type: "null" },
              ],
            },
          },
          ["path", "value"],
        ),
      ),
      policy: obj(
        { readOnly: { const: true }, clearOnLogout: { const: true }, excluded: arr(str) },
        ["readOnly", "clearOnLogout", "excluded"],
      ),
    },
    ["schemaVersion", "module", "account", "generatedAt", "expiresAt", "resources", "policy"],
  );
const offlineBrief = obj(
  {
    id: uuid,
    ...fields([
      "code",
      "name",
      "title",
      "type",
      "summary",
      "scheduledAt",
      "status",
      "keeperId",
      "keeperName",
      "era",
      "recommendation",
    ]),
    roomId: nullable(uuid),
    startMode: en("scheduled", "when_full", "unscheduled", "legacy"),
    scheduledFor: nullable(date),
    capacity: int,
    participantCount: int,
    joined: bool,
    version: int,
    pointBuy: bool,
    pointCap: nullable(int),
    participants: arr(ref("JsonValue")),
    canStart: { const: false },
  },
  ["id", "status", "summary"],
);
const dashboard = obj(
  {
    role: en("player", "gm"),
    generatedAt: date,
    stats: obj(
      fields(
        [
          "activeMissions",
          "upcomingMissions",
          "availableMissions",
          "pendingReports",
          "reportsInReview",
          "totalMissions",
          "pendingReviews",
          "readySettlements",
          "awaitingReportsMissions",
          "pendingApprovals",
          "unreadMail",
          "pendingAnnouncements",
          "employeeCount",
        ],
        int,
      ),
    ),
    character: nullable(
      obj({
        ...fields([
          "id",
          "name",
          "codename",
          "agencyTitle",
          "agencyStanding",
          "anomaly",
          "reality",
          "competency",
          "anomalyName",
          "realityName",
          "competencyName",
        ]),
        ...fields(["commendations", "demerits", "timeRemaining", "qaCurrent", "qaMax"], int),
        needsSetup: bool,
      }),
    ),
    mail: obj({
      unreadCount: int,
      items: arr(obj({ id: uuid, subject: str, sender: contact, createdAt: date })),
    }),
    announcements: obj({
      pendingCount: int,
      items: arr(obj({ id: uuid, title: str, level: str, createdAt: date, acknowledged: bool })),
    }),
    missions: obj({ active: arr(preview), upcoming: arr(preview), available: arr(preview) }),
    tasks: obj({
      reports: arr(
        obj({
          mission: preview,
          status: en("missing", "submitted", "approved", "changes_requested"),
          reviewNote: str,
        }),
      ),
      reviews: arr(obj({ mission: preview, playerId: uuid, playerName: str, submittedAt: date })),
      settlements: arr(preview),
      approvals: {
        ...arr(preview),
        description:
          "Platform GMs: settlements temporary GMs submitted that wait for a platform GM's approval.",
      },
    }),
  },
  ["role", "generatedAt", "stats", "character", "mail", "announcements", "missions", "tasks"],
);

const required = (properties: Record<string, Schema>) => obj(properties, Object.keys(properties));
const withRuleSet = (properties: Record<string, Schema>, optional: Record<string, Schema> = {}) =>
  obj(
    {
      ...properties,
      ...optional,
      ruleSet: {
        ...str,
        pattern: "^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$",
        description:
          "Immutable rules identifier for this table or sheet kind. When declared, choose a player kind's ruleSet at table creation; player and NPC sheets must match it. Capability tables.rule-sets-v1.",
      },
    },
    Object.keys(properties),
  );

// Keep the push and HTTP summary identical. None of the public views expose a stored track.
const musicVersion = z.int().nonnegative();
const musicTitle = z.string().max(100);
const musicSchemas: Record<string, Schema> = {
  TableMusicSummary: json(
    z.strictObject({
      tableId: z.uuid(),
      module: z.string().min(1),
      version: musicVersion,
      queueVersion: musicVersion,
      currentId: z.uuid().nullable(),
      title: musicTitle.nullable(),
      playing: z.boolean(),
      loop: z.boolean(),
      position: z.number().nonnegative(),
      startedAt: z.iso.datetime().nullable(),
      serverTime: z.iso.datetime(),
      sourceRevision: z.uuid(),
    }),
  ),
  TableMusicState: {
    oneOf: [
      ref("TableMusicSummary"),
      json(z.strictObject({ unchanged: z.literal(true), version: musicVersion })),
    ],
  },
  TableMusicQueue: json(
    z.strictObject({
      queueVersion: musicVersion,
      tracks: z.array(z.strictObject({ id: z.uuid(), title: musicTitle })).max(30),
    }),
  ),
  TableMusicNetease: json(
    z.strictObject({
      name: musicTitle,
      truncated: z.boolean(),
      queueVersion: musicVersion,
      tracks: z
        .array(
          z.strictObject({
            id: neteaseSongIdSchema,
            title: musicTitle.min(1),
            artist: musicTitle,
            album: musicTitle,
            duration: z.number().positive().max(86400).nullable(),
            inQueue: z.boolean(),
          }),
        )
        .max(100),
    }),
  ),
  TableMusicReceipt: json(z.strictObject({ version: musicVersion })),
  TableMusicSource: json(
    z.strictObject({
      url: z.url().regex(/^https:\/\//),
      sourceRevision: z.uuid(),
      expiresAt: z.iso.datetime().optional(),
    }),
  ),
  TableMusicBinding: json(
    z.discriminatedUnion("bound", [
      z.strictObject({
        version: musicVersion,
        bound: z.literal(true),
        provider: musicProviderSchema,
        scope: z.literal("catalog"),
      }),
      z.strictObject({
        version: musicVersion,
        bound: z.literal(false),
        provider: z.null(),
        scope: z.null(),
      }),
    ]),
  ),
  MusicAccounts: json(
    z.strictObject({
      accounts: z.array(
        z.strictObject({
          provider: musicProviderSchema,
          status: z.enum(["unconfigured", "available", "connected", "expired", "cleanup-only"]),
          tableIds: z.array(z.uuid()),
        }),
      ),
    }),
  ),
  MusicAccountRemoved: json(z.strictObject({ removed: z.literal(true) })),
};

// The clue board of an enabled table (tables.board-v1).
const boardMeta = {
  id: uuid,
  createdBy: { ...uuid, description: "Who put it on the board; they (and hosts) may change it." },
  createdAt: date,
  updatedBy: uuid,
  updatedAt: date,
  seq: { ...int, description: "The board change that wrote it last." },
};
const boardColor = { ...str, pattern: "^#[0-9a-f]{6}$" };
const boardObject = (
  kind: string,
  description: string,
  fields: Record<string, Schema>,
  optional: Record<string, Schema> = {},
) => ({
  ...obj({ ...boardMeta, kind: en(kind), ...fields, ...optional }, [
    ...Object.keys(boardMeta),
    "kind",
    ...Object.keys(fields),
  ]),
  description,
});
const boardErase = {
  erase: {
    ...arr(
      required({
        w: { ...num, description: "The eraser's width (diameter), in world units." },
        p: {
          ...arr(num),
          description: "The eraser's path: [dx, dy] pairs from the object's (x, y).",
        },
      }),
    ),
    description:
      "Areas rubbed out of the object; absent when there are none. Each path, drawn with round ends and joins at its width, hides what lies under it, and moves with the object.",
  },
};
const boardSchemas: Record<string, Schema> = {
  BoardObject: {
    description:
      "One object on a clue board, by kind. World coordinates: x grows to the right, y downwards, everything within -1000..1000. Clients draw a kind they do not know as nothing.",
    anyOf: [
      boardObject(
        "stroke",
        "A freehand line: points are [dx, dy, pressure] triples from (x, y).",
        {
          x: num,
          y: num,
          points: { ...arr(num), description: "[dx, dy, pressure] triples; pressure 0..1." },
          pressure: {
            ...bool,
            description: "The pressures came from a pen; otherwise draw with simulated pressure.",
          },
          color: boardColor,
          width: num,
        },
        boardErase,
      ),
      boardObject(
        "rect",
        "A rectangle (a frame, or filled when fill is a colour).",
        {
          x: num,
          y: num,
          w: num,
          h: num,
          color: boardColor,
          width: num,
          fill: nullable(boardColor),
        },
        boardErase,
      ),
      boardObject(
        "arrow",
        "An arrow from (x, y) to (x + dx, y + dy).",
        {
          x: num,
          y: num,
          dx: num,
          dy: num,
          color: boardColor,
          width: num,
        },
        boardErase,
      ),
      boardObject(
        "text",
        "Text from its top left corner, wrapped at w.",
        {
          x: num,
          y: num,
          w: num,
          text: str,
          size: { ...num, description: "Font size in world units." },
          color: boardColor,
        },
        boardErase,
      ),
      boardObject("card", "A clue card pinned at the middle of its top edge (x + w / 2, y + 10).", {
        x: num,
        y: num,
        w: num,
        h: num,
        title: str,
        body: str,
        color: { ...boardColor, description: "The card's paper." },
      }),
      boardObject("link", "A red string between the pins of two clue cards.", {
        from: uuid,
        to: uuid,
        color: boardColor,
      }),
    ],
  },
  BoardChange: required({
    tableId: uuid,
    seq: {
      ...int,
      description: "The board's last change. Changes are numbered 1, 2, 3, ... per board.",
    },
    locked: { ...bool, description: "Only hosts may change the board." },
    reset: {
      ...bool,
      description:
        "objects is the whole board: drop what you hold first (a read without since, or after the board was cleared).",
    },
    objects: { ...arr(ref("BoardObject")), description: "Objects written, as they are now." },
    deleted: { ...arr(uuid), description: "Ids of objects removed." },
  }),
};
boardSchemas.BoardOpsResult = {
  ...boardSchemas.BoardChange,
  properties: {
    ...boardSchemas.BoardChange.properties,
    rejected: arr(
      required({
        index: { ...int, description: "The operation's place in ops, from 0." },
        id: uuid,
        code: en(...boardRejections),
        message: str,
      }),
    ),
  },
  required: [...boardSchemas.BoardChange.required, "rejected"],
};
boardSchemas.BoardChangeEvent = {
  ...boardSchemas.BoardChange,
  properties: { ...boardSchemas.BoardChange.properties, module: str },
  required: [...boardSchemas.BoardChange.required, "module"],
};
const tablePerson = required({ id: uuid, displayName: str });

// Character sheets a rules module declares (GET /modules: sheets) and the sheets themselves.
const labels: Schema = {
  type: "object",
  additionalProperties: str,
  description: "Texts by language tag (BCP 47); always has the template's language.",
};
const sheetSchemas: Record<string, Schema> = {
  SheetField: required({
    id: { ...str, description: "Key of the value in Sheet.values (or of a list row's column)." },
    type: {
      ...en("text", "number", "integer", "choice", "boolean", "resource", "list"),
      description:
        "text: a string (one line unless multiline, at most maxLength). number, integer: between min and max when set. choice: one of options[].value. boolean. resource: {current, max}, whole numbers, min ≤ current ≤ max, and max ≤ the field's max when set. list: rows, each {id, ...one value per item column}, at most maxItems. An unknown type: show the field as unknown and do not edit it.",
    },
    label: labels,
    hint: nullable(labels),
    computed: {
      ...bool,
      description: "The module computes the value from the stored ones; never editable.",
    },
    see: {
      ...en("table", "owner", "hosts"),
      description:
        "Who reads it: table (the owner and everyone who may read a table the sheet is at), owner (the owner and those who may read such a table's secrets), hosts (only those). Sheet.values carries only what the reader sees.",
    },
    edit: {
      ...en("owner", "host", "both", "none"),
      description:
        "Who changes it through PATCH /sheets/{id}: the owner, a host of a table the sheet is at, both, or none (the module only). Sheet.editable says what the reader may change now. For list columns and action params it repeats the list's (params: both).",
    },
    min: nullable(num),
    max: nullable(num),
    maxLength: nullable(int),
    multiline: bool,
    options: nullable(arr(required({ value: str, label: labels }))),
    maxItems: nullable(int),
    item: { ...nullable(arr(ref("SheetField"))), description: "A list's columns." },
    default: {
      ...ref("JsonValue"),
      description: "The value a new sheet (or an action's form) starts with; null for computed.",
    },
  }),
  SheetAction: required({
    id: str,
    label: labels,
    hint: nullable(labels),
    run: {
      ...en("owner", "host", "both"),
      description: "Who runs it: the sheet's owner seated at the table, a host there, or both.",
    },
    activeOnly: { ...bool, description: "Only once the table has started." },
    group: { ...nullable(str), description: "Shown beside this group." },
    list: { ...nullable(str), description: "Runs on one row of this list field (item)." },
    params: { ...arr(ref("SheetField")), description: "Asked for before it runs." },
  }),
  SheetKind: withRuleSet(
    {
      id: str,
      label: labels,
      hint: nullable(labels),
      seat: {
        ...en("required", "optional", "none"),
        description:
          "Whether a player brings this kind of sheet (POST /tables/{id}/join sheetId): required, optional, or never. At most one player kind per table; match ruleSet when present.",
      },
      hostSeat: {
        ...bool,
        description:
          "Whether a host may seat their own sheets of this kind at a table they host (POST /tables/{id}/sheets), as NPCs (Table.npcs). Capability sheets.npc-seats-v1.",
      },
      limit: { ...int, description: "Sheets of this kind one account may have." },
      groups: arr(
        required({
          id: str,
          label: labels,
          hint: nullable(labels),
          fields: arr(ref("SheetField")),
        }),
      ),
      actions: arr(ref("SheetAction")),
    },
    {
      creation: {
        ...required({
          fields: arr(str),
          presets: arr(required({ label: labels, values: map({ anyOf: [str, num, bool] }) })),
        }),
        description:
          "Optional creation form (sheets.creation-v1). Presets provide suggestions for public owner-editable scalar fields, not authorization. Send final values in POST /sheets.",
      },
    },
  ),
  SheetTemplate: required({
    format: {
      ...int,
      description:
        "The declaration format. This contract describes format 1; a client refuses to draw a format it does not know.",
    },
    language: { ...str, description: "The language every label has (BCP 47)." },
    kinds: arr(ref("SheetKind")),
  }),
  Sheet: required({
    id: uuid,
    module: str,
    kind: str,
    name: str,
    owner: tablePerson,
    version: { ...int, description: "Grows with every change (PATCH version)." },
    createdAt: date,
    updatedAt: date,
    access: {
      ...required({ owner: bool, host: bool, secrets: bool }),
      description:
        "How the reader relates to the sheet: its owner; a host of a table it is at; may read the secrets of such a table.",
    },
    values: {
      type: "object",
      additionalProperties: ref("JsonValue"),
      description:
        "The values the reader may see, stored and computed, by field id; a field missing here is not shown. Every value fits its field (SheetField).",
    },
    editable: {
      ...arr(str),
      description: "Stored fields the reader may change now; the name only when access.owner.",
    },
    tables: {
      ...arr(
        required({
          id: uuid,
          title: str,
          status: en("recruiting", "active"),
          seat: {
            ...en("player", "npc"),
            description:
              "How the sheet is seated there: brought by its owner as a player (Table.players), or seated by its owner as a host (Table.npcs).",
          },
          actions: {
            ...arr(str),
            description: "The actions the reader may run at this table now.",
          },
        }),
      ),
      description:
        "The generic tables (not ended) the sheet is at; empty for a sheet kept when a table ended.",
    },
    snapshot: {
      ...nullable(required({ tableId: uuid, takenAt: date })),
      description:
        "Null for a live sheet. For a sheet kept when a table ended (GET /tables/{id}/sheets of an ended table): the table, and when it was kept. Such a sheet is read-only (editable and tables empty) and never changes. Capability sheets.snapshots-v1.",
    },
  }),
  SheetActionResult: required({
    rolls: { ...arr(ref("DiceRoll")), description: "The rolls the action made, in order." },
    messages: {
      ...arr(ref("TableMessage")),
      description: "The system messages the action posted, in order.",
    },
  }),
};

const rulesModuleFields = {
  id: {
    ...nullable(str),
    description: "Null only for an installed module that could not be loaded.",
  },
  name: nullable(str),
  version: nullable(str),
  sdk: { ...nullable(str), description: "The SDK version the module was written against." },
  bundled: {
    ...bool,
    description: "Shipped with the server; false for modules the deployer installed.",
  },
  state: {
    ...en("running", "failed", "refused"),
    description:
      "running: serving. failed: it did not start; its routes answer 503. refused: an installed module the server did not load; see reason.",
  },
  reason: nullable(
    required({
      code: en(
        "MODULE_START_FAILED",
        "MODULE_LOAD_FAILED",
        "MODULE_INVALID",
        "MODULE_SDK_UNSUPPORTED",
        "MODULE_CONFLICT",
      ),
      message: str,
    }),
  ),
  capabilities: arr(str),
  tables: required({
    generic: {
      ...bool,
      description: "The platform runs the module's tables: use /tables and the generic table UI.",
    },
    features: {
      ...required({
        chat: bool,
        rulebooks: bool,
        board: bool,
        autoCombat: bool,
        tacticalMap: bool,
        sceneChat: bool,
        music: bool,
      }),
      description:
        "Resolved platform switches (tables.features-v1). Check state=running first. autoCombat is the SDK NPC driver; commands use the module's own API. tacticalMap is opt-in. sceneChat: tables of this module can turn on scene chat (a channel for each scene, and for each faction when players are in several) in their map settings. music is opt-in even for generic tables and requires the capability tables.music-v1.",
    },
    kind: { ...nullable(str), description: "What a generic table is called in this module." },
    chat: {
      ...bool,
      description: "Its tables have the platform's chat and roll log; independent of table flow.",
    },
    rulebooks: {
      ...bool,
      description:
        "Its tables have the platform's rulebooks (GET /tables/{id}/rulebooks); independent of table flow. Requires capability tables.rulebooks-v1; absent on older servers.",
    },
    rulebooksKept: {
      ...bool,
      description:
        "Its tables keep their rulebooks on the server after they end (a deployment setting); otherwise the server removes them at the end. Requires capability tables.rulebooks-v1; absent on older servers.",
    },
    board: {
      ...bool,
      description:
        "Its tables have the platform's clue board (GET /tables/{id}/board); independent of table flow. Requires capability tables.board-v1; absent on older servers.",
    },
    spectators: {
      ...bool,
      description: "Platform GMs who neither host nor play may join its tables' push channels.",
    },
    openHosting: obj({ supported: bool, enabled: bool, policy: en("peers", "gm") }, [
      "supported",
      "enabled",
    ]),
  }),
  dice: required({ freeRolls: bool }),
  offline: { ...bool, description: "GET /offline/snapshot?module={id} is available." },
  entry: required({
    api: { ...nullable(str), description: "The module's own routes, under /api/v1." },
    web: {
      ...nullable(str),
      description: "The module's own page in the official Web client, if it has one.",
    },
  }),
  sheets: {
    ...nullable(ref("SheetTemplate")),
    description:
      "The character sheets the module declares, for the generic sheet renderer; null when it declares none. Requires capability sheets.v1.",
  },
};

// The rules modules of a server (GET /modules), and the platform's generic tables and chat.
const platformTableSchemas: Record<string, Schema> = {
  ChapterMaps: required({
    progress: int,
    version: int,
    revision: int,
    active: str,
    running: int,
    choices: arr(
      required({
        resourceId: nullable(str),
        name: str,
        mode: en("new", "restore", "active"),
        paused: int,
        slots: arr(required({ id: str, name: str })),
      }),
    ),
    cards: arr(required({ id: str, name: str })),
  }),
  RulesModule: obj(
    {
      ...rulesModuleFields,
      studio: {
        ...obj({ launch: en("generic", "module"), rules: json(ruleDeclarations) }, ["launch"]),
        description:
          "Running studio adapter. Only generic launches use POST /tables. Optional rules describe fields for this module and exact editions (tables.scenario-rules-v1).",
      },
      card: {
        ...ref("ModuleCardAppearance"),
        description: "Optional appearance for a running module's directory card.",
      },
    },
    Object.keys(rulesModuleFields),
  ),
  ModuleCardAppearance: {
    ...json(moduleCardAppearance),
    description:
      "Optional card material, #RRGGBB accent and public HTTPS or /module-cards/ image URLs.",
  },
  Theme: {
    ...json(servedTheme),
    description:
      "A platform theme: the home page (home), the module hall (hall) or both. Files are URLs on this server. Requires capability themes.v1.",
  },
  ThemeList: required({
    format: {
      ...int,
      description: `The theme manifest format this server reads; ${themeFormat} so far.`,
    },
    default: { ...str, description: "The id of the theme shown until a user picks one." },
    themes: arr(ref("Theme")),
  }),
  ModuleList: required({
    sdk: { ...str, description: "The module SDK version this server runs." },
    modules: arr(ref("RulesModule")),
    npcLinePresets: arr(
      required({
        name: str,
        lines: required({ opening: str, halfHp: str, down: str, heal: str, attack: str }),
      }),
    ),
  }),
  Table: withRuleSet(
    {
      id: uuid,
      module: str,
      kind: str,
      title: str,
      summary: str,
      status: en("recruiting", "active", "ended"),
      private: { ...bool, description: "Joining needs the table's password." },
      hasScenario: {
        ...bool,
        description: "This caller can read the current chapter at GET /tables/{id}/scenario.",
      },
      hosts: arr(tablePerson),
      players: arr(
        required({
          id: uuid,
          displayName: str,
          sheetId: {
            ...nullable(uuid),
            description: "The sheet the player brought to the table (GET /sheets/{id}), if any.",
          },
        }),
      ),
      npcs: {
        ...arr(
          required({
            sheetId: { ...uuid, description: "The sheet (GET /sheets/{id})." },
            owner: { ...tablePerson, description: "The host who seated it, whose sheet it is." },
          }),
        ),
        description:
          "Sheets hosts seated at the table as NPCs (POST /tables/{id}/sheets), in the order seated; kept as they were when the table ended. Capability sheets.npc-seats-v1.",
      },
      createdBy: uuid,
      createdAt: date,
      startedAt: nullable(date),
      endedAt: nullable(date),
      version: int,
      access: {
        ...required({ host: bool, member: bool, played: bool, secrets: bool, viewer: bool }),
        description:
          "How the caller relates to the table: host; member (plays now); played (now or before, also after leaving); secrets (may read host-only material: hosts, and on public tables platform GMs who never played here); viewer (may read its chat and roll log: hosts, players, platform GMs observing public tables).",
      },
    },
    {
      visibility: tableVisibility,
      allowMulticlass: {
        ...bool,
        description:
          "Whether player and NPC sheets can have secondary classes. Only for modules declaring <id>.multiclass-v1; absent means off.",
      },
    },
  ),
  TableMessage: required({
    botPrivate: bool,
    id: uuid,
    tableId: uuid,
    kind: {
      ...en("text", "system", "roll"),
      description: "text: a host or player; system: the table's rules module; roll: a dice roll.",
    },
    authorId: { ...nullable(str), description: "Null for a system message; the roller of a roll." },
    authorName: nullable(str),
    text: { ...nullable(str), description: "Null for a roll." },
    roll: { ...nullable(ref("DiceRoll")), description: "The roll, for kind roll." },
    ...channelOf,
    createdAt: date,
  }),
  TokenItem: obj(
    {
      id: uuid,
      kind: {
        ...en("generated", "uploaded"),
        description:
          "generated: a character generator recipe, drawn by the client; uploaded: a PNG sprite sheet.",
      },
      name: str,
      style: {
        ...en("lpc", "mini", "png"),
        description:
          "lpc: LPC generator (64 px frames); mini: chibi generator (32 px); png: uploaded sheet.",
      },
      frame: { ...int, description: "Pixels per frame: 32 or 64." },
      recipe: {
        ...str,
        description:
          "A generated token's recipe (lpc1:… or mini1:…), the same value POST /tables/{id}/tactical design accepts as sprite.",
      },
      imageUrl: {
        ...str,
        description:
          "An uploaded token's PNG on this server (/api/v1/tokens/{tokenId}/image?v={sha256}); its response is immutable.",
      },
      sha256: { ...str, description: "Lowercase hex SHA-256 of an uploaded token's PNG." },
      size: { ...int, description: "Bytes of an uploaded token's PNG." },
      version: { ...int, description: "Grows with every change of name or sprite." },
      createdAt: date,
      updatedAt: date,
    },
    ["id", "kind", "name", "style", "frame", "version", "createdAt", "updatedAt"],
  ),
  TokenLibrary: required({
    items: arr(ref("TokenItem")),
    counts: required({ generated: int, uploaded: int }),
    limits: required({ generated: int, uploaded: int, pngBytes: int, name: int }),
  }),
  Rulebook: required({
    id: uuid,
    tableId: uuid,
    kind: {
      ...en("pdf", "markdown"),
      description: "pdf: an uploaded PDF; markdown: a Markdown document written by a host.",
    },
    title: str,
    size: { ...int, description: "Bytes of the content (the PDF, or the Markdown as UTF-8)." },
    sha256: {
      ...str,
      description:
        "Lowercase hex SHA-256 of the content. Keep downloaded content under it; a new value means the content changed.",
    },
    version: { ...int, description: "Grows with every change of title or content." },
    contentUrl: {
      ...str,
      description:
        "Path of this version's content on this server (/api/v1/tables/{id}/rulebooks/{rulebookId}/content?v={sha256}); its response is immutable.",
    },
    createdBy: uuid,
    createdAt: date,
    updatedBy: uuid,
    updatedAt: date,
  }),
  TacticalView: obj(
    {
      version: int,
      round: int,
      turnId: str,
      settings: json(tacticalSettings),
      policy: json(tacticalPolicy),
      supports: obj({ sceneChat: bool }, ["sceneChat"]),
      movementLocked: bool,
      order: arr(str),
      cards: arr(
        obj(
          {
            id: str,
            name: str,
            owner: str,
            vision: num,
            movement: num,
            equipment: arr(str),
            down: bool,
            bars: arr(
              obj({
                name: str,
                current: num,
                max: num,
                see: str,
                color: str,
                field: str,
                resource: bool,
              }),
            ),
          },
          ["id", "name"],
        ),
      ),
      designs: arr(
        obj(
          {
            id: str,
            sprite: pawnLook,
            lamp: obj({ range: int, angle: int, name: str }),
            approved: bool,
            fromInventory: bool,
            on: bool,
          },
          ["id"],
        ),
      ),
      scenes: arr(
        obj(
          {
            id: str,
            name: str,
            width: int,
            height: int,
            ground: arr(int),
            rugs: arr(int),
            objects: arr(int),
            props: arr(int),
            blocked: arr(int),
            opaque: arr(int),
            fog: arr(int),
            pictures: map(str),
            underlay: arr(int),
            secrets: arr(int),
            privateItems: arr(obj({ i: int, users: arr(str) })),
            spawns: arr(obj({ x: int, y: int, group: str })),
            portals: arr(
              obj({
                x: int,
                y: int,
                target: str,
                name: str,
                kind: str,
                to: obj({ x: int, y: int }),
              }),
            ),
            lights: arr(obj({ x: int, y: int, range: int, angle: num, facing: int, on: bool })),
            marks: arr(
              obj({
                id: str,
                author: str,
                scene: str,
                x: int,
                y: int,
                text: str,
                kind: str,
                to: obj({ x: int, y: int }),
              }),
            ),
            weather: str,
            effect: str,
            effectId: str,
            effectDurationMs: int,
            pawns: arr(
              obj(
                {
                  id: str,
                  name: str,
                  x: int,
                  y: int,
                  portrait: int,
                  player: bool,
                  locked: bool,
                  hidden: bool,
                  down: bool,
                  controls: bool,
                  remaining: num,
                  vision: num,
                  move: num,
                  sprite: pawnLook,
                  facing: int,
                  from: obj({ x: int, y: int }),
                  moveSpeed: num,
                  jumpId: str,
                  range: arr(int),
                  icon: str,
                  portal: bool,
                  offset: obj({ x: num, y: num }),
                  controller: str,
                  owner: str,
                  held: bool,
                  override: bool,
                  faction: str,
                  canSwitch: bool,
                  on: bool,
                  lamp: obj({ name: str, range: int, angle: int }),
                  bars: arr(
                    obj({
                      name: str,
                      current: num,
                      max: num,
                      see: str,
                      color: str,
                      field: str,
                      resource: bool,
                    }),
                  ),
                },
                ["id", "x", "y", "name", "player", "locked", "hidden"],
              ),
            ),
          },
          [
            "id",
            "name",
            "width",
            "height",
            "ground",
            "rugs",
            "objects",
            "props",
            "blocked",
            "fog",
            "pawns",
            "marks",
          ],
        ),
      ),
    },
    ["version", "round", "settings", "policy", "cards", "designs", "scenes"],
  ),
  TacticalEventHostRun: obj(
    {
      eventId: str,
      triggerId: str,
      triggerType: en("manual", "teleport", "enter_scene", "enter_zone", "round"),
      triggeredAt: date,
      status: en("running", "paused", "completed"),
      cursor: int,
      plan: arr(str),
      branchDecisions: map(str),
      stepStatus: map(en("done", "skipped")),
      skipPresentation: bool,
      waitUntil: date,
    },
    [
      "eventId",
      "triggerId",
      "triggerType",
      "triggeredAt",
      "status",
      "cursor",
      "plan",
      "branchDecisions",
      "stepStatus",
    ],
  ),
  TacticalEventVisibleStep: obj(
    { id: str, kind: { const: "presentation" }, text: str, status: en("done", "skipped") },
    ["id", "kind", "text", "status"],
  ),
  TacticalEventVisibleRun: obj(
    {
      id: str,
      title: str,
      triggeredAt: date,
      status: en("running", "paused", "completed"),
      steps: arr(ref("TacticalEventVisibleStep")),
      currentStep: obj({ id: str, text: str }, ["id", "text"]),
    },
    ["id", "title", "triggeredAt", "status", "steps"],
  ),
  TacticalEvents: obj(
    {
      revision: int,
      definitions: arr(ref("JsonValue")),
      variables: obj(
        {
          definitions: arr(ref("JsonValue")),
          globalValues: map({ anyOf: [str, num, bool] }),
          sceneValues: map(map({ anyOf: [str, num, bool] })),
          utcOffsetMinutes: int,
        },
        ["definitions", "globalValues", "sceneValues", "utcOffsetMinutes"],
      ),
      runs: arr({ anyOf: [ref("TacticalEventHostRun"), ref("TacticalEventVisibleRun")] }),
    },
    ["revision", "runs"],
  ),
  TacticalVariables: obj(
    {
      revision: int,
      utcOffsetMinutes: int,
      variables: arr(ref("JsonValue")),
      globalValues: map({ anyOf: [str, num, bool] }),
      sceneValues: map(map({ anyOf: [str, num, bool] })),
      builtins: obj({ round: int, current_time: str }, ["round", "current_time"]),
    },
    ["revision", "utcOffsetMinutes", "variables", "globalValues", "sceneValues", "builtins"],
  ),
  TacticalEventPreview: obj(
    { preview: { const: true }, tactical: ref("TacticalView"), events: ref("TacticalEvents") },
    ["preview", "tactical", "events"],
  ),
  ...boardSchemas,
  ...musicSchemas,
  ...sheetSchemas,
};

/**
 * The named response schemas, for a server where `offlineModules` are the modules offering an
 * offline snapshot.
 */
export const responseSchemasFor = (offlineModules: readonly string[]): Record<string, Schema> => ({
  ...responseSchemas,
  OfflineSnapshot: offlineSnapshot(offlineModules),
  OfflineBrief: offlineBrief,
  Dashboard: dashboard,
  ...platformTableSchemas,
});
