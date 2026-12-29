import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, ApiError, isCurrentSession, onSessionChange, sessionGeneration } from "../../../api";
import { Ledger } from "./Ledger";
import { syncLoot, type Snapshot, type Command } from "./model";
import "./loot.css";

type Features = { settlement?: boolean; attunement?: boolean };
type Props = { moduleId: string; tableId: string; host: boolean } & Features;

export function Loot({ moduleId, tableId, host, settlement, attunement }: Props) {
  const session = useSyncExternalStore(onSessionChange, sessionGeneration, sessionGeneration);
  const path = `/${encodeURIComponent(moduleId)}/tables/${encodeURIComponent(tableId)}/loot`;
  return (
    <Panel
      key={`${path}:${host}:${session}:${!!settlement}:${!!attunement}`}
      {...{ path, host, session, settlement, attunement }}
    />
  );
}

function Panel({
  path,
  host,
  session,
  settlement,
  attunement,
}: { path: string; host: boolean; session: number } & Features) {
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [busy, setBusy] = useState(false);
  const [syncError, setSyncError] = useState("");
  const [actionError, setActionError] = useState("");
  const gate = useRef({ reading: false, writing: false, sequence: 0 });

  // A write supersedes any in-flight poll. Never replay operations after a timeout or conflict.
  const request = useCallback(
    async (body?: Command) => {
      const state = gate.current;
      if (!isCurrentSession(session) || state.writing || (!body && state.reading)) return false;
      const sequence = ++state.sequence;
      const current = () => sequence === state.sequence && isCurrentSession(session);
      state.reading = !body;
      if (body) {
        state.writing = true;
        setBusy(true);
        setActionError("");
      }
      try {
        const data = await api<Snapshot>(path, {
          signal: AbortSignal.timeout(12000),
          ...(body && { method: "POST", body: JSON.stringify(body) }),
        });
        if (!current()) return false;
        setSnapshot((prev) => syncLoot(prev, data, body));
        setSyncError("");
        return true;
      } catch (error) {
        if (!current()) return false;
        setSnapshot((prev) => (prev?.preview ? { ...prev, preview: undefined } : prev));
        const message = error instanceof Error ? error.message : "无法同步战利品。";
        if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
          setSnapshot(undefined);
          setActionError("");
          setSyncError(message);
        } else if (body) {
          setActionError(
            body.op === "confirm" || body.op === "recover"
              ? `${message} 请先核对写卡记录和角色卡，不要重复写入。`
              : `${message} 请核对最新库存与交易后再操作。`,
          );
          setSyncError("正在重新同步…");
        } else setSyncError(message);
        return false;
      } finally {
        if (current()) {
          state.reading = state.writing = false;
          if (body) setBusy(false);
        }
      }
    },
    [path, session],
  );

  useEffect(() => {
    if (!open) return;
    const state = gate.current;
    void request();
    const timer = window.setInterval(() => void request(), 4000);
    return () => {
      window.clearInterval(timer);
      state.sequence++;
      state.reading = false;
    };
  }, [open, request]);

  async function send(command: Command) {
    if (!snapshot || syncError || command.version !== snapshot.version || gate.current.writing)
      return false;
    const sequence = gate.current.sequence + 1;
    const ok = await request(command);
    if (!ok && sequence === gate.current.sequence) void request();
    return ok;
  }

  return (
    <section className="enc-loot enc-stack" aria-label="战利品与交易">
      <button
        type="button"
        className="loot-toggle"
        aria-expanded={open}
        disabled={busy}
        onClick={() => {
          if (open) {
            setSnapshot(undefined);
            setActionError("");
            setSyncError("");
          }
          setOpen(!open);
        }}
      >
        <span>战利品与交易</span>
        <span>{open ? "收起 ▴" : "展开 ▾"}</span>
      </button>
      {open && (
        <>
          <div className="enc-line">
            <p className="enc-grow">
              {settlement
                ? "拾取、分配和交易只改变桌内库存。仅本人确认后才能写入角色卡。"
                : "仅记录本桌物品，不改动角色卡。"}
              {!snapshot && !syncError && "正在同步…"}
            </p>
            <button
              type="button"
              className="p-btn small"
              disabled={busy}
              onClick={() => void request()}
            >
              刷新库存
            </button>
          </div>
          {actionError && <p role="alert">{actionError}</p>}
          {syncError && <p role="alert">{syncError}</p>}
          {snapshot && (
            <Ledger
              key={snapshot.me ?? ""}
              {...{ snapshot, host, send, attunement }}
              discardPreview={
                settlement
                  ? () => setSnapshot((prev) => prev && { ...prev, preview: undefined })
                  : undefined
              }
              busy={busy || !!syncError}
            />
          )}
        </>
      )}
    </section>
  );
}
