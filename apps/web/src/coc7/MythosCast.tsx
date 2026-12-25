import { useState } from "react";
import { Amount, MythosCostFields, SanCost } from "./MythosCostFields";
import { canPush, knownCosts, resultSummary, studyPreview } from "./mythosCost";
import type { MythosEntry, MythosProgress, MythosSheet } from "./mythos";
import "./mythosCost.css";

export { MythosNpcCast, useMythosNpcSession } from "./MythosCostNpc";

type Props = {
  sheet: MythosSheet;
  entry: MythosEntry;
  kp: boolean;
  busy: boolean;
  readOnly: boolean;
  submit: (path: "cast" | "study" | "entries", body: Record<string, unknown>) => void;
};
type Editor = Props & { progress: MythosProgress };

function target({ sheet, entry }: Props) {
  return { characterId: sheet.characterId, entryId: entry.id, version: sheet.version };
}

function Study(props: Editor) {
  const { sheet, entry, submit, kp } = props;
  const [stage, setStage] = useState<"initial_read" | "full_study">("initial_read");
  const [gain, setGain] = useState(entry.cmiInitial ?? 0);
  const [sanCost, setSanCost] = useState(entry.sanCost ?? "0");
  const quote = studyPreview(sheet, gain, sanCost);
  return (
    <>
      <label>
        研读阶段
        <select
          value={stage}
          onChange={(e) => {
            const initial = e.target.value === "initial_read";
            setStage(initial ? "initial_read" : "full_study");
            setGain((initial ? entry.cmiInitial : entry.cmiFull) ?? 0);
            setSanCost(entry.sanCost ?? "0");
          }}
        >
          <option value="initial_read">初读</option>
          <option value="full_study">通读</option>
        </select>
      </label>
      {kp && (
        <div className="mythos-numbers">
          <Amount label="神话增量" value={gain} max={99} change={setGain} />
          <SanCost value={sanCost} change={setSanCost} />
        </div>
      )}
      {quote ? (
        <div className="mythos-quote" aria-live="polite">
          <span>
            克苏鲁神话 {sheet.mythos}% → {quote.mythos}%
          </span>
          <span>
            理智上限 {sheet.sanMax} → {quote.sanMax}
          </span>
          <span>{quote.san}</span>
        </div>
      ) : (
        <small role="alert">
          神话增量须为 0–{99 - sheet.mythos} 的整数，SAN 代价请填整数或骰式。
        </small>
      )}
      <small>未填代价暂按 0 预览。重复研读、实际增量由 KP 核定，法术另行授予。</small>
      {kp && (
        <button
          type="button"
          className="abyss-primary"
          disabled={!quote}
          onClick={() =>
            quote &&
            submit("study", {
              ...target(props),
              stage,
              gain,
              sanCost: sanCost.trim(),
            })
          }
        >
          确认研读
        </button>
      )}
    </>
  );
}

function Spell(props: Editor) {
  const { sheet, entry, submit, kp, progress } = props;
  const { mastered, requested } = progress;
  const eligible = canPush(progress);
  const [push, setPush] = useState(eligible && requested === "push");
  const [decision, setDecision] = useState("roll");
  const base = target(props);
  return (
    <>
      {requested && (
        <button type="button" onClick={() => submit("entries", { ...base, action: "cancel" })}>
          撤销申请
        </button>
      )}
      {eligible && kp && (
        <label>
          施法方式
          <select
            value={push ? "push" : "cast"}
            onChange={(e) => {
              setPush(e.target.value === "push");
              setDecision("roll");
            }}
          >
            <option value="cast">新一次施法</option>
            <option value="push">施法孤注（再次支付）</option>
          </select>
        </label>
      )}
      {eligible && <strong>施法孤注须再次支付代价。孤注失败：法术仍然生效，并有严重后果。</strong>}
      <small>
        {mastered
          ? "已掌握，免首次检定。"
          : `首次建议困难 POW（献祭前目标 ${Math.floor(sheet.pow / 2)}）。`}
        如需目标对抗，可另行掷骰或手裁。
      </small>
      {kp && (
        <label>
          {mastered ? "施法裁定" : "首次检定"}
          <select value={decision} onChange={(e) => setDecision(e.target.value)}>
            <option value="roll">{mastered ? "免检生效" : "掷困难 POW"}</option>
            <option value="success">手裁成功</option>
            <option value="failure">手裁失败</option>
          </select>
        </label>
      )}
      <MythosCostFields
        key={String(push)}
        current={sheet}
        initial={knownCosts(entry)}
        label={push ? "确认施法孤注" : "确认施法"}
        pay={
          kp
            ? (paid, checks) => submit("cast", { ...base, ...paid, ...checks, push, decision })
            : undefined
        }
      />
      {!kp && <small>仅按已知代价预览，未填项暂按 0 计。申请不扣费，实际代价由 KP 确认。</small>}
      {!kp && !requested && (
        <div className="mythos-actions">
          <button type="button" onClick={() => submit("entries", { ...base, action: "request" })}>
            申请施法
          </button>
          {eligible && (
            <button
              type="button"
              onClick={() => submit("entries", { ...base, action: "request", push: true })}
            >
              申请施法孤注
            </button>
          )}
        </div>
      )}
    </>
  );
}

export function MythosCast(props: Props) {
  const { sheet, entry, kp, busy, readOnly } = props;
  const progress = sheet.progress.find((p) => p.entryId === entry.id);
  if (!progress?.verified) return null;
  const { last, attempts, mastered, requested, initialReads, fullStudies } = progress;
  const spell = entry.kind === "spell";
  const Action = spell ? Spell : Study;
  return (
    <div className="mythos-cost">
      <b>
        {spell
          ? `本桌已付费 ${attempts} 次 · ${mastered ? "已掌握" : "未掌握"}`
          : `本桌初读 ${initialReads} 次 · 通读 ${fullStudies} 次`}
      </b>
      {last && (
        <div className="mythos-quote" role="status">
          <span>上次{resultSummary(last)}</span>
          {last.dayLoss !== undefined && (
            <small>
              结算时当日 SAN 实损 {last.dayLoss} · 五分之一阈值 {last.threshold ?? "未定"}
            </small>
          )}
        </div>
      )}
      {requested && <strong>待 KP 确认：{requested === "push" ? "施法孤注" : "施法"}申请</strong>}
      {!readOnly && (
        <fieldset disabled={busy} key={`${sheet.characterId}:${sheet.version}:${entry.id}:${kp}`}>
          <Action {...props} progress={progress} />
        </fieldset>
      )}
    </div>
  );
}
