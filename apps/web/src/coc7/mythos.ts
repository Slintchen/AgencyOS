export type MythosEntry = {
  id: string;
  kind: "spell" | "tome";
  name: string;
  category?: string;
  summary?: string;
  time?: string;
  mpSpend?: number;
  hpCost?: number;
  powCost?: number;
  sanCost?: string;
  cmiInitial?: number;
  cmiFull?: number;
  mythosRating?: number;
};

export type MythosSecret = {
  characterId: string;
  entryId: string;
  trueName?: string;
  hiddenCost?: string;
  backlash?: string;
  notes?: string;
};

export type MythosResult = {
  operationId: string;
  entryId: string;
  action: "cast" | "push" | "initial_read" | "full_study";
  mpPaid: number;
  hpPaid: number;
  powPaid: number;
  sanLoss: number;
  capLoss: number;
  gain: number;
  roll?: number;
  passed?: boolean;
  effective?: boolean;
  severe?: boolean;
  dayLoss?: number;
  threshold?: number;
};

export type MythosProgress = {
  entryId: string;
  verified: boolean;
  attempts: number;
  mastered: boolean;
  initialReads: number;
  fullStudies: number;
  requested?: "cast" | "push";
  last?: MythosResult;
};

export type MythosSheet = {
  characterId: string;
  name: string;
  version: number;
  hp: number;
  mp: number;
  san: number;
  pow: number;
  mythos: number;
  sanMax: number;
  entries: MythosEntry[];
  progress: MythosProgress[];
};

export const amounts = {
  spell: [
    ["mpSpend", "投入 MP", 999],
    ["hpCost", "另付 HP", 999],
    ["powCost", "永久献祭 POW", 99],
  ],
  tome: [
    ["cmiInitial", "初读神话增量", 99],
    ["cmiFull", "通读神话增量", 99],
    ["mythosRating", "神话评级", 99],
  ],
} as const;

const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

/** Build a fresh, owner-visible entry, never a copy of the KP form or the card. */
export function knownEntry(form: FormData, kind: MythosEntry["kind"], id: string): MythosEntry {
  const name = text(form, "name");
  if (!name) throw new Error("请填写卡主知道的名称。");
  const entry: MythosEntry = { id, kind, name };
  for (const field of ["category", "summary", "time", "sanCost"] as const) {
    const value = text(form, field);
    if (value) entry[field] = value;
  }
  if (
    entry.sanCost &&
    !/^(?:\d{1,3}|(?:[1-9]|10)[Dd](?:[2-9]|[1-9]\d|100)(?:\+\d{1,2})?)$/.test(entry.sanCost)
  ) {
    throw new Error("SAN 代价请填整数或骰式，如 1D6、2D4+1。未知可留空。");
  }
  for (const [key, label, max] of amounts[kind]) {
    const value = text(form, key);
    if (!value) continue;
    if (!/^\d+$/.test(value) || Number(value) > max)
      throw new Error(`${label}须为 0 至 ${max} 的整数。`);
    entry[key] = Number(value);
  }
  return entry;
}

export function entryCommand(entry: MythosEntry, version: number, characterId?: string) {
  const fields = { version, entryId: entry.id, entry };
  return characterId ? { ...fields, action: "grant", characterId } : { ...fields, action: "save" };
}

export function selectedSecret(
  secrets: MythosSecret[],
  characterId: string,
  entryId: string,
): MythosSecret {
  return (
    secrets.find((s) => s.characterId === characterId && s.entryId === entryId) ?? {
      characterId,
      entryId,
    }
  );
}

export const secretFields = [
  ["trueName", "真名", 80],
  ["hiddenCost", "隐藏代价", 300],
  ["backlash", "反噬", 500],
  ["notes", "KP 备注", 500],
] as const;

export function secretEntry(form: FormData, characterId: string, entryId: string) {
  const secret: MythosSecret = { characterId, entryId };
  for (const [field] of secretFields) {
    const value = text(form, field);
    if (value) secret[field] = value;
  }
  return secret;
}

export function mythosRequest(path: string, fields: Record<string, unknown>) {
  return { path, body: JSON.stringify({ ...fields, operationId: crypto.randomUUID() }) };
}

export function retryMythos(status: number) {
  return !status || status === 408 || status === 429 || status >= 500;
}
