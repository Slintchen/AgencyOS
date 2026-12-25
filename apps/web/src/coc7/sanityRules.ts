import { channelOf, type ChannelKey } from "../platform/scene-chat/channels";
import { type Message, type Scenario } from "./types";

export const modeNames = {
  lucid: "清醒",
  temporary_active: "临时疯狂 · 发作中",
  temporary_latent: "临时疯狂 · 潜伏期",
  indefinite_active: "不定性疯狂 · 发作中",
  indefinite_latent: "不定性疯狂 · 潜伏期",
  permanent: "永久性疯狂",
};
export type Mode = keyof typeof modeNames;
export const hintNames = {
  permanent: "SAN 归零，建议复核永久性疯狂。",
  indefinite: "今日累计跨过五分之一，建议不定性疯狂。",
  relapse: "潜伏期再损理智，可能复发。",
  int: "单次损失至少 5 点，可检定 INT。",
  temporary: "理解真相，建议进入临时疯狂。",
  suppressed: "压抑记忆，未因此进入临时疯狂。",
  none: "",
};
export const symptoms = [
  "短暂失忆：你忘了刚才发生的事，只记得最后一个安全的地方。",
  "心因性失能：有一种感觉或动作暂时不听使唤。",
  "无差别暴力：愤怒淹没了判断，眼前的一切都像威胁。",
  "极度偏执：你坚信身边的人正在合谋伤害你。",
  "执念牵挂：眼前的人让你想起生命中最在意的人。",
  "休克昏厥：周遭的声音渐远，你失去了意识。",
  "惊慌逃窜：你只想尽快逃离这里。",
  "歇斯底里：哭喊或大笑打断了你想说的话。",
  "新发恐惧症：现场的一种事物让你极度恐惧。",
  "新发狂躁症：你难以抗拒反复做某件事的冲动。",
];
type Day = { gameDay: number; dayStartSan: number; dayLoss: number };
export type SanityView = Day & {
  characterId: string;
  version: number;
  san: number;
  threshold: number;
  mode: Mode;
  episode?: { totalHours?: number; elapsedHours: number };
  bout?: { kind: "realtime" | "summary"; rounds?: number; hours?: number };
  conditions: string[];
  history: Day[];
  sourceLosses?: Record<string, number>;
};
export type SanityData = { gameDay: number; cards: SanityView[] };
export type DayReceipt = {
  operationId: string;
  complete: boolean;
  day: number;
  cards: { characterId: string; status: "done" | "conflict" | "pending" | "skipped" }[];
};
export type Receipt = {
  card: SanityView;
  value?: number;
  target?: number;
  success?: boolean;
  rawLoss?: number;
  suggestedLoss?: number;
  actualLoss?: number;
  before?: number;
  hint?: keyof typeof hintNames;
};
export type Seat = Scenario["participants"][number];
export function visibleSeats(
  scenario: Pick<Scenario, "keeperId" | "participants">,
  me: string,
  cards: SanityView[],
) {
  return scenario.participants.flatMap((seat) => {
    if (scenario.keeperId !== me && seat.userId !== me) return [];
    const card = cards.find((c) => c.characterId === seat.characterId);
    return card ? [{ seat, card }] : [];
  });
}

export type RollChoice = Pick<
  NonNullable<Message["roll"]> & { kind: "sanity" },
  "value" | "target" | "level" | "success" | "purpose"
> & { id: string };
type RollMessage = Omit<Message, "userId"> & {
  userId?: string;
  senderId?: string;
  recipientId?: string;
};
/** A whisper thread is never treated as a public channel, not even when scene/faction are absent. */
export function eligibleRolls(
  items: RollMessage[],
  seat: Seat,
  keeper: string,
  to: ChannelKey | "whisper",
) {
  return items.flatMap((m): RollChoice[] => {
    const r = m.roll;
    if (
      m.kind !== "roll" ||
      m.retractedAt ||
      m.npcId ||
      m.visibility === "keeper" ||
      (m.characterId !== undefined && m.characterId !== seat.characterId) ||
      r?.kind !== "sanity" ||
      r.characterId !== seat.characterId ||
      !Number.isInteger(r.value) ||
      r.value < 1 ||
      r.value > 100 ||
      !Number.isInteger(r.target) ||
      r.target < 0 ||
      r.target > 99 ||
      r.difficulty !== "regular" ||
      r.bonus !== 0 ||
      r.combatId ||
      r.attackId ||
      r.opposedId ||
      r.pushOf ||
      r.pushed ||
      r.pushRequest ||
      r.luck
    )
      return [];
    if (to === "whisper") {
      if (!(
        (m.senderId === seat.userId && m.recipientId === keeper) ||
        (m.senderId === keeper && m.recipientId === seat.userId)
      ))
        return [];
    } else if (
      m.senderId ||
      m.recipientId ||
      (m.userId !== seat.userId && m.userId !== keeper) ||
      channelOf(m) !== to
    )
      return [];
    return [
      {
        id: m.id,
        value: r.value,
        target: r.target,
        level: r.level,
        success: r.success,
        purpose: r.purpose,
      },
    ];
  });
}

type Bounds = [number, number];
function bounds(formula: string): Bounds {
  if (/^\d{1,3}$/.test(formula)) return [+formula, +formula];
  const parts = /^([1-9]|10)d([2-9]|[1-9]\d|100)(?:\+(\d{1,2}))?$/i.exec(formula);
  if (!parts)
    throw new Error("损失可填 0–999 或 1D6、2D10+1 等骰式（1–10 枚、2–100 面，加值至多 99）。");
  const n = Number(parts[1]),
    plus = Number(parts[3] ?? 0);
  return [n + plus, n * Number(parts[2]) + plus];
}
export function optionalNumber(form: FormData, field: string) {
  const raw = form.get(field);
  return raw ? Number(raw) : undefined;
}
export function text(form: FormData, field: string) {
  return String(form.get(field) ?? "").trim() || undefined;
}
export function lossPlan(form: FormData, card: SanityView, rolls: RollChoice[]) {
  const rollMessageId = text(form, "rollMessageId"),
    roll = rolls.find((r) => r.id === rollMessageId);
  if (rollMessageId && !roll) throw new Error("原骰不在当前列表，请重新选择。");
  const successLoss = text(form, "successLoss") ?? "",
    failureLoss = text(form, "failureLoss") ?? "";
  const yes = bounds(successLoss),
    no = bounds(failureLoss);
  const fumble = roll?.level === "fumble";
  const raw: Bounds = !roll
    ? [Math.min(yes[0], no[0]), Math.max(yes[1], no[1])]
    : fumble
      ? [no[1], no[1]]
      : roll.success
        ? yes
        : no;
  const sourceKey = text(form, "sourceKey"),
    sourceCap = optionalNumber(form, "sourceCap"),
    overrideLoss = optionalNumber(form, "overrideLoss");
  if (
    sourceKey &&
    (/[.$]/.test(sourceKey) || sourceKey.includes("\0") || sourceKey in Object.prototype)
  )
    throw new Error("请换用不含点号、美元符号的普通恐怖源代号。");
  if (!sourceKey && sourceCap !== undefined) throw new Error("使用单源上限需填写恐怖源代号。");
  const prior =
    sourceKey && card.sourceLosses && Object.hasOwn(card.sourceLosses, sourceKey)
      ? card.sourceLosses[sourceKey]
      : 0;
  const remain = sourceCap === undefined ? Infinity : Math.max(0, sourceCap - prior);
  const loss = raw.map((n) => Math.min(card.san, overrideLoss ?? Math.min(remain, n)));
  const range = (a: number, b: number) => (a === b ? String(a) : `${a}–${b}`);
  const forecast = [
    !roll ? "KP 代掷" : fumble ? "大失败取最大值" : roll.success ? "成功" : "失败",
    `原始损失 ${range(...raw)}`,
    sourceKey && `同源累计 ${prior}${sourceCap !== undefined ? `，剩余额度 ${remain}` : ""}`,
    `${overrideLoss !== undefined ? "指定" : "预计"}扣除 ${range(loss[0], loss[1])} 点`,
    `SAN ${card.san} → ${range(card.san - loss[1], card.san - loss[0])}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    forecast,
    fields: {
      characterId: card.characterId,
      version: card.version,
      rollMessageId,
      successLoss,
      failureLoss,
      sourceKey,
      sourceCap,
      overrideLoss,
      reason: text(form, "reason"),
    },
  };
}

export function episodeFields(form: FormData, card: SanityView) {
  const mode = text(form, "mode")!,
    temporary = mode.startsWith("temporary_"),
    active = mode.endsWith("_active");
  const boutKind = active ? text(form, "boutKind") : undefined;
  const duration = (name: string) =>
    form.get(name + "Roll") ? "roll" : optionalNumber(form, name);
  return {
    version: card.version,
    mode,
    boutKind,
    totalHours:
      temporary && !card.mode.startsWith("temporary_") ? duration("totalHours") : undefined,
    elapsedHours: temporary ? optionalNumber(form, "elapsedHours") : undefined,
    duration: active && !(temporary && boutKind === "summary") ? duration("duration") : undefined,
    text: text(form, "text"),
    reason: text(form, "reason"),
    audience: text(form, "audience") ?? "keeper",
  };
}
export function dayFields(data: SanityData, resume?: DayReceipt, conflicts = false) {
  const cards = data.cards
    .filter(
      (c) =>
        !resume ||
        (conflicts &&
          resume.cards.some((r) => r.characterId === c.characterId && r.status === "conflict")),
    )
    .map(({ characterId, version }) => ({ characterId, version }));
  if (resume && conflicts && !cards.length) throw new Error("冲突卡已不在当前名单，请刷新后核对。");
  return resume ? { resumeOf: resume.operationId, cards } : { gameDay: data.gameDay, cards };
}
