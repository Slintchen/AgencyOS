import type { Combat } from "../../coc7/CombatPanel";
import { conditions, modeNames } from "../../coc7/KeeperConsole";
import { useCoc } from "../../coc7/shared";
import { useTableRefresh } from "../../coc7/tableEvents";
import { ChannelLabel } from "../../platform/scene-chat/ChannelLabel";
import "./combatScreen.css";

type Props = {
  scenarioId: string;
  userId: string;
  keeper: boolean;
  locked?: boolean;
};

export default function CombatScreen({ scenarioId, userId, keeper }: Props) {
  const { data, refresh, refused, error } = useCoc<{ combat: Combat | null }>(
    `/scenarios/${scenarioId}/combat`,
  );
  useTableRefresh(scenarioId, ["combat", "room", "scenario"], () => void refresh(), 4500);

  const combat = data?.combat;
  if (refused || !combat || combat.status === "ended") {
    const state = refused
      ? "refused"
      : error
        ? "error"
        : !data
          ? "loading"
          : combat
            ? "ended"
            : "idle";
    const messages = {
      refused: "当前席位无法查看战斗。",
      error: "暂时无法同步战斗，正在重试。",
      loading: "正在同步战斗…",
      ended: "上次战斗已结束。",
      idle: "尚未进入战斗。",
    };
    return (
      <section className="companion-combat" data-state={state} role="status">
        {messages[state]}
      </section>
    );
  }

  const { actors, order, index, pending } = combat;
  const byKey = new Map(actors.map((actor) => [actor.key, actor]));
  const current = byKey.get(order[index]);
  const others = actors.filter((actor) => !order.includes(actor.key));
  return (
    <section className="companion-combat" data-state="active" aria-label="战斗轮">
      <div className="cc-layout">
        <div className="cc-turn" role="status" aria-atomic="true">
          {error && <p>同步中断，以下为上次战况。</p>}
          <ChannelLabel of={combat} />
          <b>第 {combat.round} 轮</b> · {combat.opening ? "突袭阶段" : "敏捷顺序"} ·{" "}
          {modeNames[combat.mode]}
          <h2>当前行动：{current?.name ?? "待定"}</h2>
          {pending && (
            <p>
              {byKey.get(pending.attacker)?.name ?? "攻击方"} →{" "}
              {byKey.get(pending.target)?.name ?? "防守方"}
              <br />
              {pending.phase === "response" ? "等待防守方应对" : "等待幸运结算"}
            </p>
          )}
          {combat.autoPaused && <p>NPC 自律已暂停，等待 KP 裁定。</p>}
        </div>
        <div className="cc-roster">
          <h3>先攻顺序</h3>
          <ol>
            {order.map((key, position) => {
              const actor = byKey.get(key);
              if (!actor) return null;
              const mine = !keeper && actor.kind === "investigator" && actor.ownerId === userId;
              return (
                <li key={key} aria-current={position === index ? "step" : undefined}>
                  <span className="cc-rank">{position + 1}</span>
                  <div>
                    <strong>
                      {actor.name}
                      {mine && "（我）"}
                    </strong>
                    <div>
                      {actor.side} · DEX序 {actor.initiative}
                    </div>
                    <div className="cc-condition">
                      {actor.major && "重伤 "}
                      {actor.condition !== "normal" && conditions[actor.condition]}
                      {actor.skipAttack && " 放弃下一次攻击"}
                    </div>
                  </div>
                  <div className="cc-health">
                    {position === index && <b>行动中</b>}
                    HP {actor.hp}/{actor.hpMax}
                  </div>
                </li>
              );
            })}
          </ol>
          {others.length > 0 && (
            <>
              <h3>未入序</h3>
              {others.map((actor) => (
                <p key={actor.key}>
                  {actor.name} · {actor.side} · HP {actor.hp}/{actor.hpMax}
                </p>
              ))}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
