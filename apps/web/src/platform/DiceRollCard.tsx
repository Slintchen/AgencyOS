import { dateTime } from "../api";
import { diceVisibilityLabels, formatDiceTerm } from "./helpers";
import { SceneLabel } from "./scene-chat/SceneLabel";
import type { DiceRoll } from "./types";

/**
 * Renders a platform dice roll (`DiceRoll`): expression, faces (kept vs dropped), modifier, total,
 * visibility, and adjustments. Never judges rule success or failure.
 */
export function DiceRollCard({ roll, actorLabel }: { roll: DiceRoll; actorLabel?: string | null }) {
  const finalResult = [...roll.adjustments].reverse().find((a) => a.result !== null)?.result?.to;
  return (
    <div className="p-msg roll">
      <div className="p-msg-head">
        <b>{actorLabel || "掷骰"}</b>
        <span>{roll.expression}</span>
        {roll.purpose && <span>· {roll.purpose}</span>}
        <SceneLabel scene={roll.scene} />
        <span className="p-badge">
          {roll.scene && roll.visibility === "table"
            ? "频道内可见"
            : (diceVisibilityLabels[roll.visibility] ?? roll.visibility)}
        </span>
        <span style={{ marginLeft: "auto" }}>{dateTime(roll.createdAt)}</span>
      </div>
      <div className="p-dice-faces">
        {roll.terms.map((term, ti) => (
          <span
            key={ti}
            style={{ display: "inline-flex", alignItems: "center", gap: 4, marginRight: 6 }}
          >
            <small style={{ color: "var(--p-subtle)" }}>{formatDiceTerm(term, ti)}:</small>
            {term.faces.map((face, fi) => (
              <span key={fi} className={`p-die ${term.kept[fi] ? "" : "dropped"}`}>
                {face}
              </span>
            ))}
          </span>
        ))}
        {roll.modifier !== 0 && (
          <span className="p-chip">
            修正 {roll.modifier > 0 ? `+${roll.modifier}` : roll.modifier}
          </span>
        )}
        <span className="p-badge accent">
          {finalResult !== undefined ? `最终 ${finalResult}` : `总计 ${roll.total}`}
        </span>
      </div>
      {roll.adjustments.length > 0 && (
        <div style={{ marginTop: 8, fontSize: 12, color: "var(--p-muted)" }}>
          {roll.adjustments.map((adj) => (
            <div key={adj.id}>
              调整（{adj.purpose || "修正"}）：
              {adj.faces.map((f) => `#${f.term + 1}[${f.index + 1}] ${f.from}→${f.to}`).join("，")}
              {adj.result ? ` · 结果 ${adj.result.from}→${adj.result.to}` : ""}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
