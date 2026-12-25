import { useState } from "react";
import { amounts, entryCommand, knownEntry, type MythosEntry, type MythosSheet } from "./mythos";
import { CocError } from "./shared";
import type { MythosSession } from "./MythosSession";

const kinds = { spell: "法术", tome: "典籍" };

export function EntrySummary({ entry }: { entry: MythosEntry }) {
  return (
    <>
      <div className="mythos-heading">
        <strong>{entry.name}</strong>
        <span>
          {kinds[entry.kind]}
          {entry.category && ` · ${entry.category}`}
        </span>
      </div>
      <div className="mythos-values">
        {entry.time && <span>耗时 {entry.time}</span>}
        {amounts[entry.kind].map(
          ([key, label]) =>
            entry[key] !== undefined && (
              <span key={key}>
                {label} {entry[key]}
              </span>
            ),
        )}
        {entry.sanCost !== undefined && <span>SAN 代价 {entry.sanCost}</span>}
      </div>
      {entry.summary && <p className="mythos-notes">{entry.summary}</p>}
    </>
  );
}

type EditorProps = {
  state: MythosSession;
  sheet: MythosSheet;
  grant?: boolean;
  existing?: MythosEntry;
};

export function EntryEditor({ state, sheet, grant, existing }: EditorProps) {
  const [draft, setDraft] = useState<{ kind: MythosEntry["kind"]; version: number }>();
  const edit = (kind: MythosEntry["kind"]) => setDraft({ kind, version: sheet.version });
  const [error, setError] = useState("");
  const prefix = grant ? "授予" : "新增";
  if (!draft)
    return (
      <div className="mythos-actions">
        {existing ? (
          <>
            <button type="button" onClick={() => edit(existing.kind)}>
              {grant ? "核验条目" : "编辑自填条目"}
            </button>
            {!grant && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(`从人物卡移除「${existing.name}」？`))
                    state.submit("", {
                      action: "remove",
                      version: sheet.version,
                      entryId: existing.id,
                    });
                }}
              >
                移除
              </button>
            )}
          </>
        ) : (
          <>
            <button type="button" onClick={() => edit("spell")}>
              {prefix}法术
            </button>
            <button type="button" onClick={() => edit("tome")}>
              {prefix}典籍
            </button>
          </>
        )}
      </div>
    );

  const { kind, version } = draft;
  const stale = version !== sheet.version;
  return (
    <form
      className="mythos-form"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        if (stale) return;
        try {
          const entry = knownEntry(
            new FormData(e.currentTarget),
            kind,
            existing?.id ?? crypto.randomUUID(),
          );
          setError("");
          state.submit(
            grant ? "/entries" : "",
            entryCommand(entry, version, grant ? sheet.characterId : undefined),
          );
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <strong>
        {existing ? (grant ? "核验" : "编辑") : prefix}
        {kinds[kind]} · {sheet.name}
      </strong>
      <small>
        {grant
          ? "以下内容会写入卡主的人物卡。真名、反噬等请另存到本桌机密。"
          : "只填写已知内容，未知可留空。入桌后由 KP 核验。"}
      </small>
      <div className="mythos-grid">
        <label>
          {kind === "spell" ? "法术俗名" : "典籍名称"}
          <input name="name" required maxLength={80} defaultValue={existing?.name} />
        </label>
        <label>
          分类
          <input name="category" maxLength={80} defaultValue={existing?.category} />
        </label>
        <label>
          {kind === "spell" ? "施法时间" : "研读时间"}
          <input name="time" maxLength={80} defaultValue={existing?.time} />
        </label>
        <label>
          SAN 代价
          <input
            name="sanCost"
            placeholder="如 1D6 或 0"
            maxLength={9}
            defaultValue={existing?.sanCost}
          />
        </label>
        {amounts[kind].map(([key, label, max]) => (
          <label key={key}>
            {label}
            <input
              type="number"
              inputMode="numeric"
              name={key}
              min={0}
              max={max}
              defaultValue={existing?.[key]}
            />
          </label>
        ))}
      </div>
      <label>
        已知效果与摘要
        <textarea name="summary" rows={2} maxLength={500} defaultValue={existing?.summary} />
      </label>
      <CocError error={error} />
      {stale && (
        <p role="alert">人物卡已在别处更新。请先复制要保留的内容，再取消编辑并核对最新记录。</p>
      )}
      <div className="mythos-actions">
        <button className="abyss-primary" type="submit" disabled={stale}>
          {grant ? (existing ? "确认核验" : "确认授予") : "保存自填条目"}
        </button>
        <button
          type="button"
          onClick={() => {
            setDraft(undefined);
            setError("");
          }}
        >
          取消编辑
        </button>
      </div>
    </form>
  );
}
