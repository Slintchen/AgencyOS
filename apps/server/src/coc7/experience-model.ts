import type { Card } from "./api.js";
import type { GrowthOutcome } from "./experience-growth.js";

export type ExperienceSource = {
  skillId: string;
  specialty: string;
  sourceId: string;
  kind: "roll" | "manual";
  status: "confirmed" | "revoked" | "consumed";
  markedAt: Date;
};
export type Candidate = Omit<ExperienceSource, "status"> & { status: "candidate" };
export type ExperienceState = {
  cycle: number;
  startedAt?: Date;
  // Only decisions are persisted. A revoked source is a tombstone, not a fresh candidate.
  sources: ExperienceSource[];
  receipts: Record<string, { version: number; results: GrowthOutcome[] }>;
};
export function experienceState(card: Card, scenarioId: string): ExperienceState {
  return card._experience?.[scenarioId] ?? { cycle: 1, sources: [], receipts: {} };
}

export function experienceSnapshot(card: Card, scenarioId: string) {
  const state = card._experience?.[scenarioId];
  if (!state) return;
  const marks = new Map<string, { skillId: string; specialty: string; settled: boolean }>();
  for (const { skillId, specialty, status } of state.sources) {
    if (status === "revoked") continue;
    marks.set(skillId, {
      skillId,
      specialty,
      settled: status === "consumed" || !!marks.get(skillId)?.settled,
    });
  }
  return { cycle: state.cycle, marks: [...marks.values()] };
}

// Public and whisper operation IDs live in independent collections. Spending on one
// must not revoke the other, the keeper's manual grant or a previously settled check.
export function luckExperience(
  card: Card,
  scenarioId: string,
  messageId: string,
  privateChannel = false,
) {
  const state = card._experience?.[scenarioId];
  const id = `${privateChannel ? "whisper" : "roll"}:${messageId}`;
  const index = state?.sources.findIndex((s) => s.sourceId === id && s.status === "confirmed");
  if (index === undefined || index < 0) return {};
  return { [`_experience.${scenarioId}.sources.${index}.status`]: "revoked" };
}

export const eligibleId = (id: string) =>
  /^[a-zA-Z0-9_-]{1,50}$/.test(id) &&
  !["left-25", "left-26"].includes(id) &&
  !Object.hasOwn(Object.prototype, id);

export function experienceFilter(card: Card, scenarioId: string, operationId: string) {
  return {
    _id: card._id,
    ownerId: card.ownerId,
    version: card.version,
    "enrollmentLocks.scenarioId": scenarioId,
    "editLocks.phase": { $ne: "starting" },
    [`_appliedCocOps.${operationId}`]: { $exists: false },
  };
}
