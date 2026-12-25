import { channelOf } from "../platform/scene-chat/channels";
import type { Message } from "./types";

type Check = Pick<
  Extract<NonNullable<Message["roll"]>, { value: number }>,
  "target" | "difficulty" | "level" | "success"
>;

export type LinkRoll = {
  messageId: string;
  value: number;
  name: string;
  createdAt: string;
  check?: Check;
};

const percentile = (value: number) => Number.isInteger(value) && value >= 1 && value <= 100;

/** Both module dice and platform free rolls use `custom`. A total alone isn't a D100. */
export function linkRoll(m: Message): LinkRoll | null {
  const r = m.roll;
  if (
    m.kind !== "roll" ||
    m.retractedAt ||
    (m.visibility !== undefined && m.visibility !== "table") ||
    !r ||
    ("combatId" in r && r.combatId !== undefined) ||
    ("attackId" in r && r.attackId !== undefined) ||
    (m.scene && (!m.scene.id || m.faction)) ||
    m.faction === ""
  )
    return null;
  if (r.kind === "custom") {
    if (
      !/^1?d100$/i.test(r.expression) ||
      r.count !== 1 ||
      r.sides !== 100 ||
      !Array.isArray(r.results) ||
      r.results.length !== 1 ||
      r.results[0] !== r.total ||
      !percentile(r.total) ||
      (r.modifier !== undefined && r.modifier !== 0)
    )
      return null;
    if (r.terms !== undefined || r.diceRollId !== undefined) {
      const t = r.terms?.[0];
      if (
        !t ||
        r.terms?.length !== 1 ||
        t.sign !== 1 ||
        t.count !== 1 ||
        t.sides !== 100 ||
        t.keep != null ||
        t.faces?.length !== 1 ||
        t.faces[0] !== r.total ||
        t.kept?.length !== 1 ||
        t.kept[0] !== true
      )
        return null;
    }
    return {
      messageId: m.id,
      createdAt: m.createdAt,
      value: r.total,
      name: `${m.author} · ${r.expression}`,
    };
  }
  if ((r.kind !== "skill" && r.kind !== "attribute") || !percentile(r.value)) return null;
  return {
    messageId: m.id,
    createdAt: m.createdAt,
    value: r.value,
    name: `${r.characterName} · ${r.label}`,
    check: r,
  };
}

export function canLinkRoll(m: Message): boolean {
  return linkRoll(m) !== null;
}

/** Compare the selected snapshots, never silently adopt a Luck spend while the KP is deciding. */
export function linkChoices(first: Message, messages: Message[], selected: LinkRoll | null) {
  const channel = channelOf(first);
  const choices: LinkRoll[] = [];
  const original = linkRoll(first);
  let current = false;
  for (const m of messages) {
    if (channelOf(m) !== channel) continue;
    const roll = linkRoll(m);
    if (!roll) continue;
    if (m.id === first.id) current = roll.value === original?.value;
    else choices.push(roll);
  }
  const second = choices.find(
    (r) => r.messageId === selected?.messageId && r.value === selected.value,
  );
  return { first: current ? original : null, second, choices: choices.reverse() };
}

const levels = ["regular", "hard", "extreme", "critical"];

/** Only bare dice get a local, regular-difficulty estimate. Match CoC7 percentileResult. */
export function linkCheck(roll: LinkRoll, localTarget: string): Check | null {
  if (roll.check) return roll.check;
  const target = Number(localTarget);
  if (!/^\d+$/.test(localTarget) || !Number.isSafeInteger(target)) return null;
  const value = roll.value;
  const level =
    value === 1
      ? "critical"
      : value === 100 || (target < 50 && value >= 96)
        ? "fumble"
        : value <= Math.floor(target / 5)
          ? "extreme"
          : value <= Math.floor(target / 2)
            ? "hard"
            : value <= target
              ? "regular"
              : "failure";
  return { target, difficulty: "regular", level, success: levels.includes(level) };
}

export function linkAdvice(a: Check | null, b: Check | null) {
  if (!a || !b) return "目标值不明，不判胜负。";
  if (!a.success && !b.success) return "双方均未达标，不判胜负。";
  if (a.success !== b.success) return `仅一方达标，建议${a.success ? "甲" : "乙"}方胜。`;
  const rankA = levels.indexOf(a.level),
    rankB = levels.indexOf(b.level);
  if (rankA < 0 || rankB < 0) return "成功等级不明，不判胜负。";
  if (rankA !== rankB) return `按成功等级，建议${rankA > rankB ? "甲" : "乙"}方胜。`;
  if (a.target !== b.target) return `同级比目标值，建议${a.target > b.target ? "甲" : "乙"}方胜。`;
  return "同级且目标值相同，可自愿加赛或由 KP 直接裁定。";
}

export const linkOutcomes = {
  first: "甲方胜",
  second: "乙方胜",
  unchanged: "维持现状",
  setback: "双方受挫",
  custom: "自定义裁定",
};
export type LinkOutcome = keyof typeof linkOutcomes;

export function linkAttempt(
  first: LinkRoll,
  second: LinkRoll,
  outcome: LinkOutcome,
  note: string,
  previous?: { signature: string; operationId: string },
) {
  // Explicit allowlist: never send the KP's local targets, names or private comparison.
  const ref = ({ messageId, value }: LinkRoll) => ({ messageId, value });
  const fields = {
    first: ref(first),
    second: ref(second),
    outcome,
    ...(note.trim() && { note: note.trim() }),
  };
  const signature = JSON.stringify(fields);
  const operationId =
    previous?.signature === signature ? previous.operationId : crypto.randomUUID();
  return { signature, operationId, body: { operationId, ...fields } };
}
