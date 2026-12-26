import { ApiError, readerFilter, type ModuleStorage } from "../sdk/index.js";
import type { Card, Message, Scenario } from "./api.js";
import type { PlayAccess } from "./play.js";
import { sanityRollCheck, sanityRollFilters, type Seat } from "./sanity-messages.js";
import { sanityRequests } from "./sanity-schema.js";

export type SuggestionRoll = {
  rollMessageId: string;
  rollChannel: "table" | "whisper";
  value: number;
  target: number;
  success: boolean;
  createdAt: Date;
};
type Reference = Pick<SuggestionRoll, "rollChannel" | "rollMessageId">;
type Access = Pick<PlayAccess, "push">;
type RollRecord = Pick<Message, "_id" | "characterId" | "roll" | "createdAt" | "scenarioId">;
const messageId =
  sanityRequests["POST /coc7/scenarios/{id}/sanity/settle"].shape.rollMessageId.unwrap();
export type WithSettlements = Card & { _sanitySettled?: Record<string, string> };

export function enrolled(s: Scenario, seat: Seat) {
  return {
    _id: seat.characterId,
    ownerId: seat.userId,
    enrollmentLocks: { $elemMatch: { scenarioId: s._id, phase: "enrolled" as const } },
  };
}

// This key is shared with the regular sanity routes. The same UUID can exist in both channels.
export const settlementKey = (r: Reference) => `${r.rollChannel}_${r.rollMessageId}`;

/** Never repost to a scene. A link is private to the keeper and the investigator, and even
 * a keeper may not use the link to reveal a roll the investigator cannot currently read. */
async function rolls(
  storage: ModuleStorage,
  a: Access,
  s: Scenario,
  seat: Seat,
  rollChannel: Reference["rollChannel"],
  rollMessageId?: string,
) {
  const filters = sanityRollFilters(s, seat);
  const table = rollChannel === "table";
  const filter = table
    ? {
        ...filters.table,
        $and: [
          readerFilter(
            await a.push.scenes.reader(s._id, { id: seat.userId, secrets: false, ended: false }),
          ),
        ],
      }
    : filters.whisper;
  const records = await storage
    .collection<RollRecord>(table ? "coc7Messages" : "coc7Whispers")
    .find(
      {
        ...filter,
        ...(rollMessageId && { _id: rollMessageId }),
        "roll.kind": "sanity",
        "roll.characterId": seat.characterId,
      },
      { projection: { characterId: 1, roll: 1, createdAt: 1 } },
    )
    .sort({ createdAt: -1, _id: -1 })
    .limit(rollMessageId ? 1 : 50)
    .toArray();
  const result: SuggestionRoll[] = [];
  for (const m of records) {
    const check = sanityRollCheck(m, seat);
    if (!check || !messageId.safeParse(m._id).success) continue;
    const { value, target, success } = check;
    result.push({
      rollMessageId: m._id,
      rollChannel,
      value,
      target,
      success,
      createdAt: m.createdAt,
    });
  }
  return result;
}

/** Keeper-only chooser. Recheck the actual reference at settlement, not a client-supplied face. */
export async function suggestionRolls(
  storage: ModuleStorage,
  a: Access,
  s: Scenario,
  characterId: string,
): Promise<SuggestionRoll[]> {
  const seat = s.participants.find((p) => p.characterId === characterId);
  if (!seat || s.status !== "active") return [];
  const card = await storage
    .collection<WithSettlements>("coc7Characters")
    .findOne(enrolled(s, seat), { projection: { _sanitySettled: 1 } });
  if (!card) return [];
  const [table, whispers] = await Promise.all([
    rolls(storage, a, s, seat, "table"),
    rolls(storage, a, s, seat, "whisper"),
  ]);
  return [...table, ...whispers]
    .filter((r) => !card._sanitySettled?.[settlementKey(r)])
    .sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())
    .slice(0, 20);
}

export async function linkedRoll(
  storage: ModuleStorage,
  a: Access,
  s: Scenario,
  seat: Seat,
  ref: Reference,
) {
  const [roll] = await rolls(storage, a, s, seat, ref.rollChannel, ref.rollMessageId);
  if (!roll) throw new ApiError(404, "COC_SANITY_NOT_FOUND", "没有可用的本桌理智检定。");
  return roll;
}
