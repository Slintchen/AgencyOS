import type { Clue } from "./handbookClueModel";

const outcomeLabels = { item: "物品发放", status: "状态裁定", sanity: "理智裁定" };

export type StudioRecapData = {
  clues: Pick<Clue, "name" | "detail" | "audience" | "createdAt">[];
  outcomes: { kind: keyof typeof outcomeLabels; characterName: string; createdAt: string }[];
};

// The sealed room already contains this reader's projection. Never reopen the live handbook,
// cards or map to fill in names, recipients, missing records or other details.
export function StudioRecap({ recap, expanded }: { recap?: StudioRecapData; expanded?: boolean }) {
  if (!recap) return null;
  const clues = Array.isArray(recap.clues)
    ? recap.clues.filter(
        (clue) =>
          typeof clue?.name === "string" &&
          typeof clue.detail === "string" &&
          typeof clue.createdAt === "string" &&
          (clue.audience === "table" || clue.audience === "private"),
      )
    : [];
  const outcomes = Array.isArray(recap.outcomes)
    ? recap.outcomes.filter(
        (record) =>
          typeof record?.kind === "string" &&
          Object.hasOwn(outcomeLabels, record.kind) &&
          typeof record.characterName === "string" &&
          typeof record.createdAt === "string",
      )
    : [];
  if (!clues.length && !outcomes.length) return null;
  return (
    <details className="abyss-panel abyss-studio-chapter" open={expanded}>
      <summary>结团复盘 · 只读</summary>
      <p className="abyss-muted">
        仅列出你在本桌有权回看的记录。未裁定的建议已失效，不会补发物品或补扣理智。
      </p>
      {clues.length > 0 && (
        <section className="abyss-clue-inbox" aria-label="已发线索">
          <h4>已发线索 · {clues.length}</h4>
          <div className="abyss-clue-list">
            {clues.map(({ name, detail, audience, createdAt }, i) => (
              <article key={i}>
                <small>
                  {audience === "table" ? "全桌" : "私密"} ·{" "}
                  <time dateTime={createdAt}>{new Date(createdAt).toLocaleString()}</time>
                </small>
                <div className="abyss-clue-text">
                  <strong>{name}</strong>
                  <p>{detail || "（无说明）"}</p>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
      {outcomes.length > 0 && (
        <section className="abyss-clue-inbox" aria-label="已生效的裁定">
          <h4>已生效的裁定 · {outcomes.length}</h4>
          <div className="abyss-clue-list">
            {outcomes.map(({ kind, characterName, createdAt }, i) => (
              <article key={i}>
                <small>
                  <time dateTime={createdAt}>{new Date(createdAt).toLocaleString()}</time>
                </small>
                <div className="abyss-clue-text">
                  <strong>{outcomeLabels[kind]}</strong> · {characterName}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
    </details>
  );
}
