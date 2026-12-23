import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, isCurrentSession, onSessionChange, sessionGeneration } from "../api";
import { ChapterContent, chapterView, type ChapterView } from "./chapter-resources";
import type { GenericTableStatus } from "./types";
import "./chapter-resources.css";

type Props = { tableId: string; host: boolean; status: GenericTableStatus; openMap?: () => void };
type State = { loading: string } | { error: string } | { current: ChapterView };

// TableRoom keys this panel by session, table, role and lifecycle. A manual switch
// invalidates any in-flight poll; neither a stale read nor a failed write keeps notes.
export function CurrentChapter({ tableId, host, status, openMap }: Props) {
  const [session] = useState(sessionGeneration);
  const [state, setState] = useState<State>();
  const active = useRef<{ controller: AbortController; timer?: number } | null>(null);
  const stop = useCallback(() => {
    active.current?.controller.abort();
    clearTimeout(active.current?.timer);
    active.current = null;
  }, []);
  useEffect(() => {
    const unsubscribe = onSessionChange(() => {
      stop();
      setState(undefined);
    });
    return () => {
      unsubscribe();
      stop();
    };
  }, [stop]);

  async function load(change?: { version: number; chapterId: string }) {
    if (!isCurrentSession(session) || (change && (!host || status !== "active"))) return;
    stop();
    const controller = new AbortController();
    active.current = { controller };
    const { signal } = controller;
    if (change) setState({ loading: "正在切换章节…" });
    try {
      const data = await api<unknown>(`/tables/${encodeURIComponent(tableId)}/scenario`, {
        signal,
        cache: "no-store",
        ...(change && { method: "PATCH", body: JSON.stringify(change) }),
      });
      if (signal.aborted || !isCurrentSession(session)) return;
      setState({ current: chapterView(data, host) });
    } catch (e) {
      if (signal.aborted || !isCurrentSession(session)) return;
      setState({
        error:
          change && e instanceof ApiError && e.status === 409
            ? "桌况或章节进度已变更，请重新读取后再选择。"
            : change
              ? "未能确认切章结果，请重新读取并核对。"
              : "无法读取当前章，请确认桌况与访问权限。",
      });
    }
    active.current.timer = window.setTimeout(() => void load(), 10000);
  }

  function refresh() {
    setState({ loading: "正在读取章节…" });
    void load();
  }
  return (
    <details
      className="p-card table-chapter"
      onToggle={(e) => {
        if (e.currentTarget.open) return refresh();
        stop();
        setState(undefined);
      }}
    >
      <summary>
        当前章节
        <span aria-live="polite">{state && "current" in state && ` · ${state.current.title}`}</span>
      </summary>
      {state && "loading" in state && <p role="status">{state.loading}</p>}
      {state && "error" in state && (
        <p role="alert">
          {state.error}{" "}
          <button type="button" className="p-btn small" onClick={refresh}>
            重新读取
          </button>
        </p>
      )}
      {state && "current" in state && (
        <ChapterContent
          current={state.current}
          status={status}
          openMap={openMap}
          change={(chapterId, version) => void load({ chapterId, version })}
        />
      )}
    </details>
  );
}
