// Field lists for CoC7's views of its stored documents: messages, whispers, rolls, scenarios,
// NPCs and BGM state. Every field a view hands out is listed, so a field added to a stored
// document (locks, journals, pending dice, anything new) reaches no client until it is listed
// here and documented in the response schema. Who may see what is decided where views are used.
import { fields, type Fields } from "../sdk/index.js";

const diceTerm: Fields = {
  ...fields("sign", "count", "sides", "faces", "kept"),
  keep: fields("mode", "count"),
};
/** A roll as messages, whispers and combat carry it: percentile, custom dice or damage. */
export const rollFields: Fields = {
  // Percentile checks (skills, attributes, sanity, weapons; also an NPC's).
  ...fields(
    "kind",
    "key",
    "value",
    "target",
    "difficulty",
    "level",
    "label",
    "success",
    "units",
    "tens",
    "candidates",
    "bonus",
    "combatId",
    "attackId",
    "opposedId",
    "opposedRound",
    "pushed",
    "pushOf",
    "consequence",
    "rolledByKeeper",
    "malfunction",
    "growthEligible",
    "characterId",
    "characterName",
    "npcId",
    "purpose",
  ),
  luck: fields("operationId", "amount", "originalValue"),
  pushRequest: fields(
    "status",
    "justification",
    "consequence",
    "bonus",
    "rejectionNote",
    "childId",
  ),
  // Custom dice, and a free roll's platform record.
  ...fields("count", "sides", "results", "total", "expression", "diceRollId", "modifier"),
  terms: diceTerm,
  // Damage.
  details: fields("term", "dice"),
};

/** A scenario chat message. `imageUrl` is added by the view; the bytes stay in storage. */
export const messageFields = [
  "scenarioId",
  "userId",
  "author",
  "authorRole",
  "presentation",
  "kind",
  "content",
  "visibility",
  "npcId",
  "characterId",
  "createdAt",
  "updatedAt",
  "retractedAt",
  "retractedBy",
] as const;

/** A whisper between two people at a scenario. */
export const whisperFields = [
  "scenarioId",
  "senderId",
  "recipientId",
  "author",
  "recipientName",
  "authorRole",
  "kind",
  "content",
  "createdAt",
  "updatedAt",
  "retractedAt",
  "retractedBy",
] as const;

/** Seats only when unlisted or closed. Keeper notes require separate access. */
export const scenarioFields = [
  "visibility",
  "keeperId",
  "keeperName",
  "createdBy",
  "title",
  "summary",
  "era",
  "scheduledAt",
  "startMode",
  "scheduledFor",
  "capacity",
  "pointBuy",
  "pointCap",
  "recommendation",
  "status",
  "version",
  "createdAt",
  "updatedAt",
] as const;
export const participantFields = [
  "userId",
  "displayName",
  "characterId",
  "characterName",
  "copied",
] as const;

/** A value an imported sheet lacks, and a skill check on an import (preview and audit). */
export const importFieldFields = fields(
  "field",
  "label",
  "kind",
  "required",
  "min",
  "max",
  "sheetValue",
  "hint",
  "value",
);
export const skillCheckFields = fields("level", "code", "message", "skillIds");

/** BGM state as the scenario's room reads it. */
export const musicFields: Fields = {
  ...fields("version", "currentId", "playing", "loop", "position", "startedAt", "updatedAt"),
  tracks: fields("id", "songId", "title"),
};
