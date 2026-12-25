import { useState } from "react";
import type { Actor, Weapon } from "./CombatPanel";
import {
  buildAdvice,
  fireModes,
  groupPlan,
  intents,
  rangeSegment,
  suggestedGroup,
  tactics,
  type CombatControls,
  type FireMode,
  type Intent,
  type Tactic,
} from "./combatAdvanced";

type ActionProps = CombatControls & {
  actor: Actor;
  target?: Actor;
  weapon: Weapon;
  bonus: number;
};

export function Maneuver({
  actor,
  target,
  weapon,
  bonus,
  busy,
  keeper,
  command,
}: ActionProps & { keeper: boolean }) {
  const [intent, setIntent] = useState<Intent>("knockdown");
  const [reason, setReason] = useState("");
  const advice = buildAdvice(actor.build, target?.build);
  const incomplete = busy || !target || (intent === "custom" && !reason.trim());
  // Other actors' builds aren't projected to players. The server verifies these attempts.
  const canCheck = advice.eligible ?? !keeper;
  return (
    <details className="abyss-advanced">
      <summary>施展战技</summary>
      <small>{target ? advice.text : "先选择要施展战技的目标。"}</small>
      <label>
        战技意图
        <select value={intent} onChange={(e) => setIntent(e.target.value as Intent)}>
          {Object.entries(intents).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        战技说明{intent === "custom" ? "（必填）" : ""}
        <input value={reason} maxLength={400} onChange={(e) => setReason(e.target.value)} />
      </label>
      <small>
        按所选近战技能检定，后果由 KP 裁定，不自动造成武器伤害或转移装备。手裁只记录并结束行动。
      </small>
      <div className="abyss-actions">
        <button
          disabled={incomplete || !canCheck || target?.side === actor.side}
          onClick={() =>
            void command("maneuver", {
              target: target?.key,
              weapon: weapon.slot,
              bonus,
              intent,
              ...(reason.trim() && { reason: reason.trim() }),
            })
          }
        >
          发起战技
        </button>
        <button
          disabled={incomplete}
          onClick={() =>
            void command("pass", {
              reason:
                `战技手裁 · 对${target?.name}施展${intents[intent]}${reason.trim() ? `：${reason.trim()}` : ""}`.slice(
                  0,
                  500,
                ),
            })
          }
        >
          记录战技 · 交 KP 手裁
        </button>
      </div>
    </details>
  );
}

export function CounterManeuver({
  actor,
  target,
  weapon,
  busy,
  keeper,
  command,
}: CombatControls & {
  actor: Actor;
  target?: Actor;
  weapon: Weapon;
  keeper: boolean;
}) {
  const advice = buildAdvice(actor.build, target?.build);
  return (
    <>
      <small>战技反制：{advice.text} 若要手裁，请 KP 切换纯口胡。</small>
      <button
        disabled={busy || !(advice.eligible ?? !keeper)}
        onClick={() => void command("respond", { defense: "maneuver", weapon: weapon.slot })}
      >
        战技反制
      </button>
    </>
  );
}

export function FirearmActions({
  actor,
  target,
  weapon: w,
  bonus,
  range,
  busy,
  command,
}: ActionProps & { range: string }) {
  const [mode, setMode] = useState<FireMode>(w.volleyOnly ? "full_auto" : "rapid");
  const [shots, setShots] = useState("");
  const [size, setSize] = useState(String(suggestedGroup(mode, w.skill)));
  const [progressive, setProgressive] = useState(false);
  const [tags, setTags] = useState<Tactic[]>([]);
  const [aim, setAim] = useState("");
  const groups = groupPlan(Number(shots), Number(size), w.rounds);
  const segment = rangeSegment(range, w.segments);
  const noSegment = !!w.segments?.length && segment === undefined;
  const blocked =
    busy || !target || target.side === actor.side || noSegment || w.jammed || !w.rounds;
  const attack = {
    target: target?.key,
    weapon: w.slot,
    range,
    bonus,
    ...(segment !== undefined && { segment }),
    ...(tags.length && { tactics: tags }),
  };
  return (
    <>
      {w.segments?.length ? (
        <small>
          分段伤害 · {w.ranges} · {w.segments.join(" / ")}
          <br />
          {segment === undefined
            ? "该距离缺少伤害段，请交 KP 手裁。"
            : `本档：第 ${segment + 1} 段 · ${w.segments[segment]}`}
        </small>
      ) : null}
      <details className="abyss-advanced" open={w.volleyOnly || undefined}>
        <summary>射击建议</summary>
        <small>
          {w.name} · 余弹 {w.rounds}/{w.capacity} · 备用 {w.reserve}
          {w.rate && ` · 射速 ${w.rate}`}
          {w.malfunction !== undefined && ` · 故障 ${w.malfunction}`}
          {w.volleyOnly && " · 仅连射"}
        </small>
        <small>
          供 KP 参考：战术标记不代替奖惩骰。请核定射击资格、距离和修正后，在上方选择净奖惩。
        </small>
        <div className="abyss-tactics">
          {Object.entries(tactics).map(([key, label]) => {
            const tag = key as Tactic;
            return (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={tags.includes(tag)}
                  onChange={(e) =>
                    setTags(e.target.checked ? [...tags, tag] : tags.filter((x) => x !== tag))
                  }
                />
                {label}
              </label>
            );
          })}
        </div>
        {tags.includes("melee") && (
          <small>射入混战：大失败时请 KP 核对误伤，不会自动伤及同伴。</small>
        )}
        {tags.length > 1 && <small>请核对冲突与超限修正，是否改变难度由 KP 决定。</small>}
        <label>
          射击模式
          <select
            value={mode}
            onChange={(e) => {
              const next = e.target.value as FireMode;
              setMode(next);
              setSize(String(suggestedGroup(next, w.skill)));
            }}
          >
            {Object.entries(fireModes).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="abyss-ruling-fields">
          <label>
            计划发数
            <input
              type="number"
              min={1}
              max={Math.min(100, w.rounds)}
              value={shots}
              onChange={(e) => setShots(e.target.value)}
            />
          </label>
          <label>
            每组发数
            <input
              type="number"
              min={1}
              max={100}
              value={size}
              onChange={(e) => setSize(e.target.value)}
            />
          </label>
        </div>
        <label className="abyss-check">
          <input
            type="checkbox"
            checked={progressive}
            onChange={(e) => setProgressive(e.target.checked)}
          />
          累进惩罚（0、−1、−2 封顶）
        </label>
        <small>
          {groups.length
            ? `共 ${groups.length} 组：${groups.join(" / ")} 发`
            : "发数须为正整数，最多 100 发、20 组，不能超过余弹。"}{" "}
          由 KP 逐组确认，未射不扣弹。
        </small>
        <button
          disabled={blocked || !groups.length}
          onClick={() =>
            void command("attack", {
              ...attack,
              fireMode: mode,
              shots: Number(shots),
              groupSize: Number(size),
              ...(progressive && { progressive: true }),
            })
          }
        >
          发起连射
        </button>
        <label>
          瞄准说明
          <input maxLength={500} value={aim} onChange={(e) => setAim(e.target.value)} />
        </label>
        <button
          disabled={busy || !target || target.side === actor.side || !aim.trim()}
          onClick={() =>
            void command("aim", { target: target?.key, reason: aim.trim(), tactics: ["aim"] })
          }
        >
          瞄准并结束行动
        </button>
      </details>
      {tags.length > 0 && <small>射击标记：{tags.map((tag) => tactics[tag]).join("、")}</small>}
      {w.jammed && <small>火器故障，请 KP 确认排障后再射击。</small>}
      <div className="abyss-actions">
        {!w.volleyOnly && (
          <button disabled={blocked} onClick={() => void command("attack", attack)}>
            单发射击
          </button>
        )}
        <button
          disabled={busy}
          onClick={() =>
            void command("reload", {
              weapon: w.slot,
              ...(tags.includes("quick_reload") && { tactics: ["quick_reload"] }),
            })
          }
        >
          {tags.includes("quick_reload") ? "急装弹药" : "装填弹药"}
        </button>
      </div>
    </>
  );
}
