export type Stats = Record<string, number>;
export type Skill = {
  id: string;
  name?: string;
  specialty: string;
  occupation: number;
  personal: number;
  growth: number;
  base?: number;
  value?: number;
};
export type CustomWeaponStats = {
  skill: string;
  damage: string;
  range: string;
  attacks: string;
  ammo: string;
  malfunction: string;
  impale: boolean;
};
export type WeaponSlot = {
  typeId: string;
  name: string;
  skillId?: string;
  custom?: CustomWeaponStats;
};
export type Profile = {
  name: string;
  age: number;
  gender: string;
  era: string;
  residence: string;
  birthplace: string;
  occupationId: string;
  /** The investigator's own occupation (职业名称); shown before the template name. */
  occupationTitle?: string;
  occupationTemplateVersion?: string;
  occupationSkills: string[];
  skills: Skill[];
  backstory: string;
  possessions: string;
  backpack: {
    items: ({ name: string; quantity: number; icon: string } | null)[];
    weapons: (WeaponSlot | null)[];
  };
  background: {
    rows: { key: string; value: string; marked: boolean }[];
    story: string;
  };
  wealth: {
    era: "auto" | "1920s" | "modern" | "custom";
    currency: string;
    description: string;
    customTiers: { cash: string; assets: string; spending: string }[];
  };
};
export type SkillCheck = {
  level: "error" | "notice";
  code: string;
  message: string;
  skillIds: string[];
};
export type ImportField = {
  field: string;
  label: string;
  kind: "integer" | "occupation";
  required: boolean;
  min?: number;
  max?: number;
  sheetValue?: string;
  hint: string;
  value: number | string | null;
};
export type ImportPreview = {
  id: string;
  template?: string;
  profile: Profile;
  stats: Stats;
  luck: number;
  resources: { hp: number; mp: number; san: number; luck: number };
  warnings: string[];
  missing?: ImportField[];
  skillChecks?: SkillCheck[];
};
export type ImportAudit = {
  template: string;
  filled: {
    field: string;
    label: string;
    source: "manual" | "default";
    value: string;
    sheetValue?: string;
  }[];
  skillChecks: SkillCheck[];
  checkedAt: string;
};
export type CombatStatus = {
  condition: "normal" | "unconscious" | "dying" | "dead";
  major: boolean;
};
export type Card = {
  id: string;
  ownerId: string;
  ownerName: string;
  profile: Profile;
  stats: Stats;
  method: "random" | "point_buy";
  provenance: "server_random" | "manual" | "xlsx_self_declared";
  total: number;
  initialLuck: number;
  generationRule?: string | null;
  growth?: Record<string, number>;
  masteredSkills?: string[];
  /** Absent from servers older than contract 1.5.0. */
  portrait?: { id: string; mimeType: string; size: number; updatedAt: string } | null;
  importAudit?: ImportAudit;
  /** 职业名称, or the occupation template's name when that is empty (server-computed). */
  occupationDisplay?: string;
  assets: Assets;
  weapons: (EquippedWeapon | null)[];
  version: number;
  editAccess?: { enrolled: boolean; scenarioIds: string[] };
  resources: { hp: number; mp: number; san: number; luck: number };
  combatStatus?: CombatStatus;
  derived: {
    hpMax: number;
    mpMax: number;
    sanMax: number;
    build: number;
    damageBonus: string;
    move: number;
  };
  skills: (Skill & { name: string; value: number })[];
  budget: {
    occupation: number;
    occupationMax: number;
    personal: number;
    personalMax: number;
  };
};
export type Scenario = {
  id: string;
  keeperId: string;
  keeperName: string;
  title: string;
  summary: string;
  keeperNotes?: string;
  era: string;
  scheduledAt: string;
  startMode?: "scheduled" | "when_full" | "unscheduled" | "legacy";
  scheduledFor?: string | null;
  /** Older investigations are listed publicly, even when password protected. */
  visibility?: "public" | "unlisted";
  /** Joining asks for the keeper's room password. */
  private?: boolean;
  /** The server has verified both the binding and this viewer's right to read it. */
  hasScenario?: boolean;
  canStart?: boolean;
  capacity: number;
  pointBuy: boolean;
  pointCap: number | null;
  recommendation: string;
  status: "recruiting" | "active" | "completed";
  snapshotStatus?: "frozen" | "unavailable";
  participants: {
    userId: string;
    displayName: string;
    characterId: string;
    characterName: string;
    copied?: true;
    currentCardVersion?: number;
    review?: {
      status: "pending" | "approved" | "changes_requested";
      cardVersion?: number;
      note?: string;
      reviewedAt?: string;
    };
  }[];
  version: number;
};
export type Catalog = {
  weaponTypes: WeaponType[];
  backgroundRows: { key: string; label: string }[];
  lifestyles: { threshold: number; label: string }[];
  statNames: Record<string, string>;
  statKeys: string[];
  /** Sheet descriptions per attribute range; absent on servers before contract 1.3.0. */
  statDescriptions?: {
    beyondHumanAbove: number;
    beyondHumanTemplate: string;
    bands: Record<string, { anchor: number; max: number; text: string }[]>;
  };
  occupations: {
    id: string;
    name: string;
    credit: string;
    formula: string;
    factor: number;
    secondary: string[];
    skills: string;
    /** Extended occupations (序号 116+): the supplement or list they come from. */
    book?: string;
    /** The source sheet says the Keeper must approve this occupation. */
    kpConsent?: boolean;
    template: OccupationTemplate;
  }[];
  skills: {
    id: string;
    name: string;
    base: number | string;
    specialty: boolean;
    options?: { name: string; base: number }[];
    defaultSpecialty?: string;
  }[];
  rules: Record<string, string | number>;
};
export type OccupationTemplate = {
  version: string;
  fixed: {
    id: string;
    label: string;
    specialty?: string;
    specialties?: string[];
    flexible?: boolean;
  }[];
  choices: {
    key: string;
    label: string;
    count: number;
    options: {
      id: string;
      label: string;
      specialty?: string;
      specialties?: string[];
      flexible?: boolean;
    }[];
  }[];
  free: number;
  source: string;
  note?: string;
};
export type WeaponType = {
  id: string;
  type: string;
  skill: string;
  damage: string;
  range: string;
  impale: boolean;
  attacks: string;
  ammo: string;
  malfunction: string;
  eras: string;
  price: string;
};
export type EquippedWeapon = WeaponType & {
  customized: boolean;
  slot: number;
  name: string;
  skillId: string | null;
  success: number | null;
  hard: number | null;
  extreme: number | null;
  damageFormula: string;
  skillChoices: { id: string; label: string; value: number }[];
};
export type Assets = {
  credit: number;
  label: string;
  description: string;
  residence: string;
  travel: string;
  era: string;
  currency: string;
  cash: number | string | null;
  assets: number | string | null;
  spending: number | string | null;
  assetDescription: string;
  custom: boolean;
};
export type Message = {
  id: string;
  author: string;
  userId: string;
  authorRole?: "gm" | "player";
  presentation?: "bubble" | "narration";
  kind: string;
  content: string;
  createdAt: string;
  imageUrl?: string;
  updatedAt?: string;
  retractedAt?: string;
  npcId?: string;
  characterId?: string;
  visibility?: "keeper" | "table";
  botPrivate?: boolean;
  /** The scene or the faction it was said to; neither for the whole table. */
  scene?: { id: string; name: string } | null;
  faction?: string | null;
  roll?:
    | {
        kind: "custom";
        count: number;
        sides: number;
        results: number[];
        total: number;
        expression: string;
        // Only on a free roll made through the platform dice service (POST /dice/rolls).
        diceRollId?: string;
        terms?: {
          sign: 1 | -1;
          count: number;
          sides: number;
          keep: { mode: "highest" | "lowest"; count: number } | null;
          faces: number[];
          kept: boolean[];
        }[];
        modifier?: number;
        purpose?: string;
      }
    | {
        kind?: "skill" | "attribute" | "sanity" | "luck" | "weapon";
        characterId?: string;
        combatId?: string;
        attackId?: string;
        opposedId?: string;
        opposedRound?: number;
        pushRequest?: {
          status: "pending" | "approved" | "rejected" | "rolled";
          justification?: string;
          consequence?: string;
          bonus?: number;
          rejectionNote?: string;
          childId?: string;
        };
        pushed?: boolean;
        pushOf?: string;
        consequence?: string;
        rolledByKeeper?: boolean;
        malfunction?: boolean;
        luck?: { operationId: string; amount: number; originalValue: number };
        growthEligible?: boolean;
        value: number;
        target: number;
        label: string;
        level: string;
        success: boolean;
        difficulty: string;
        characterName: string;
        bonus: number;
        tens: number[];
        units: number;
        candidates: number[];
        purpose: string;
      }
    | {
        kind: "damage";
        expression: string;
        total: number;
        details: { term: string; dice: number[] }[];
        characterName: string;
        label: string;
        purpose: string;
      };
};
export const statusLabel = {
  recruiting: "招募中",
  active: "调查进行中",
  completed: "已封存",
};
export const originLabel = {
  server_random: "平台随机",
  manual: "购点建卡",
  xlsx_self_declared: "表格导入 · 玩家声明",
};
export const difficultyLabel: Record<string, string> = {
  regular: "通常",
  hard: "困难",
  extreme: "极难",
};
export const levelLabel: Record<string, string> = {
  critical: "大成功",
  extreme: "极难成功",
  hard: "困难成功",
  regular: "成功",
  failure: "失败",
  fumble: "大失败",
};
/** Whether a check reached some success, but not the one it was asked for. */
export const fellShort = (r: { difficulty: string; success: boolean; level: string }) =>
  r.difficulty !== "regular" && !r.success && r.level !== "failure" && r.level !== "fumble";
export function cardOrigin(c: Pick<Card, "provenance" | "generationRule">) {
  return c.generationRule === "legacy-uniform-5-90"
    ? "旧版随机（5～90）"
    : originLabel[c.provenance];
}
