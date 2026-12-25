export type ExperienceSource = {
  sourceId: string;
  kind: "roll" | "manual";
  status: "candidate" | "confirmed";
  markedAt: string;
};

export type ExperienceSkill = {
  skillId: string;
  name: string;
  specialty: string;
  value: number;
  marked: boolean;
  settled: boolean;
  sources: ExperienceSource[];
};

export type ExperienceCard = {
  cardId: string;
  name: string;
  version: number;
  cycle: number;
  skills: ExperienceSkill[];
};

export type GrowthBatch = {
  action: "growth";
  operationId: string;
  complete: boolean;
  cards: {
    characterId: string;
    status: "done" | "conflict" | "pending" | "skipped";
    skillIds?: string[];
    results?: {
      skillId: string;
      check: number;
      gain: number;
      before: number;
      after: number;
      sanDice: number[];
      san: number;
    }[];
  }[];
};

export type MarkAction =
  | { action: "confirm" | "revoke"; skillId: string; sourceId: string }
  | { action: "add" | "revokeAll"; skillId: string }
  | { action: "nextCycle" };

export type Intermission = { items: (GrowthBatch | { action: "new-day" })[] };

export function unfinishedGrowth(view: Intermission | null) {
  return view?.items.filter((b): b is GrowthBatch => b.action === "growth" && !b.complete) ?? [];
}

/** The last card may have committed before the parent could be closed. */
export function continuationLabel(batch: GrowthBatch) {
  if (batch.complete) return "";
  if (batch.cards.some((c) => c.status === "pending")) return "继续未完成项";
  return batch.cards.some((c) => c.status === "conflict") ? "" : "完成批次收口";
}

export function retryExperience(status: number) {
  return !status || status >= 500 || status === 408 || status === 429;
}

export function resultText(result: NonNullable<GrowthBatch["cards"][number]["results"]>[number]) {
  const growth = `D100：${result.check} · ${result.before}% → ${result.after}%（+${result.gain}）`;
  return !result.sanDice.length
    ? growth
    : `${growth} · 首次达到 90% · 2D6：${result.sanDice.join(" + ")} · 恢复后 SAN ${result.san}`;
}

export function skillName(skill: ExperienceSkill) {
  return skill.name + (skill.specialty ? `（${skill.specialty}）` : "");
}

export function eligible(skill: ExperienceSkill) {
  return !skill.settled && !["left-25", "left-26"].includes(skill.skillId);
}

/** Snapshot at preview time. Subsequent pushes must not silently substitute a new card version. */
export function previewCards(cards: ExperienceCard[]) {
  return cards
    .map((card) => ({
      ...card,
      skills: card.skills.filter((s) => eligible(s) && s.marked),
    }))
    .filter((c) => c.skills.length);
}

export function growthTargets(preview: ExperienceCard[], selected: FormData) {
  return preview.flatMap(({ cardId, version, skills }) => {
    const chosen = new Set(selected.getAll(cardId));
    const skillIds = skills.filter((s) => chosen.has(s.skillId)).map((s) => s.skillId);
    return skillIds.length ? [{ characterId: cardId, version, skillIds }] : [];
  });
}

export function markRequest(scenarioId: string, card: ExperienceCard, action: MarkAction) {
  return {
    method: "PATCH" as const,
    path: `/coc7/characters/${card.cardId}/experience-marks`,
    body: JSON.stringify({
      scenarioId,
      version: card.version,
      operationId: crypto.randomUUID(),
      ...action,
    }),
  };
}

type BatchBody =
  | { cards: ReturnType<typeof growthTargets> }
  | { resumeOf: string; cards: { characterId: string; version: number; skip?: true }[] };

export function growthRequest(scenarioId: string, action: BatchBody) {
  return {
    method: "POST" as const,
    path: `/coc7/scenarios/${scenarioId}/intermission/growth`,
    body: JSON.stringify({ operationId: crypto.randomUUID(), ...action }),
  };
}

/** A changed version is a fresh, explicit decision about one conflict, never a batch replay. */
export function resumeGrowth(batch: GrowthBatch, card?: ExperienceCard, skip = false): BatchBody {
  return {
    resumeOf: batch.operationId,
    cards: card
      ? [{ characterId: card.cardId, version: card.version, ...(skip ? { skip: true } : {}) }]
      : [],
  };
}

export type ExperienceRequest = ReturnType<typeof markRequest | typeof growthRequest>;
