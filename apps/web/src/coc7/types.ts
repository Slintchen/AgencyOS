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
export type Profile = {
  name: string;
  age: number;
  gender: string;
  era: string;
  residence: string;
  birthplace: string;
  occupationId: string;
  occupationSkills: string[];
  skills: Skill[];
  backstory: string;
  possessions: string;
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
  version: number;
  resources: { hp: number; mp: number; san: number; luck: number };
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
  capacity: number;
  pointBuy: boolean;
  pointCap: number | null;
  recommendation: string;
  status: "recruiting" | "active" | "completed";
  participants: {
    userId: string;
    displayName: string;
    characterId: string;
    characterName: string;
  }[];
  version: number;
};
export type Catalog = {
  statNames: Record<string, string>;
  statKeys: string[];
  occupations: {
    id: string;
    name: string;
    credit: string;
    formula: string;
    factor: number;
    secondary: string[];
    skills: string;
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
export type Message = {
  id: string;
  author: string;
  userId: string;
  kind: string;
  content: string;
  createdAt: string;
  imageUrl?: string;
  visibility?: "keeper" | "table";
  roll?:
    | {
        kind?: "skill" | "attribute" | "sanity" | "luck" | "weapon";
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
export function cardOrigin(c: Pick<Card, "provenance" | "generationRule">) {
  return c.generationRule === "legacy-uniform-5-90"
    ? "旧版随机（5～90）"
    : originLabel[c.provenance];
}
