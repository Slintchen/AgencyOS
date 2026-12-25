import * as React from "react";
import { api, isCurrentSession, onSessionChange } from "../api";
import { chapterView, type ChapterView } from "../platform/chapter-resources";
import type { Scenario } from "./types";

type Reading = Pick<ChapterView, "title" | "text" | "resources"> & {
  source?: { title: string; revision: number; notes: string };
};

type Reader = { tableId: string; keeper: boolean; session: number };

// Even the keeper's panel keeps just the current passage, not the release or its directory.
export async function readStudioChapter(
  { tableId, keeper, session }: Reader,
  signal: AbortSignal,
): Promise<Reading | undefined> {
  if (signal.aborted || !isCurrentSession(session)) return;
  const result = await api<unknown>(`/tables/${encodeURIComponent(tableId)}/scenario`, {
    cache: "no-store",
    signal,
  });
  if (signal.aborted || !isCurrentSession(session)) return;
  const { title, text, resources, host } = chapterView(result, keeper);
  if (keeper && !host?.edition) throw Error("无法确认本桌的剧本来源。");
  return {
    title,
    text,
    resources,
    ...(host?.edition && { source: { ...host.edition, notes: host.notes } }),
  };
}

export function ChapterReading({ reading }: { reading: Reading }) {
  const { title, text, resources, source } = reading;
  return (
    <div className="abyss-studio-reading">
      {source && (
        <p className="abyss-muted">
          本桌固定版本：{source.title} · r{source.revision}
        </p>
      )}
      <h3>{title}</h3>
      {source && <strong>玩家可见</strong>}
      <p>{text || "本章暂无公开描述。"}</p>
      {resources.length > 0 && (
        <dl>
          {resources.map((item) => (
            <React.Fragment key={item.id}>
              <dt>{item.name}</dt>
              <dd>{item.detail}</dd>
            </React.Fragment>
          ))}
        </dl>
      )}
      {source?.notes && (
        <section>
          <strong>主持笔记 · 仅守密人可见</strong>
          <p>{source.notes}</p>
        </section>
      )}
    </div>
  );
}

function OpenChapter({ tableId, keeper, session }: Reader) {
  const [state, setState] = React.useState<Reading | "error">();
  const [attempt, retry] = React.useReducer((n: number) => n + 1, 0);

  React.useEffect(() => {
    let request: AbortController | undefined;
    let timer: number | undefined;
    function stop() {
      request?.abort();
      window.clearTimeout(timer);
    }
    function clear() {
      stop();
      setState(undefined);
    }
    async function load() {
      stop();
      if (document.hidden || !isCurrentSession(session)) return;
      request = new AbortController();
      const { signal } = request;
      try {
        const reading = await readStudioChapter({ tableId, keeper, session }, signal);
        if (!reading || signal.aborted || !isCurrentSession(session)) return;
        setState(reading);
      } catch {
        if (signal.aborted || !isCurrentSession(session)) return;
        setState("error");
      }
      timer = window.setTimeout(load, 10000);
    }
    const visible = () => (document.hidden ? clear() : void load());
    const unsubscribe = onSessionChange(clear);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", load);
    void load();
    return () => {
      stop();
      unsubscribe();
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", load);
    };
  }, [tableId, keeper, session, attempt]);

  if (!state) return <p role="status">正在读取当前章…</p>;
  if (state === "error")
    return (
      <div role="alert">
        <p>章节暂时无法读取，不影响继续调查。</p>
        <button
          type="button"
          onClick={() => {
            setState(undefined);
            retry();
          }}
        >
          重新读取
        </button>
      </div>
    );
  return <ChapterReading reading={state} />;
}

function ChapterPanel(props: Reader) {
  const [open, setOpen] = React.useState(false);
  return (
    <details
      className="abyss-panel abyss-studio-chapter"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{props.keeper ? "当前章节" : "本章见闻"}</summary>
      {open && <OpenChapter {...props} />}
    </details>
  );
}

type Props = Omit<Reader, "tableId"> & {
  scenario: Pick<Scenario, "id" | "status" | "hasScenario">;
  participant: boolean;
  available: boolean;
};

// Room keys the panel by table, account, session, role and lifecycle. A spectator is not a KP.
export function StudioChapter({ scenario, keeper, participant, session, available }: Props) {
  if (
    scenario.hasScenario !== true ||
    (!keeper && !participant) ||
    (scenario.status !== "active" && scenario.status !== "completed") ||
    !isCurrentSession(session)
  )
    return null;
  if (!available) return <p className="abyss-muted">章节资料暂不可用，不影响继续调查。</p>;
  return <ChapterPanel tableId={scenario.id} keeper={keeper} session={session} />;
}
