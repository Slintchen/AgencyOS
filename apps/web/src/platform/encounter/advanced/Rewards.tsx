import { useState } from "react";
import { Note, Review, type Controls } from "./Controls";
import { outcomes, rewardPreview, type Difficulty, type Outcome } from "./model";

export function Rewards({ data, ...controls }: Controls & { data: Difficulty }) {
  const { snapshot: s } = controls;
  return (
    <details>
      <summary>难度与奖励 · {data.rating}</summary>
      <div className="enc-stack">
        <p>难度与经验为可选估算，以主持裁定为准；只登记结果和经验，不自动写卡。</p>
        <div className="enc-tile">
          <strong>
            {data.edition} · {data.partySize} 名玩家角色 · {data.enemies} 名敌人
          </strong>
          <span>
            基础 {data.baseXp} XP · 难度估算 {data.adjustedXp} XP（×{data.multiplier}）
          </span>
          {!!data.thresholds.length && (
            <small>
              {data.edition === "2014" ? "难度下限" : "预算上限"} ·{" "}
              {data.thresholds.map((t) => `${t.label} ${t.xp} XP`).join(" / ")}
            </small>
          )}
          {data.warnings.map((text, i) => (
            <p key={i} role="alert">
              {text}
            </p>
          ))}
        </div>
        {data.settled ? (
          <strong>本场已结算</strong>
        ) : !s.current && data.canSettle ? (
          <Settle key={data.estimateKey} {...controls} baseXp={data.baseXp} />
        ) : (
          <small>战斗结束且有可分配的玩家角色时，可结算本场奖励。</small>
        )}
        <strong>主持账本 · {data.ledger.length}</strong>
        {data.ledger.length > 0 && (
          <ol className="enc-history" aria-label="主持账本">
            {data.ledger.map((row) => (
              <li key={row.version}>
                <div>
                  {outcomes[row.outcome]} · 共 {row.totalXp} XP · {row.partySize} 人每人{" "}
                  {row.perCharacter} XP，余 {row.remainder} XP
                </div>
                <small>
                  {row.edition} · 第 {row.round} 轮 · 基础 {row.baseXp} XP ·{" "}
                  <time dateTime={row.at}>{new Date(row.at).toLocaleString("zh-CN")}</time>
                </small>
                <div>{row.note}</div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </details>
  );
}

function Settle({ baseXp, ...controls }: Controls & { baseXp: number }) {
  const [outcome, setOutcome] = useState<Outcome>("victory");
  const [xp, setXp] = useState(String(baseXp));
  const [note, setNote] = useState("");
  return (
    <div className="enc-tile">
      <p>
        每场仅一次，按结束时仍在场的玩家角色分摊。默认填入基础经验，难度倍率不计入奖励。请核对战果与总额。
      </p>
      <div className="enc-grid">
        <label className="enc-stack">
          战斗结果
          <select
            className="p-select"
            aria-label="战斗结果"
            value={outcome}
            onChange={(e) => setOutcome(e.target.value as Outcome)}
          >
            {Object.entries(outcomes).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="enc-stack">
          总经验
          <input
            className="p-input"
            aria-label="总经验"
            inputMode="numeric"
            value={xp}
            maxLength={8}
            onChange={(e) => setXp(e.target.value)}
          />
        </label>
      </div>
      <Note label="结算说明" value={note} change={setNote} />
      <Review
        {...controls}
        label="奖励"
        preview={rewardPreview(controls.snapshot, outcome, xp, note)}
      />
    </div>
  );
}
