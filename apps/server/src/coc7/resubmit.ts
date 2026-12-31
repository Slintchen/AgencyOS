import type { Collection } from "mongodb";
import { randomUUID } from "node:crypto";
import {
  ApiError,
  pick,
  project,
  type AuthUser,
  type ModuleDice,
  type ModuleStorage,
} from "../sdk/index.js";
import type { Card, Scenario, eligibility } from "./api.js";
import { currentSheetFields, profileFields } from "./character-view.js";
import { protectedEntry } from "./mythos-entries.js";
import { cleanMythosEntry } from "./mythos-rules.js";
import { applyOccupationDefaults } from "./occupation.js";
import { finishCopyPortrait } from "./portrait.js";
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

export type CopyReceipt = {
  userId: string;
  originalId: string;
  cardVersion: number;
  characterId: string;
};

/** Private journal, committed together with the seat change on standalone MongoDB. */
export type Resubmission = {
  originalId: string;
  lockIds: string[];
  copy: Card;
  portrait?: { sourceId: string; id: string };
};

function revision(scenarioId: string, source: Card, replacement?: Profile): Resubmission {
  const now = new Date();
  // Protect previously verified text from out-of-session edits without granting approval
  // at the new table. The new keeper verifies it there; no table's progress follows it.
  const entries = source.mythos?.map(cleanMythosEntry) ?? [];
  const protectedIds = entries.filter((e) => protectedEntry(source, e.id)).map((e) => e.id);
  return {
    originalId: source._id,
    // A first enrollment never releases *any* lock on the source, even on a late replay.
    lockIds: replacement
      ? (source.enrollmentLocks ?? [])
          .filter((lock) => lock.scenarioId === scenarioId)
          .map((lock) => lock.operationId)
      : [],
    ...(source.portrait && { portrait: { sourceId: source.portrait.id, id: randomUUID() } }),
    copy: {
      _id: randomUUID(),
      // Never spread the source, including at nested levels. A sheet may have been
      // imported or permanently lost POW, so project it instead of re-rolling or parsing it.
      ...pick(source, [
        "ownerId",
        "ownerName",
        "_creationPow",
        "initialLuck",
        "generationRule",
        "method",
        "provenance",
        "sourceHash",
        "masteredSkills",
      ]),
      ...(project(source, currentSheetFields) as Pick<Card, "stats" | "resources">),
      ...(entries.length && { mythos: entries }),
      ...(protectedIds.length && { _mythosVerified: protectedIds }),
      profile: replacement
        ? revisedProfile(source, replacement)
        : (project(source.profile, profileFields) as Profile),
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
  storage: ModuleStorage,
) {
  async function finish(s: Scenario) {
    if (!s._resubmission) return;
    const { originalId, lockIds, copy, portrait } = s._resubmission;
    // Never rewrite a card (including its current locks) on replay. Departure checks the
    // journal before freeing a seat. Even a delayed retry must check the current seat.
    const seated = await scenarios.findOne(
      {
        _id: s._id,
        "_resubmission.copy._id": copy._id,
        status: { $ne: "completed" },
        participants: { $elemMatch: { userId: copy.ownerId, characterId: copy._id } },
      },
      { projection: { _id: 1 } },
    );
    if (seated) {
      const initial = portrait ? { ...copy, _copyPortrait: portrait.id } : copy;
      await cards.updateOne({ _id: copy._id }, { $setOnInsert: initial }, { upsert: true });
      if (portrait) await finishCopyPortrait(storage, originalId, copy, portrait);
    }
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

  async function joinCopy(
    s: Scenario,
    user: Pick<AuthUser, "id" | "displayName">,
    b: { characterId: string; cardVersion: number; operationId: string },
  ) {
    const key = b.operationId.toLowerCase();
    function replay(current: Scenario) {
      const receipt = current._copyJoins?.[key];
      if (!receipt) return false;
      if (
        receipt.userId !== user.id ||
        receipt.originalId !== b.characterId ||
        receipt.cardVersion !== b.cardVersion
      )
        throw new ApiError(409, "COC_OPERATION_CONFLICT", "操作编号已用于其他请求。");
      // Leaving, dismissal and resubmission all retire the seat. Rejoining with the
      // old copy as an ordinary investigator is a different enrollment too.
      if (
        !current.participants.some(
          (p) => p.copied && p.userId === user.id && p.characterId === receipt.characterId,
        )
      )
        throw new ApiError(409, "COC_JOIN_CONFLICT", "该次报名已退出或更换了调查员，请刷新名单。");
      return true;
    }
    async function concurrentReplay() {
      const latest = await scenarios.findOne({
        _id: s._id,
        [`_copyJoins.${key}`]: { $exists: true },
      });
      if (!latest || !replay(latest)) return;
      await finish(latest);
      return latest;
    }
    // A committed request no longer depends on the source version or its availability.
    if (replay(s)) return s;
    if (s.status !== "recruiting") throw new ApiError(409, "COC_STARTED", "该剧本已停止招募。");
    // A versioned read fixes the fork point. The scenario CAS proves the same rules and
    // seat were available then. Later changes at another table belong to the source.
    const owner = { _id: b.characterId, ownerId: user.id };
    const source = await cards.findOne({
      ...owner,
      version: b.cardVersion,
      "editLocks.phase": { $ne: "starting" },
    });
    if (!source) {
      const committed = await concurrentReplay();
      if (committed) return committed;
      if (!(await cards.findOne(owner, { projection: { _id: 1 } })))
        throw new ApiError(404, "COC_CARD", "调查员档案不存在。");
      throw new ApiError(409, "COC_STALE", "报名期间角色卡已变化，请刷新后重试。");
    }
    const problem = checkEligibility(s, source);
    if (problem) throw new ApiError(409, "COC_CARD_INELIGIBLE", problem);
    const journal = revision(s._id, source);
    const receipt: CopyReceipt = {
      userId: user.id,
      originalId: source._id,
      cardVersion: source.version,
      characterId: journal.copy._id,
    };
    const updated = await scenarios.findOneAndUpdate(
      {
        _id: s._id,
        status: "recruiting",
        version: s.version,
        keeperId: { $ne: user.id },
        "participants.userId": { $ne: user.id },
        _resubmission: { $exists: false },
        [`_copyJoins.${key}`]: { $exists: false },
        $expr: { $lt: [{ $size: "$participants" }, "$capacity"] },
      },
      {
        $push: {
          participants: {
            userId: user.id,
            displayName: user.displayName,
            characterId: journal.copy._id,
            characterName: journal.copy.profile.name,
            copied: true,
          },
        },
        $addToSet: { playedBy: user.id },
        $pull: { _invites: { target: user.id } },
        $inc: { version: 1 },
        $set: {
          _resubmission: journal,
          [`_copyJoins.${key}`]: receipt,
          updatedAt: journal.copy.createdAt,
        },
      },
      { returnDocument: "after" },
    );
    if (!updated) {
      const committed = await concurrentReplay();
      if (committed) return committed;
      throw new ApiError(
        409,
        "COC_JOIN_CONFLICT",
        "报名未完成：可能已经报名、名额已满或剧本信息已变化，请刷新。",
      );
    }
    await dice.retryCommitted(`finishing copy enrollment of ${s._id}`, () => finish(updated));
    if (updated._resubmission)
      throw new ApiError(409, "COC_BUSY", "报名正在完成，请稍后用原请求重试。");
    return updated;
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
          "participants.$.copied": true,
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

  return { finish, recover, resubmit, joinCopy };
}
