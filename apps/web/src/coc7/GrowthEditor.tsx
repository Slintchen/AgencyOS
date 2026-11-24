import { useState } from "react";
import type { FormEvent } from "react";
import { post } from "../api";
import { clearDraft, useDraftBusy, useDraftScope, useDraftState } from "../drafts";
import { CocDraftNotice, CocError, CocModal } from "./shared";
import type { Card } from "./types";

export function GrowthEditor({
  card,
  scenarioId,
  close,
  saved,
}: {
  card: Card;
  scenarioId: string;
  close: () => void;
  saved: () => void;
}) {
  const scope = useDraftScope(`coc-growth:${scenarioId}:${card.id}`);
  const [chosenId, setSkill] = useDraftState(
      scope,
      "skillId",
      card.skills.find((s) => s.id === "left-30")?.id ?? card.skills[0].id,
    ),
    [mode, setMode] = useDraftState<"check" | "direct">(scope, "mode", "check"),
    [amount, setAmount] = useDraftState(scope, "amount", 1),
    [reason, setReason] = useDraftState(scope, "reason", ""),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useDraftBusy(scope),
    [error, setError] = useState(""),
    [operationId] = useState(() => crypto.randomUUID());
  // The drafted skill may be gone from the sheet.
  const skill = card.skills.find((s) => s.id === chosenId) ?? card.skills[0],
    skillId = skill.id,
    forbidden = ["left-25", "left-26"].includes(skillId);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await post("/coc7/characters/" + card.id + "/growth", {
        scenarioId,
        version: card.version,
        operationId,
        skillId,
        mode,
        ...(mode === "direct" ? { amount } : {}),
        reason,
        experienceConfirmed: confirmed,
      });
      clearDraft(scope);
      saved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <CocModal
      title={"添加成长 · " + card.profile.name}
      close={() => {
        if (!busy) close();
      }}
    >
      <form onSubmit={submit}>
        <CocDraftNotice scope={scope} locked={busy} />
        <label>
          成长技能
          <select
            value={skillId}
            onChange={(e) => {
              setSkill(e.target.value);
              setConfirmed(false);
            }}
          >
            {card.skills.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.specialty ? "（" + s.specialty + "）" : ""} · {s.value}%
              </option>
            ))}
          </select>
        </label>
        <label>
          成长方式
          <select value={mode} onChange={(e) => setMode(e.target.value as "check" | "direct")}>
            <option value="check">按规则掷成长骰</option>
            <option value="direct">KP 直接增加点数</option>
          </select>
        </label>
        {mode === "check" ? (
          <div className="abyss-point-rule">
            <p>
              D100 高于当前技能值 {skill.value}，或掷出 96～100，即增加 1D10 点。技能可超过 100。
            </p>
            {forbidden ? (
              <p className="abyss-error">
                信用评级和克苏鲁神话不能进行成长检定，请使用 KP 直接加点。
              </p>
            ) : (
              <label className="abyss-check">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                我确认该技能有一次尚未使用的成长机会
              </label>
            )}
          </div>
        ) : (
          <label>
            增加点数
            <input
              type="number"
              min={1}
              max={99}
              required
              value={amount}
              onChange={(e) => setAmount(Number(e.target.value))}
            />
          </label>
        )}
        <label>
          成长原因
          <input
            required
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="例如：成功破解了古老的密码"
          />
        </label>
        <p className="abyss-muted">
          结果与原因将公开记录在本次调查的聊天中。普通技能首次成长至 90% 时，自动掷 2D6 恢复理智。
        </p>
        <CocError error={error} />
        <button
          className="abyss-primary"
          disabled={busy || (mode === "check" && (forbidden || !confirmed))}
        >
          {busy ? "正在记录…" : mode === "check" ? "掷成长骰并公告" : "确认加点并公告"}
        </button>
      </form>
    </CocModal>
  );
}
