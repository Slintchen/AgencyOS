import { useEffect, useState } from "react";
import { api } from "../api";

type Chapter = { id: string; title: string; text: string };
type Progress = { chapter: Chapter; release?: { chapters: (Chapter & { hostNotes: string })[] } };

// Render only the current chapter. The host may receive the entire edition,
// but must not retain old notes across a transfer, table change or failed read.
export function CurrentChapter({ tableId, host }: { tableId: string; host: boolean }) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState<Chapter & { notes?: string }>();
  const [error, fail] = useState("");
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let timer: number;
    async function refresh() {
      try {
        const { chapter, release } = await api<Progress>(
          `/tables/${encodeURIComponent(tableId)}/scenario`,
          { cache: "no-store", signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setCurrent({
          id: chapter.id,
          title: chapter.title,
          text: chapter.text,
          notes: host ? release?.chapters.find((c) => c.id === chapter.id)?.hostNotes : undefined,
        });
        fail("");
      } catch (e) {
        if (controller.signal.aborted) return;
        setCurrent(undefined);
        fail(e instanceof Error ? e.message : "无法读取当前章。");
      }
      timer = window.setTimeout(refresh, 10000);
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [tableId, host, open]);
  return (
    <details
      className="p-card"
      style={{ marginBottom: 16, display: "block", overflowWrap: "anywhere" }}
      onToggle={(e) => {
        const value = e.currentTarget.open;
        setOpen(value);
        if (!value) {
          setCurrent(undefined);
          fail("");
        }
      }}
    >
      <summary style={{ cursor: "pointer" }}>当前章节{current && ` · ${current.title}`}</summary>
      {open &&
        (error ? (
          <p role="alert">{error}</p>
        ) : !current ? (
          <p role="status">正在读取章节…</p>
        ) : (
          <>
            <p style={{ whiteSpace: "pre-wrap" }}>{current.text || "本章暂无公开描述。"}</p>
            {host && current.notes && (
              <div className="p-alert info" style={{ whiteSpace: "pre-wrap" }}>
                <strong>主持笔记 · 仅主持可见</strong>
                {"\n"}
                {current.notes}
              </div>
            )}
          </>
        ))}
    </details>
  );
}
