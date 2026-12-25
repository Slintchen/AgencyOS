import {
  ApiError,
  type ChannelFields,
  type DiceRollDoc,
  type ModuleStorage,
} from "../sdk/index.js";
import type { Card, Message, Scenario } from "./api.js";
import type { Npc } from "./npc-api.js";
import type { OpposedInput, OpposedView } from "./opposed-schema.js";
import { fullSkills, statKeys, statNames, type Stats } from "./rules.js";

export const positions = ["first", "second"] as const;
export type Position = (typeof positions)[number];
type Side = OpposedInput["first"] & {
  ownerId?: string;
  name: string;
  label: string;
  target: number;
  confirmed: boolean;
  messageId?: string;
  diceId?: string;
  value?: number;
  level?: OpposedView["first"]["level"];
  passed?: boolean;
  luckSpent?: number;
  luckId?: string;
  tieValue?: number;
};
export type Opposed = ChannelFields & {
  _id: string;
  scenarioId: string;
  title: string;
  createdAt: Date;
  first: Side;
  second: Side;
  version: number;
  publicVersion: number;
  round: number;
  status: OpposedView["status"];
  outcome?: OpposedView["outcome"];
  manual?: boolean;
  note?: string;
  revealed: boolean;
  receipts: { operationId: string; fingerprint: string }[];
  ties: { first: number; second: number; dice: string[] }[];
  _luckReservation?: { operationId: string; messageId: string; version: number };
  _pendingMessages?: Message[];
  _pendingDice?: DiceRollDoc[];
};

/** Freeze the source value, not a client prediction, at the invitation. */
export async function resolveSide(
  storage: ModuleStorage,
  s: Scenario,
  input: OpposedInput["first"],
): Promise<Side> {
  const side = { ...input, confirmed: false };
  if (side.type === "environment") return { ...side, label: "环境" };
  const attribute = (stats: Partial<Stats>) => {
    const key = side.key as keyof Stats;
    if (statKeys.includes(key) && stats[key] !== undefined)
      return { label: statNames[key], target: stats[key] };
  };
  if (side.type === "npc") {
    const npc = await storage
      .collection<Npc>("coc7Npcs")
      .findOne({ _id: side.npcId, scenarioId: s._id, keeperId: s.keeperId });
    if (!npc) throw new ApiError(404, "COC_NPC", "NPC 不属于本桌。");
    const skill = npc.skills.find((k) => k.id === side.key);
    const value =
      side.kind === "attribute"
        ? attribute(npc.stats)
        : skill && { label: skill.name, target: skill.value };
    if (value) return { ...side, ...value, name: npc.name };
  } else {
    const seat = s.participants.find((p) => p.characterId === side.characterId);
    const card =
      seat &&
      (await storage.collection<Card>("coc7Characters").findOne({
        _id: side.characterId,
        ownerId: seat.userId,
        "enrollmentLocks.scenarioId": s._id,
      }));
    if (!card) throw new ApiError(404, "COC_CARD", "请选择本桌在席调查员。");
    const skill =
      side.kind === "skill" &&
      fullSkills(card.profile, card.stats, card.growth).find((k) => k.id === side.key);
    const value =
      side.kind === "attribute"
        ? attribute(card.stats)
        : skill && {
            label: skill.name + (skill.specialty ? `（${skill.specialty}）` : ""),
            target: skill.value,
          };
    if (value) return { ...side, ...value, name: card.profile.name, ownerId: card.ownerId };
  }
  throw new ApiError(400, "COC_ROLL_KEY", "请选择已填写的技能或属性。");
}

export const concealed = (o: Opposed) => !o.revealed && (o.first.hidden || o.second.hidden);
export const privateOnly = (o: Opposed) => !o.revealed && o.first.hidden && o.second.hidden;
export const active = (o: Opposed) => o.status !== "resolved" && o.status !== "cancelled";

/** A concealed roll must not even disclose its readiness via the other side's Luck window. */
export function advance(o: Opposed) {
  const { first: a, second: b } = o;
  if (!a.value || !b.value) {
    o.status =
      concealed(o) && [a, b].some((p) => !p.hidden && p.value && !p.confirmed)
        ? "pending_luck"
        : "pending_rolls";
    return;
  }
  if (!a.confirmed || !b.confirmed) {
    o.status = "pending_luck";
    return;
  }
  const ranks = { critical: 4, extreme: 3, hard: 2, regular: 1, failure: 0, fumble: -1 };
  let delta = Number(a.passed) - Number(b.passed);
  if (a.passed && b.passed && a.level && b.level)
    delta = ranks[a.level] - ranks[b.level] || a.target - b.target;
  if (!delta) o.status = "tie_pending_kp";
  else {
    o.outcome = delta > 0 ? "first" : "second";
    o.status = "resolved";
  }
}

export function opposedView(o: Opposed, scenario: Scenario, userId: string): OpposedView {
  const keeper = scenario.keeperId === userId;
  const mask = !keeper && concealed(o);
  const open = scenario.status === "active" && active(o);
  const side = (p: Side): OpposedView["first"] => {
    if (p.hidden && mask)
      return { hidden: true, canRoll: false, canConfirm: false, canLuck: false };
    const mine =
      p.type === "investigator" &&
      !p.hidden &&
      p.ownerId === userId &&
      scenario.participants.some(
        (seat) => seat.userId === userId && seat.characterId === p.characterId,
      );
    const canConfirm =
      open && (mine || keeper) && o.status === "pending_luck" && !!p.value && !p.confirmed;
    return {
      hidden: p.hidden && !o.revealed,
      canRoll: open && (mine || keeper) && !p.value,
      canConfirm,
      canLuck:
        canConfirm &&
        mine &&
        !p.luckSpent &&
        (p.value ?? 0) > 2 &&
        p.level !== "critical" &&
        p.level !== "fumble",
      type: p.type,
      name: p.name,
      difficulty: p.difficulty,
      bonus: p.bonus,
      ...(keeper || mine || p.value || p.type !== "investigator"
        ? { label: p.label, target: p.target }
        : {}),
      ...(p.type !== "environment" ? { kind: p.kind, key: p.key } : {}),
      ...(p.value
        ? { value: p.value, level: p.level, passed: p.passed, confirmed: p.confirmed }
        : {}),
      ...(p.messageId ? { messageId: p.messageId } : {}),
      ...(p.luckSpent ? { luckSpent: p.luckSpent } : {}),
      ...(!mask && p.tieValue ? { tieValue: p.tieValue } : {}),
    };
  };
  // A tie or a suggested winner can leak an unseen roll even without any numbers.
  const pending = mask && !o.manual && o.status !== "cancelled";
  const waiting = [o.first, o.second].some((p) => !p.hidden && p.value && !p.confirmed);
  return {
    id: o._id,
    scenarioId: o.scenarioId,
    title: mask ? "暗骰对抗" : o.title,
    first: side(o.first),
    second: side(o.second),
    createdAt: o.createdAt.toISOString(),
    version: keeper ? o.version : o.publicVersion,
    round: mask ? 1 : o.round,
    status: pending ? (waiting ? "pending_luck" : "pending_rolls") : o.status,
    revealed: o.revealed,
    ...(o.scene ? { scene: o.scene.id } : {}),
    ...(o.faction ? { faction: o.faction } : {}),
    ...(!pending && o.outcome ? { outcome: o.outcome } : {}),
    ...(o.manual ? { note: o.note ?? "" } : {}),
  };
}
