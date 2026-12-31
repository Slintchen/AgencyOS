import { useState } from "react";
import type { Actor, Combat } from "./CombatPanel";

export const modeNames = { manual: "半自动", narrative: "纯口胡", auto: "NPC 自律" };
export const conditions = { normal: "正常", unconscious: "昏迷", dying: "濒死", dead: "死亡" };
type Controls = {
  mobile?: boolean;
  busy: boolean;
  enabled: boolean;
  command: (action: string, extra?: Record<string, unknown>) => Promise<void>;
};

export function KeeperConsole({
  combat: s,
  autoCombat,
  ...controls
}: Controls & {
  combat: Combat;
  autoCombat: boolean;
}) {
  const { busy, enabled, command } = controls;
  const [target, setTarget] = useState("");
  const actor = s.actors.find((a) => a.key === target);
  const current = s.actors.find((a) => a.key === s.order[s.index]);
  const narrative = s.mode === "narrative";
  function switchTo(mode: Combat["mode"]) {
    if (
      mode === "narrative" &&
      s.pending &&
      !window.confirm(
        s.pending.fireMode
          ? "改由 KP 口头裁定连射？已掷骰、已确认的耗弹、伤害和幸运消耗保留；本组与余组不再自动结算，切回后也不会恢复。"
          : "把当前攻击交给 KP 口头裁定？已掷骰、弹药和幸运消耗保留，不再自动结算伤害。切回后也不会恢复此攻击。",
      )
    )
      return;
    if (narrative && !window.confirm("恢复规则结算？若已不足两个阵营能行动，战斗可能立即结束。"))
      return;
    void command("mode", { mode });
  }
  return (
    <section className="abyss-keeper-console" aria-label="KP 战斗控制台">
      <b>KP 战斗控制台</b>
      <div className="abyss-actions" role="group" aria-label="切换战斗模式">
        {(["manual", "narrative", "auto"] as const).map((mode) => {
          if ((mode === "auto" && !autoCombat) || (mode === "narrative" && !enabled)) return null;
          return (
            <button
              type="button"
              key={mode}
              aria-pressed={s.mode === mode}
              disabled={busy || s.mode === mode}
              onClick={() => switchTo(mode)}
            >
              {mode === "manual" && s.mode === "auto" ? "接管 · 半自动" : modeNames[mode]}
            </button>
          );
        })}
      </div>
      {s.mode === "manual" && <small>KP 操控 NPC，系统处理掷骰和伤害。</small>}
      <details>
        <summary>{enabled ? "调整 HP、属性与状态" : "状态与排障"}</summary>
        {controls.mobile && current && !target && (
          <button type="button" disabled={busy} onClick={() => setTarget(current.key)}>
            选当前行动者 · {current.name}
          </button>
        )}
        <label>
          裁定对象
          <select value={target} disabled={busy} onChange={(e) => setTarget(e.target.value)}>
            <option value="">选择参战角色</option>
            {s.actors.map((a) => (
              <option key={a.key} value={a.key}>
                {a.name} · {a.side} · HP {a.hp}/{a.hpMax}
              </option>
            ))}
          </select>
        </label>
        {actor && (
          <Ruling key={`${actor.key}:${s.version}`} actor={actor} combat={s} {...controls} />
        )}
      </details>
      <form
        className="abyss-form"
        key={`${s.round}:${s.index}:${s.order[s.index]}`}
        onSubmit={(e) => {
          e.preventDefault();
          const reason = new FormData(e.currentTarget).get("note");
          void command("next", reason ? { reason } : {});
        }}
      >
        {narrative && (
          <label>
            行动记录（可选）
            <input
              name="note"
              maxLength={500}
              placeholder={`${s.actors.find((a) => a.key === s.order[s.index])?.name} 做了什么？`}
            />
          </label>
        )}
        <div className="abyss-actions">
          <button disabled={busy || !!s.pending?.fireMode || (!!s.pending && !s.autoPaused)}>
            {s.autoPaused ? "继续自律" : narrative ? "记录并推进" : "跳过当前行动"}
          </button>
          <button
            type="button"
            disabled={busy || !!s.pending}
            onClick={() => {
              if (window.confirm("结束战斗并返回调查？")) void command("end");
            }}
          >
            结束战斗
          </button>
        </div>
      </form>
    </section>
  );
}

const numbers = [
  ["hp", "当前 HP", 0, 9999],
  ["hpMax", "HP 上限", 1, 9999],
  ["armor", "护甲", 0, 999],
  ["dex", "敏捷 DEX", 0, 999],
  ["dodge", "闪避", 0, 999],
  ["attacks", "每轮攻击数", 1, 10],
] as const;

// Mount a fresh draft for each actor and combat revision. Never submit a stale
// field from a different combatant or mix an attack target with a keeper ruling.
function Ruling({
  actor: a,
  combat,
  mobile,
  enabled,
  busy,
  command,
}: Controls & { actor: Actor; combat: Combat }) {
  const [condition, setCondition] = useState(a.condition);
  const [major, setMajor] = useState(a.major);
  const [reason, setReason] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const changes: Record<string, unknown> = {};
  for (const [k] of numbers) {
    if (values[k] !== undefined && Number(values[k]) !== a[k]) changes[k] = Number(values[k]);
  }
  if (condition !== a.condition) changes.condition = condition;
  if (major !== a.major) changes.major = major;
  const max = Number(values.hpMax ?? a.hpMax);
  const hp = Number(values.hp ?? a.hp);
  const ruling = { target: a.key, reason: reason.trim() };
  return (
    <form
      className="abyss-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (enabled) void command("adjust", { ...ruling, changes });
        else void command("condition", { ...ruling, condition });
      }}
    >
      {enabled && (
        <>
          {mobile && (
            <div className="coc30-row" role="group" aria-label="调整战斗 HP 草稿">
              <button
                type="button"
                disabled={busy || hp <= 0}
                onClick={() => setValues({ ...values, hp: String(hp - 1) })}
              >
                −1 HP
              </button>
              <span aria-live="polite">
                {a.hp} → {hp}
              </span>
              <button
                type="button"
                disabled={busy || hp >= max}
                onClick={() => setValues({ ...values, hp: String(hp + 1) })}
              >
                +1 HP
              </button>
            </div>
          )}
          <div className="abyss-ruling-fields">
            {numbers.map(([k, name, min, limit]) => (
              <label key={k}>
                {name}
                <input
                  type="number"
                  required
                  min={min}
                  max={k === "hp" ? max : limit}
                  disabled={busy || (k === "hpMax" && a.kind !== "npc")}
                  value={values[k] ?? a[k] ?? ""}
                  onChange={(e) => setValues({ ...values, [k]: e.target.value })}
                />
              </label>
            ))}
          </div>
          {hp > max && <small role="alert">当前 HP 不能超过上限。</small>}
          <small>生命、状态和重伤写回档案。其他属性仅本场有效，敏捷在下次排序时生效。</small>
          <label>
            <input type="checkbox" checked={major} onChange={(e) => setMajor(e.target.checked)} />{" "}
            重伤
          </label>
        </>
      )}
      <label>
        状态
        <select
          value={condition}
          onChange={(e) => setCondition(e.target.value as Actor["condition"])}
        >
          {Object.entries(conditions).map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        裁定原因（发到战斗频道）
        <input
          required
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      {enabled && combat.pending && (
        <small>当前攻击仍待处理。若要自行结算伤害，请先切换纯口胡。</small>
      )}
      {enabled && combat.mode === "auto" && <small>保存后暂停 NPC 自律。</small>}
      {enabled && combat.mode !== "narrative" && (hp === 0 || condition !== "normal") && (
        <small>若只剩一个阵营能行动，战斗会结束。要保留战斗轮，请先切到纯口胡。</small>
      )}
      <button
        className="abyss-primary"
        disabled={busy || !ruling.reason || (enabled && (!Object.keys(changes).length || hp > max))}
      >
        保存裁定 · {a.name}
      </button>
      {a.weapons?.some((w) => w.slot === a.weapon && w.jammed) && (
        <button
          type="button"
          disabled={busy || !ruling.reason}
          onClick={() => void command("repair", ruling)}
        >
          确认当前武器已排除故障
        </button>
      )}
    </form>
  );
}
