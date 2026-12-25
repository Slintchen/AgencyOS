import { useState } from "react";
import type { Actor, Combat } from "./CombatPanel";
import { fireModes, intents, tactics, validVolley, type CombatControls } from "./combatAdvanced";

type Pending = NonNullable<Combat["pending"]>;

export function CombatIntent({ pending: p }: { pending: Pending }) {
  return (
    <>
      {p.intent && (
        <p>
          战技 · {intents[p.intent]}
          {p.reason && `：${p.reason}`}
        </p>
      )}
      {p.defense === "maneuver" && <p>防守方选择战技反制，效果由 KP 裁定。</p>}
      {p.segment !== undefined && <small>分段伤害 · 第 {p.segment + 1} 段</small>}
      {!!p.tactics?.length && (
        <small>
          战术：{p.tactics.map((tag) => tactics[tag]).join("、")}
          {p.tactics.includes("melee") && " · 大失败时请 KP 核对误伤"}
        </small>
      )}
      {p.fireMode && (
        <p>
          {fireModes[p.fireMode]} · 计划 {p.shots} 发 · 每组 {p.groupSize} 发
          {p.progressive && " · 累进惩罚"}
        </p>
      )}
    </>
  );
}

export function VolleyRuling({
  pending: p,
  keeper,
  attacker,
  defender,
  busy,
  command,
}: CombatControls & {
  pending: Pending;
  keeper: boolean;
  attacker?: Actor;
  defender?: Actor;
}) {
  const [fired, setFired] = useState("");
  const [hits, setHits] = useState("");
  const [impales, setImpales] = useState("0");
  const [jam, setJam] = useState(false);
  const [stop, setStop] = useState(false);
  const done = p.fired ?? 0;
  const remaining = (p.shots ?? 0) - done;
  const limit = Math.min(p.groupSize ?? 0, remaining);
  const weapon = attacker?.weapons?.find((w) => w.slot === p.weapon);
  const malfunction = !!p.attackRoll?.malfunction;
  const complete = !!(fired && hits && impales);
  const valid = complete && validVolley(limit, Number(fired), Number(hits), Number(impales));
  const ends = stop || jam || malfunction || (valid && Number(fired) < limit);
  return (
    <section className="abyss-volley" aria-label="连射分组裁定">
      <b>
        第 {(p.groupIndex ?? 0) + 1} 组 · 本组计划 {limit} 发
      </b>
      <small>
        已射 {done} / {p.shots} 发{weapon && ` · ${weapon.name} 余弹 ${weapon.rounds}`}
        {p.progressive && ` · 本组累进惩罚 ${Math.min(p.groupIndex ?? 0, 2)} 枚`}
      </small>
      <small>射手可先在聊天骰卡上燃运。请等待 KP 逐组确认耗弹和伤害。</small>
      {keeper && (
        <form
          className="abyss-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid || busy) return;
            void command("volley", {
              fired: Number(fired),
              hits: Number(hits),
              impales: Number(impales),
              ...(jam && { jam: true }),
              ...(stop && { stop: true }),
            });
          }}
        >
          <small>
            命中数包含穿刺；护甲{defender && ` ${defender.armor}`}{" "}
            逐发抵扣。故障或少射将停火，未射不扣弹。
          </small>
          <label>
            本组已射
            <input
              required
              type="number"
              min={0}
              max={limit}
              value={fired}
              onChange={(e) => setFired(e.target.value)}
            />
          </label>
          <div className="abyss-ruling-fields">
            <label>
              命中发数
              <input
                required
                type="number"
                min={0}
                max={Number(fired)}
                value={hits}
                onChange={(e) => setHits(e.target.value)}
              />
            </label>
            <label>
              穿刺发数
              <input
                required
                type="number"
                min={0}
                max={Number(hits)}
                value={impales}
                onChange={(e) => setImpales(e.target.value)}
              />
            </label>
          </div>
          <label className="abyss-check">
            <input
              type="checkbox"
              disabled={malfunction}
              checked={jam || malfunction}
              onChange={(e) => setJam(e.target.checked)}
            />
            本组故障
          </label>
          <label className="abyss-check">
            <input type="checkbox" checked={stop} onChange={(e) => setStop(e.target.checked)} />
            取消余组
          </label>
          {complete && !valid && (
            <small role="alert">请核对：0 ≤ 穿刺 ≤ 命中 ≤ 已射 ≤ {limit}，均为整数。</small>
          )}
          {valid && (
            <small>
              {ends
                ? `停火，取消剩余 ${remaining - Number(fired)} 发。`
                : remaining > limit
                  ? "结算本组并掷下一组。"
                  : "结算本组并结束连射。"}
            </small>
          )}
          <button className="abyss-primary" disabled={busy || !valid}>
            确认本组
          </button>
        </form>
      )}
    </section>
  );
}
