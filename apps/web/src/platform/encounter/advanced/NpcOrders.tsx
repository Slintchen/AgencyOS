import { useState } from "react";
import { Choice, Review, type Controls } from "./Controls";
import {
  legendaryPreview,
  pausedIssue,
  strategyPreview,
  type Legendary,
  type Strategy,
} from "./model";

export function Interrupt({ data, ...controls }: Controls & { data: Legendary[] }) {
  const { snapshot: s } = controls;
  const [key, select] = useState("");
  const [target, choose] = useState("");
  const options = data.flatMap((a) => {
    const source = s.fighters.find((f) => f.id === a.source && f.npc);
    return source
      ? [
          {
            id: `${a.source}:${a.ability}`,
            name: `${source.name} · ${a.name} · ${a.remaining}/${a.maximum}`,
            action: a,
          },
        ]
      : [];
  });
  const action = options.find((option) => option.id === key)?.action;
  const targets =
    action?.targets.flatMap((t) => {
      const victim = s.fighters.find((f) => f.id === t.id);
      return victim
        ? [{ id: t.id, name: `${victim.name} · ${victim.faction} · ${t.feet} 尺` }]
        : [];
    }) ?? [];
  return (
    <details>
      <summary>传奇与巢穴</summary>
      <div className="enc-tile">
        <p>
          手动模式下，在其他角色回合由主持人决定触发时机。确认后自动掷骰结算，请勿在桌卡重复扣血。
        </p>
        {!options.length ? (
          <small>没有配置回合外动作的参战 NPC。</small>
        ) : (
          <>
            <Choice
              label="回合外动作"
              value={key}
              select={(id) => {
                select(id);
                choose("");
              }}
              options={options}
            />
            {action && (
              <>
                <strong>
                  射程 {action.range} 尺 · 本轮剩余 {action.remaining}/{action.maximum}
                </strong>
                <span>{action.description}</span>
                {action.available && (
                  <Choice label="回合外目标" options={targets} value={target} select={choose} />
                )}
              </>
            )}
            <Review {...controls} preview={legendaryPreview(s, key, target)} label="回合外动作" />
          </>
        )}
      </div>
    </details>
  );
}

export function StrategyOrders({ data, ...controls }: Controls & { data: Strategy }) {
  const { snapshot: s } = controls;
  const [target, choose] = useState("");
  const [strategy, setStrategy] = useState("");
  const options = s.fighters.filter((f) => f.npc && data.npcs.some((n) => n.id === f.id));
  const npc = data.npcs.find((n) => n.id === target && options.some((o) => o.id === n.id));
  const active = data.options.find((o) => o.id === npc?.strategy);
  const selected = data.options.find((o) => o.id === strategy);
  return (
    <details>
      <summary>NPC 策略</summary>
      <div className="enc-tile">
        <p>
          暂停时可更改。在半自动模式下，NPC
          优先从射程内选敌；手动模式不会自动行动。修改策略不推进回合。
        </p>
        {!options.length ? (
          <small>暂无可设置策略的参战 NPC。</small>
        ) : (
          <>
            <Choice
              label="策略对象"
              value={target}
              select={(id) => {
                choose(id);
                setStrategy("");
              }}
              options={options.map((f, i) => ({
                id: f.id,
                name: `${i + 1}. ${f.name} · ${f.faction}`,
              }))}
            />
            {npc && (
              <>
                <strong>当前策略 · {active?.name ?? npc.strategy}</strong>
                <small>{active?.description}</small>
                {npc.decision && <p>上次决策 · {npc.decision}</p>}
                {!pausedIssue(s) && (
                  <>
                    <Choice
                      label="选敌策略"
                      options={data.options}
                      value={strategy}
                      select={setStrategy}
                    />
                    {selected && <span>{selected.description}</span>}
                  </>
                )}
              </>
            )}
            <Review {...controls} label="策略" preview={strategyPreview(s, target, strategy)} />
          </>
        )}
      </div>
    </details>
  );
}
