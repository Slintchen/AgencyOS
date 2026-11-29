// Triangle Agency's views of its stored documents. Each lists every field it hands out, so a
// field added to a stored document reaches no client until it is listed here (and documented in
// the response schema). Fields a client sent through a validated schema (card sheets, reports)
// are kept as that schema describes them; the published response schemas come from the same
// zod schemas. Who may see what (GM notes, chaos, settlements) is decided where views are used.
import { fields, pick, project, shapeOf, type Fields } from "../sdk/index.js";
import {
  characterPatchSchema,
  reportSchema,
  trackIds,
  type CharacterDoc,
  type MessageDoc,
  type MissionDoc,
  type ReportDoc,
} from "./domain.js";

const characterFields: Fields = {
  ...(shapeOf(characterPatchSchema) as Fields),
  ...fields(
    "ownerId",
    "ownerName",
    "createdAt",
    "updatedAt",
    "timeSpent",
    "timeBudget",
    "peekCount",
    "timeAllocationIds",
  ),
  growthEvents: {
    ...fields("id", "kind", "track", "position", "actorId", "missionId", "at"),
    struck: fields("track", "position"),
  },
  peekReads: fields("id", "code", "count", "commendations", "demerits", "at"),
};
// What a settlement sheet holds; never part of a card.
delete characterFields.additionalAwards;

/** A card as its owner and the GMs read it. Settlement and QA bookkeeping stay inside. */
export function publicCharacter(doc: CharacterDoc) {
  return { id: doc._id, ...(project(doc, characterFields) as Record<string, unknown>) };
}

const missionFields = [
  "code",
  "name",
  "type",
  "summary",
  "createdBy",
  "status",
  "scheduledAt",
  "capacity",
  "participantIds",
  "roomId",
  "createdAt",
  "updatedAt",
  "completedAt",
  "finalizedAt",
  "finalGrade",
] as const;

/** What every reader of a mission sees: no GM notes, chaos, reports or settlement. */
export function missionBase(mission: MissionDoc) {
  return { id: mission._id, ...pick(mission, missionFields) };
}

const growthAward = fields(...trackIds);
export const approvalFields = fields(
  "status",
  "submittedBy",
  "submittedAt",
  "approvedBy",
  "approvedAt",
);
export const awardFields: Fields = {
  ...fields("playerId", "commendations", "demerits"),
  growth: growthAward,
};
export const settlementReviewFields = fields("status", "note", "reviewedBy", "reviewedAt");

const rollFields: Fields = {
  ...fields(
    "dice",
    "adjustedDice",
    "threes",
    "effectiveThrees",
    "extraThrees",
    "chaos",
    "burnout",
    "triscendence",
    "success",
    "purpose",
    "quality",
    "label",
    "algorithm",
    "resolution",
    "abilityId",
    "abilityName",
    "abilitySourceReference",
    "abilityExtraCondition",
    "abilityExtraEffect",
  ),
  adjustments: fields("dieIndex", "from", "to", "chaosDelta", "at"),
};
const messageFields = [
  "roomId",
  "senderId",
  "senderName",
  "kind",
  "text",
  "mediaId",
  "createdAt",
] as const;

/** A room message, as the room's REST history and its Socket.IO events carry it. */
export function publicMessage(message: MessageDoc) {
  return {
    id: message._id,
    ...pick(message, messageFields),
    ...(message.roll ? { roll: project(message.roll, rollFields) as MessageDoc["roll"] } : {}),
  };
}

const reportFields: Fields = {
  ...(shapeOf(reportSchema) as Fields),
  ...fields(
    "missionId",
    "playerId",
    "playerName",
    "reviewStatus",
    "reviewNote",
    "submittedAt",
    "reviewedAt",
  ),
};

/** A mission report, for its author and for those who may read the mission's secrets. */
export function publicReport(report: ReportDoc) {
  return { id: report._id, ...(project(report, reportFields) as Record<string, unknown>) };
}
