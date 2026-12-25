import { factionKey, mayShow, sceneKey, type ChannelTo } from "../platform/scene-chat/channels";
import type { TableChannels } from "../platform/types";
import type { LinkOutcome } from "./opposedLinkRules";
import type { Card, Catalog, Scenario } from "./types";

export const positions = { first: "甲方", second: "乙方" } as const;
export type Position = keyof typeof positions;
export const stages = {
  pending_rolls: "等待掷骰",
  pending_luck: "等待燃运或确认",
  tie_pending_kp: "等待 KP 裁定",
  resolved: "已结算",
  cancelled: "已取消",
};
export type SideView = {
  hidden: boolean;
  canRoll: boolean;
  canConfirm: boolean;
  canLuck: boolean;
  name?: string;
  label?: string;
  target?: number;
  difficulty?: string;
  bonus?: number;
  value?: number;
  level?: string;
  passed?: boolean;
  messageId?: string;
  luckSpent?: number;
  confirmed?: boolean;
  tieValue?: number;
};
export type Match = ChannelTo & {
  id: string;
  scenarioId: string;
  title: string;
  version: number;
  round: number;
  status: keyof typeof stages;
  first: SideView;
  second: SideView;
  outcome?: LinkOutcome;
  note?: string;
  revealed: boolean;
};
export type Command =
  | { action: "roll" | "confirm"; side: Position }
  | { action: "tie_break" | "cancel" | "reveal" }
  | { action: "rule"; outcome: LinkOutcome; note?: string };

export type OpposedNpc = {
  id: string;
  name: string;
  stats: Record<string, number>;
  skills: { id: string; name: string; value: number }[];
};
type Check = { kind: "skill" | "attribute"; key: string; label: string };
export type Actor = { id: string; name: string; checks: Check[] } & (
  { type: "investigator"; mine: boolean } | { type: "npc" | "environment" }
);

/** No card lookups for another player. The catalogue offers keys, never guessed skill values. */
export function actorsFor(
  scenario: Pick<Scenario, "keeperId" | "participants">,
  me: string,
  cards: Pick<Card, "id" | "skills" | "stats">[],
  catalog: Pick<Catalog, "statKeys" | "statNames" | "skills">,
  npcs: OpposedNpc[],
): Actor[] {
  const keeper = scenario.keeperId === me;
  function checks(card?: Pick<Card, "skills" | "stats"> | OpposedNpc): Check[] {
    const options: Check[] = [];
    for (const key of catalog.statKeys) {
      const value = card?.stats[key];
      if (!card || value !== undefined)
        options.push({
          kind: "attribute",
          key,
          label: catalog.statNames[key] + (value === undefined ? "" : ` · ${value}`),
        });
    }
    for (const skill of card?.skills ?? catalog.skills) {
      const specialty = "value" in skill && "specialty" in skill && skill.specialty;
      const label =
        skill.name +
        (specialty ? `（${specialty}）` : "") +
        ("value" in skill ? ` · ${skill.value}` : "");
      options.push({ kind: "skill", key: skill.id, label });
    }
    return options;
  }
  const actors: Actor[] = scenario.participants.map((p) => ({
    type: "investigator",
    id: p.characterId,
    name: `${p.characterName} · ${p.displayName}`,
    mine: p.userId === me,
    checks: checks(
      keeper || p.userId === me ? cards.find((c) => c.id === p.characterId) : undefined,
    ),
  }));
  if (keeper) {
    for (const npc of npcs)
      actors.push({ type: "npc", id: npc.id, name: `NPC · ${npc.name}`, checks: checks(npc) });
    actors.push({ type: "environment", id: "environment", name: "环境", checks: [] });
  }
  return actors;
}

export function createFields(form: FormData, actors: Actor[], keeper: boolean) {
  const field = (key: string) => String(form.get(key) ?? "").trim();
  const title = field("title");
  if (!title) throw new Error("请填写对抗标题。");
  const a = actors.find((actor) => actor.id === field("first"));
  const b = actors.find((actor) => actor.id === field("second"));
  if (!a || !b) throw new Error("请选择双方参与者。");
  if (a === b && a.type !== "environment") throw new Error("请为双方选择不同的参与者。");
  if (!keeper && (a.type !== "investigator" || b.type !== "investigator" || (!a.mine && !b.mine)))
    throw new Error("玩家只能发起本人参与的公开调查员对抗。");
  function side(pos: Position, actor: Actor) {
    const modifiers = {
      difficulty: field(pos + "Difficulty"),
      bonus: Number(field(pos + "Bonus")),
      hidden: keeper && form.has(pos + "Hidden"),
    };
    if (actor.type === "environment") {
      const name = field(pos + "Name"),
        raw = field(pos + "Target"),
        target = Number(raw);
      if (!name || !raw || !Number.isInteger(target) || target < 0 || target > 999)
        throw new Error(`请填写${positions[pos]}环境名称和 0–999 的整数目标值。`);
      return { type: actor.type, name, target, ...modifiers };
    }
    const choice = actor.checks.find((c) => `${c.kind}:${c.key}` === field(pos + "Check"));
    if (!choice) throw new Error(`请为${positions[pos]}选择有效的技能或属性。`);
    return {
      type: actor.type,
      ...(actor.type === "npc" ? { npcId: actor.id } : { characterId: actor.id }),
      kind: choice.kind,
      key: choice.key,
      ...modifiers,
    };
  }
  return { title, first: side("first", a), second: side("second", b) };
}

export function channelKey(match: ChannelTo) {
  return match.scene ? sceneKey(match.scene) : match.faction ? factionKey(match.faction) : "table";
}

/** A projection is never merged with a previous one: a missing field can mean revoked access. */
export function visibleMatches(
  rows: Match[],
  scenarioId: string,
  keeper: boolean,
  channels: TableChannels,
): Match[] {
  return rows
    .filter(
      (m) =>
        m.scenarioId === scenarioId &&
        mayShow(
          { scene: m.scene ? { id: m.scene, name: "" } : undefined, faction: m.faction },
          channels,
          { secrets: keeper, ended: false },
        ),
    )
    .flatMap((m) => {
      if (keeper || !(m.first.hidden || m.second.hidden)) return [m];
      if (m.first.hidden && m.second.hidden) return [];
      const redact = (s: SideView): SideView =>
        s.hidden
          ? { hidden: true, canRoll: false, canLuck: false, canConfirm: false }
          : { ...s, tieValue: undefined };
      return [
        {
          ...m,
          title: "暗骰对抗",
          round: 1,
          outcome: m.note === undefined ? undefined : m.outcome,
          first: redact(m.first),
          second: redact(m.second),
        },
      ];
    });
}

export function commandState(m: Match, keeper: boolean) {
  const hidden = m.first.hidden || m.second.hidden;
  const active = m.status !== "resolved" && m.status !== "cancelled";
  return {
    active,
    // The server includes note (even an empty string) only after a manual ruling.
    canRule: keeper && m.status !== "cancelled" && m.note === undefined,
    canCancel: keeper && active,
    canBreakTie: keeper && m.status === "tie_pending_kp",
    canReveal:
      keeper &&
      hidden &&
      !m.revealed &&
      m.status !== "cancelled" &&
      !!m.first.value &&
      !!m.second.value,
    status:
      hidden && !keeper && !m.outcome && m.status !== "cancelled" ? "暗骰未揭示" : stages[m.status],
  };
}

export function luckLimit(side: SideView, luck: number) {
  if (
    !side.canLuck ||
    side.hidden ||
    side.level === "fumble" ||
    side.level === "critical" ||
    !side.messageId ||
    side.confirmed ||
    side.luckSpent ||
    !side.value
  )
    return 0;
  return Math.max(0, Math.min(side.value - 2, luck));
}

/** Snapshot everything, including the path and version, before a possible lost receipt. */
export function requestFor(path: string, fields: object) {
  return { path, body: JSON.stringify({ ...fields, operationId: crypto.randomUUID() }) };
}

export function retryOriginal(status: number, code?: string) {
  return !status || status >= 500 || status === 408 || code === "COC_LUCK_PENDING";
}
