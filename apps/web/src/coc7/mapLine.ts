import type { Line } from "../platform/tactical-map/chat";
import { difficultyLabel, fellShort, levelLabel, type Message } from "./types";

/** A roll in a few words: what was rolled, what it came to, what it was for. */
function rolled(r: NonNullable<Message["roll"]>, author: string): string {
  const purpose = r.purpose ? ` · ${r.purpose}` : "";
  if (r.kind === "custom") return `${r.expression} = ${r.total}${purpose}`;
  // The one who rolls names the line already, unless someone else rolled for them.
  const what = `${r.characterName === author ? "" : `${r.characterName} `}${r.label}`;
  if (r.kind === "damage") return `${what} 伤害 ${r.expression} = ${r.total}${purpose}`;
  const asked = r.difficulty === "regular" ? "" : `（${difficultyLabel[r.difficulty]}）`;
  const level = `${levelLabel[r.level] ?? r.level}${fellShort(r) ? "，未达到要求" : ""}`;
  const broken = r.malfunction ? "，火器故障" : "";
  return `${what}${asked} ${r.value} / ${r.target} ${level}${broken}${purpose}`;
}

/** A message of the investigation as a line of the chat on its map. */
export function mapLine(m: Message, me: string): Line {
  const { id, createdAt: at, scene, faction } = m;
  const line = { id, at, scene, faction };
  if (m.botPrivate)
    return {
      id,
      at,
      botPrivate: true,
      mine: m.userId === me,
      kind: m.kind === "system" ? "system" : "text",
      who: m.kind === "system" ? "骰娘私回 · 仅自己" : "私聊骰娘 · 仅自己",
      text: m.content,
    };
  if (m.kind === "system") return { ...line, kind: "system", who: null, text: m.content };
  const secret = m.visibility === "keeper" ? "（暗骰，仅守密人）" : "";
  const text = m.roll
    ? rolled(m.roll, m.author) + secret
    : m.kind === "image" && m.imageUrl
      ? "〔图片〕"
      : m.content;
  return { ...line, kind: m.roll ? "roll" : "text", who: m.author, text, mine: m.userId === me };
}
