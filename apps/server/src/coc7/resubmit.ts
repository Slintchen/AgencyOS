import type { Collection } from "mongodb";
import { randomUUID } from "node:crypto";
import { ApiError, pick, type ModuleDice } from "../sdk/index.js";
import type { Card, Scenario, eligibility } from "./api.js";
import { protectedEntry } from "./mythos-entries.js";
import { cleanMythosEntry } from "./mythos-rules.js";
import { applyOccupationDefaults } from "./occupation.js";
import { validateAllocation, validateSpecialtyChange, type Profile } from "./rules.js";

/** The same sheet edit, whether it replaces an unlocked profile or starts a new card. */
export function revisedProfile(card: Card, profile: Profile) {
  const imported = card.provenance === "xlsx_self_declared";
  if (!imported) {
    if (card.profile.occupationId !== profile.occupationId)
      profile = applyOccupationDefaults(profile);
    else if (card.profile.occupationTemplateVersion)
      profile.occupationTemplateVersion = card.profile.occupationTemplateVersion;
  }
  validateSpecialtyChange(card, profile);
  validateAllocation(profile, card.stats, imported, card._creationPow);
  if (imported && JSON.stringify(card.profile.skills) !== JSON.stringify(profile.skills))
    throw new ApiError(409, "COC_IMPORT_SKILLS", "导入技能请由守密人核对，重新上传表格更新。");
  return profile;
}

type Investigator = Card & {
  ammunition?: Record<string, { key: string; rounds: number; reserve: number; jammed: boolean }>;
};

/** Private journal, committed together with the seat change on standalone MongoDB. */
export type Resubmission = { originalId: string; lockIds: string[]; copy: Investigator };

function revision(scenarioId: string, source: Investigator, profile: Profile): Resubmission {
  const now = new Date();
  // Protect previously verified text from out-of-session edits without granting approval
  // at the new table. The new keeper verifies it there; no table's progress follows it.
  const entries = source.mythos?.map(cleanMythosEntry) ?? [];
  const protectedIds = entries.filter((e) => protectedEntry(source, e.id)).map((e) => e.id);
  return {
    originalId: source._id,
    lockIds: (source.enrollmentLocks ?? [])
      .filter((lock) => lock.scenarioId === scenarioId)
      .map((lock) => lock.operationId),
    copy: {
      _id: randomUUID(),
      // Keep the actual investigator, not the original's locks, portrait (reclaimed on
      // replacement), other tables' history, applied operations or pending dice/messages.
      ...pick(source, [
        "ownerId",
        "ownerName",
        "stats",
        "_creationPow",
        "initialLuck",
        "generationRule",
        "method",
        "provenance",
        "sourceHash",
        "importAudit",
        "growth",
        "masteredSkills",
        "combatStatus",
        "ammunition",
        "resources",
      ]),
      ...(entries.length && { mythos: entries }),
      ...(protectedIds.length && { _mythosVerified: protectedIds }),
      profile: revisedProfile(source, profile),
      enrollmentLocks: [{ scenarioId, operationId: randomUUID(), phase: "enrolled" }],
      version: 0,
      createdAt: now,
      updatedAt: now,
    },
  };
}

export function createResubmissions(
  cards: Collection<Card>,
  scenarios: Collection<Scenario>,
  checkEligibility: typeof eligibility,
  dice: Pick<ModuleDice, "retryCommitted">,
) {
  async function finish(s: Scenario) {
    if (!s._resubmission) return;
    const { originalId, lockIds, copy } = s._resubmission;
    // Never rewrite a card (including its current locks) on replay. Departure checks the
    // journal before freeing a seat. Recovery never adds a participant back to the scenario.
    if (
      s.status !== "completed" &&
      s.participants.some((p) => p.userId === copy.ownerId && p.characterId === copy._id)
    )
      await cards.updateOne({ _id: copy._id }, { $setOnInsert: copy }, { upsert: true });
    if (lockIds.length)
      await cards.updateOne(
        { _id: originalId, ownerId: copy.ownerId },
        { $pull: { enrollmentLocks: { scenarioId: s._id, operationId: { $in: lockIds } } } },
      );
    await scenarios.updateOne(
      { _id: s._id, "_resubmission.copy._id": copy._id },
      { $unset: { _resubmission: "" } },
    );
    delete s._resubmission;
  }

  async function recover() {
    for await (const s of scenarios.find({ _resubmission: { $exists: true } })) await finish(s);
  }

  async function resubmit(
    s: Scenario,
    userId: string,
    b: { version: number; characterId: string; cardVersion: number; profile: Profile },
  ) {
    if (s.status !== "recruiting")
      throw new ApiError(409, "COC_REVIEW_CLOSED", "仅招募期间可以重新送审。");
    const p = s.participants.find((p) => p.userId === userId);
    if (!p) throw new ApiError(404, "COC_REVIEW_MEMBER", "未找到本人的报名记录。");
    if (s.version !== b.version || p.characterId !== b.characterId)
      throw new ApiError(409, "COC_REVIEW_STALE", "报名或剧本已变化，请刷新后重新核对。");
    if (p.review?.status !== "changes_requested")
      throw new ApiError(409, "COC_REVIEW_REQUIRED", "仅可重新提交守密人已退回的角色卡。");

    // This versioned read fixes the fork point. The scenario CAS below proves the seat and
    // review were unchanged across the read. Later growth in another room stays on the source.
    const source = await cards.findOne({
      _id: p.characterId,
      ownerId: userId,
      version: b.cardVersion,
    });
    if (!source || p.review.cardVersion !== b.cardVersion)
      throw new ApiError(409, "COC_REVIEW_STALE", "角色卡已变化，请刷新后重新核对。");
    const problem = checkEligibility(s, source);
    if (problem) throw new ApiError(409, "COC_CARD_INELIGIBLE", problem);
    const journal = revision(s._id, source, b.profile);
    const updated = await scenarios.findOneAndUpdate(
      {
        _id: s._id,
        status: "recruiting",
        version: b.version,
        _resubmission: { $exists: false },
        participants: {
          $elemMatch: {
            userId,
            characterId: source._id,
            "review.status": "changes_requested",
            "review.cardVersion": source.version,
          },
        },
      },
      {
        $set: {
          "participants.$.characterId": journal.copy._id,
          "participants.$.characterName": journal.copy.profile.name,
          _resubmission: journal,
          updatedAt: journal.copy.createdAt,
        },
        $unset: { "participants.$.review": "" },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    if (!updated) throw new ApiError(409, "COC_REVIEW_STALE", "参与名单或审核信息已变化，请刷新。");
    await dice.retryCommitted(`finishing resubmission of ${s._id}`, () => finish(updated));
    return updated;
  }

  return { finish, recover, resubmit };
}
