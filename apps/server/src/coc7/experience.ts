import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { ApiError, type ModuleStorage } from "../sdk/index.js";
import type { Card, Scenario } from "./api.js";
import type { PlayAccess } from "./play.js";
import { fullSkills } from "./rules.js";
import {
  eligibleId,
  experienceFilter,
  experienceState,
  type Candidate,
} from "./experience-model.js";
import {
  experienceRequests,
  type ExperienceCommand,
  type ExperienceView,
} from "./experience-schema.js";
import { experienceCandidates } from "./experience-sources.js";

export { luckExperience, experienceSnapshot, type ExperienceState } from "./experience-model.js";

const stale = () => new ApiError(409, "COC_STALE", "调查员已变化或正在封存，请刷新后再试。");
const missing = () =>
  new ApiError(409, "COC_EXPERIENCE_SOURCE", "成长来源已失效或不存在，请刷新后核对。");
const conflict = () => new ApiError(409, "COC_OPERATION_CONFLICT", "同一编号不能用于不同的操作。");

function decide(card: Card, b: ExperienceCommand, candidates: Candidate[]) {
  const state = experienceState(card, b.scenarioId);
  const consumed = new Set(
    state.sources.filter((s) => s.status === "consumed").map((s) => s.skillId),
  );
  if (b.action === "nextCycle") {
    const remaining = state.sources.filter((s) => s.status === "confirmed");
    if (remaining.some((s) => !consumed.has(s.skillId)))
      throw new ApiError(409, "COC_EXPERIENCE_SOURCE", "请先结算或撤销本周期的有效标记。");
    // Only post-freeze grants on already settled skills can carry into the new cycle.
    return {
      cycle: state.cycle + 1,
      startedAt: new Date(),
      sources: remaining,
      receipts: state.receipts,
    };
  }
  const { skillId } = b;
  const skill = fullSkills(card.profile, card.stats, card.growth).find((s) => s.id === skillId);
  if (!skill || !eligibleId(skillId))
    throw new ApiError(400, "COC_GROWTH_SKILL", "请选择可成长的调查员技能。");
  if (consumed.has(skillId) && (b.action === "confirm" || b.action === "add"))
    throw new ApiError(409, "COC_EXPERIENCE_SETTLED", "本周期该技能已结算。");
  if (b.action === "add") {
    state.sources.push({
      skillId,
      specialty: skill.specialty,
      sourceId: `manual:${b.operationId}`,
      kind: "manual",
      status: "confirmed",
      markedAt: new Date(),
    });
    return state;
  }
  const matches = (s: { skillId: string; specialty: string; sourceId: string }) =>
    s.skillId === skillId &&
    skill.specialty === s.specialty &&
    (b.action === "revokeAll" || ("sourceId" in b && s.sourceId === b.sourceId));
  const rolls = candidates.filter(matches);
  const marks = state.sources.filter((s) => s.status === "confirmed" && matches(s));
  if (!rolls.length && (!marks.length || b.action === "confirm")) throw missing();
  for (const source of rolls)
    state.sources.push({ ...source, status: b.action === "confirm" ? "confirmed" : "revoked" });
  for (const source of marks) source.status = "revoked";
  return state;
}

function activeView(
  card: Card,
  scenarioId: string,
  candidates: Candidate[],
  keeper: boolean,
): ExperienceView {
  const state = experienceState(card, scenarioId);
  const skills = fullSkills(card.profile, card.stats, card.growth).filter((s) => eligibleId(s.id));
  return {
    cardId: card._id,
    name: card.profile.name,
    version: card.version,
    cycle: state.cycle,
    skills: skills.map(({ id: skillId, name, specialty, value }) => {
      const matches = (s: { skillId: string; specialty: string }) =>
        s.skillId === skillId && specialty === s.specialty;
      const sources = state.sources.filter(matches);
      const confirmed = sources.filter((s) => s.status === "confirmed");
      const settled = sources.some((s) => s.status === "consumed");
      return {
        skillId,
        name,
        specialty,
        value,
        marked: !!confirmed.length,
        settled,
        sources: keeper
          ? [...confirmed, ...candidates.filter(matches)].map((s) => ({
              sourceId: s.sourceId,
              kind: s.kind,
              status: s.status === "candidate" ? "candidate" : "confirmed",
              markedAt: s.markedAt.toISOString(),
            }))
          : [],
      };
    }),
  };
}

function frozenViews(s: Scenario, userId: string): ExperienceView[] {
  const views: ExperienceView[] = [];
  for (const c of s._snapshot?.cards ?? []) {
    if (userId !== s.keeperId && c.ownerId !== userId) continue;
    if (!s.participants.some((p) => p.userId === c.ownerId && p.characterId === c.id)) continue;
    const state = c._experienceSnapshot;
    if (!state) continue;
    const skills = c.skills as ReturnType<typeof fullSkills>;
    views.push({
      cardId: c.id,
      name: c.profile.name,
      cycle: state.cycle,
      version: c.version,
      skills: skills
        .filter((skill) => eligibleId(skill.id))
        .map(({ id: skillId, name, specialty, value }) => {
          const mark = state.marks.find((m) => m.skillId === skillId && m.specialty === specialty);
          return {
            skillId,
            name,
            specialty,
            value,
            marked: !!mark && !mark.settled,
            settled: !!mark?.settled,
            sources: [],
          };
        }),
    });
  }
  return views;
}

export function registerExperience(app: FastifyInstance, storage: ModuleStorage, a: PlayAccess) {
  const cards = storage.collection<Card>("coc7Characters");
  const view = async (s: Scenario, userId: string) => {
    if (s.status === "completed") return { data: { cards: frozenViews(s, userId) } };
    const keeper = s.keeperId === userId;
    const seats = s.participants.filter((p) => keeper || p.userId === userId);
    const active = await cards
      .find({ _id: { $in: seats.map((p) => p.characterId) }, "enrollmentLocks.scenarioId": s._id })
      .toArray();
    const candidates = keeper
      ? await experienceCandidates(storage, s, active)
      : new Map<string, Candidate[]>();
    return {
      data: {
        cards: seats.flatMap((p) => {
          const c = active.find((c) => c._id === p.characterId && c.ownerId === p.userId);
          return c ? [activeView(c, s._id, candidates.get(c._id) ?? [], keeper)] : [];
        }),
      },
    };
  };
  app.get("/api/v1/coc7/scenarios/:id/experience", async (req) => {
    const s = await a.loadScenario((req.params as { id: string }).id, req);
    a.roomAccess(s, req);
    return view(s, req.user.id);
  });
  app.patch("/api/v1/coc7/characters/:id/experience-marks", async (req) => {
    const cardId = (req.params as { id: string }).id;
    const b = experienceRequests["PATCH /coc7/characters/{id}/experience-marks"].parse(req.body);
    const s = await a.loadScenario(b.scenarioId, req);
    if (s.keeperId !== req.user.id)
      throw new ApiError(403, "COC_KEEPER", "仅本桌守密人可审核成长标记。");
    if (s.status !== "active")
      throw new ApiError(409, "COC_ROOM_CLOSED", "仅进行中的调查可修改成长标记。");
    const seat = s.participants.find((p) => p.characterId === cardId);
    const load = () =>
      cards.findOne({ _id: cardId, ownerId: seat?.userId, "enrollmentLocks.scenarioId": s._id });
    const card = seat && (await load());
    if (!card) throw new ApiError(404, "COC_CARD", "请选择本桌在席的调查员。");
    const hash = createHash("sha256")
      .update(JSON.stringify({ action: "experience", cardId, actorId: req.user.id, b }))
      .digest("hex");
    const prior = card._appliedCocOps?.[b.operationId];
    if (prior) {
      if (prior !== hash) throw conflict();
      return view(s, req.user.id);
    }
    if (b.version !== card.version) throw stale();
    const candidates =
      b.action === "nextCycle" || b.action === "add"
        ? []
        : (await experienceCandidates(storage, s, [card])).get(cardId)!;
    const state = decide(card, b, candidates);
    const done = await cards.updateOne(experienceFilter(card, s._id, b.operationId), {
      $set: {
        [`_experience.${s._id}`]: state,
        [`_appliedCocOps.${b.operationId}`]: hash,
        updatedAt: new Date(),
      },
      $inc: { version: 1 },
    });
    if (!done.matchedCount) {
      const receipt = (await load())?._appliedCocOps?.[b.operationId];
      if (!receipt) throw stale();
      if (receipt !== hash) throw conflict();
    } else await a.cardChanged(cardId);
    return view(s, req.user.id);
  });
}
