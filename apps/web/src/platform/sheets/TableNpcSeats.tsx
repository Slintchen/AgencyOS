import { useEffect, useState } from "react";
import { UserMinus, UserPlus } from "lucide-react";
import { listSheets, seatTableNpc, unseatTableNpc } from "../api";
import { multiclassSeats, seatLabel } from "../rule-sets";
import type { GenericTable, Sheet, SheetTemplate } from "../types";
import { hostSeatKinds, npcSeatCandidates, pickLabel } from "./helpers";

/**
 * The NPCs hosts seated at a generic table (contract 1.15.0, `sheets.npc-seats-v1`): who seated
 * each, and for a host of a table that has not ended, seating one of their own sheets of a kind
 * the module lets hosts seat, or taking one off. Nothing shows for a module without such a kind.
 */
export function TableNpcSeats({
  table,
  multiclass,
  template,
  sheetNames,
  onChanged,
}: {
  table: GenericTable;
  multiclass: boolean;
  template: SheetTemplate;
  /** Names of the sheets the table lists (the reader may not see every NPC's). */
  sheetNames: ReadonlyMap<string, string>;
  /** After a seat or a removal: reload the table and its sheets. */
  onChanged: () => void;
}) {
  const kinds = hostSeatKinds(template);
  const canChange = table.access.host && table.status !== "ended" && kinds.length > 0;
  const [own, setOwn] = useState<Sheet[]>([]);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // The host's own sheets could not be read: say so (with a retry) rather than "none to seat".
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!canChange) return;
    let live = true;
    setLoadError("");
    listSheets(table.module)
      .then((list) => {
        if (live) setOwn(list);
      })
      .catch((e: unknown) => {
        if (!live) return;
        setOwn([]);
        setLoadError(e instanceof Error ? e.message : "读取你的角色卡失败。");
      });
    return () => {
      live = false;
    };
  }, [canChange, table.module, table.id, table.npcs?.length, reload]);

  const npcs = table.npcs ?? [];
  if (!kinds.length && !npcs.length) return null;
  const { candidates, blocked } = multiclassSeats(
    canChange ? npcSeatCandidates(own, template, table) : [],
    table,
    multiclass,
  );
  const chosen = candidates.some((s) => s.id === pick) ? pick : (candidates[0]?.id ?? "");
  const kindNames = kinds.map((k) => pickLabel(k.label, template.language) || k.id).join("、");

  const change = async (run: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await run();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败，请稍后再试。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="p-card" aria-label="主持人放上桌的 NPC">
      <div className="p-card-head">
        <h3 style={{ margin: 0 }}>NPC（{npcs.length}）</h3>
        {kinds.length > 0 && <span className="p-chip">主持人可放：{kindNames}</span>}
      </div>
      {error && <div className="p-alert error">{error}</div>}
      {npcs.length === 0 ? (
        <div className="p-empty">还没有主持人放上桌的 NPC。</div>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
          {npcs.map((n) => (
            <li key={n.sheetId} style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ flex: 1 }}>
                {sheetNames.get(n.sheetId) ?? "NPC"}
                <span className="p-chip" style={{ marginLeft: 8 }}>
                  放置者：{n.owner.displayName}
                </span>
              </span>
              {table.access.host && table.status !== "ended" && (
                <button
                  type="button"
                  className="p-btn small"
                  disabled={busy}
                  onClick={() => void change(() => unseatTableNpc(table.id, n.sheetId))}
                >
                  <UserMinus size={14} />
                  拿下
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canChange && loadError && (
        <div className="p-alert error" style={{ marginTop: 10 }}>
          读取你的角色卡失败：{loadError}
          <button
            type="button"
            className="p-btn small"
            style={{ marginLeft: 8 }}
            onClick={() => setReload((n) => n + 1)}
          >
            重试
          </button>
        </div>
      )}
      {blocked.length > 0 && !loadError && (
        <div className="p-alert warn" role="status">
          本桌不允许兼职，你有 {blocked.length} 张兼职角色卡不能作为 NPC 入座。
        </div>
      )}
      {canChange && !loadError && (
        <div className="p-actions" style={{ marginTop: 10, alignItems: "flex-end" }}>
          <div
            className="p-field"
            style={{ marginBottom: 0, minWidth: "min(240px, 100%)", maxWidth: "100%" }}
          >
            <label htmlFor={`npc-seat-${table.id}`}>放一张自己的卡上桌</label>
            <select
              id={`npc-seat-${table.id}`}
              className="p-select"
              value={chosen}
              disabled={busy || !candidates.length}
              onChange={(e) => setPick(e.target.value)}
            >
              {!candidates.length && <option value="">没有可放的卡</option>}
              {candidates.map((s) => (
                <option key={s.id} value={s.id}>
                  {seatLabel(s, multiclass)}
                </option>
              ))}
              {blocked.map((s) => (
                <option key={s.id} value={s.id} disabled>
                  {seatLabel(s, multiclass)} · 不能入座
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="p-btn primary small"
            disabled={busy || !chosen}
            onClick={() => void change(() => seatTableNpc(table.id, chosen))}
          >
            <UserPlus size={14} />
            放上桌
          </button>
        </div>
      )}
    </section>
  );
}
