import * as React from "react";
import { api, ApiError, isCurrentSession, onSessionChange } from "../api";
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

type ChapterState = Reading | { error: string; retry?: () => void } | undefined;
const pollMs = 10_000;

// The keyed panel owns only the cooldown. Each opening gets a fresh view and request lifetime.
export function createStudioChapterPoll(reader: Reader) {
  const limit = { retryAt: 0, backoffMs: pollMs };
  return (publish: (state: ChapterState) => void) => pollStudioChapter(reader, publish, limit);
}

function pollStudioChapter(
  reader: Reader,
  publish: (state: ChapterState) => void,
  limit: { retryAt: number; backoffMs: number },
) {
  let request: AbortController | undefined;
  let timer: number | undefined;
  let disposed = false;
  function stop() {
    request?.abort();
    request = undefined;
    window.clearTimeout(timer);
  }
  function clear() {
    stop();
    publish(undefined);
  }
  function schedule(delay: number) {
    // Long Retry-After values can exceed the browser's signed 32-bit timer range.
    timer = window.setTimeout(load, Math.min(delay, 2_147_483_647));
  }
  async function load() {
    if (disposed || request || document.hidden || !isCurrentSession(reader.session)) return;
    window.clearTimeout(timer);
    const remaining = limit.retryAt - Date.now();
    if (remaining > 0) {
      schedule(remaining);
      return;
    }
    request = new AbortController();
    const { signal } = request;
    try {
      const reading = await readStudioChapter(reader, signal);
      if (!reading || signal.aborted || !isCurrentSession(reader.session)) return;
      limit.backoffMs = pollMs;
      publish(reading);
    } catch (error) {
      if (signal.aborted || !isCurrentSession(reader.session)) return;
      const message = error instanceof ApiError && error.message.trim();
      if (error instanceof ApiError && error.status === 429) {
        limit.backoffMs = Math.min(2 * limit.backoffMs, 120_000);
        const delay = error.retryAfterMs || limit.backoffMs;
        limit.retryAt = Date.now() + delay;
        publish({ error: message || "读章请求过于频繁。" });
        schedule(delay);
        return;
      }
      publish({ error: message || "章节暂时无法读取，不影响继续调查。", retry: load });
    } finally {
      if (!signal.aborted) request = undefined;
    }
    schedule(pollMs);
  }
  const visible = () => {
    if (document.hidden) return clear();
    if (isCurrentSession(reader.session) && limit.retryAt > Date.now()) {
      publish({ error: "读章请求过于频繁。" });
    }
    void load();
  };
  const unsubscribe = onSessionChange(clear);
  document.addEventListener("visibilitychange", visible);
  window.addEventListener("online", load);
  visible();
  return () => {
    disposed = true;
    stop();
    unsubscribe();
    document.removeEventListener("visibilitychange", visible);
    window.removeEventListener("online", load);
  };
}

function OpenChapter({ poll }: { poll: ReturnType<typeof createStudioChapterPoll> }) {
  const [state, setState] = React.useState<ChapterState>();
  React.useEffect(() => poll(setState), [poll]);

  if (!state) return <p role="status">正在读取当前章…</p>;
  if ("error" in state)
    return (
      <div role="alert">
        <p>{state.error}</p>
        {!state.retry && <p>稍后会自动重新读取。</p>}
        <button type="button" disabled={!state.retry} onClick={state.retry}>
          重新读取
        </button>
      </div>
    );
  return <ChapterReading reading={state} />;
}

function ChapterPanel({ tableId, keeper, session }: Reader) {
  const [open, setOpen] = React.useState(false);
  const poll = React.useMemo(
    () => createStudioChapterPoll({ tableId, keeper, session }),
    [tableId, keeper, session],
  );
  return (
    <details
      className="abyss-panel abyss-studio-chapter"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{keeper ? "当前章节" : "本章见闻"}</summary>
      {open && <OpenChapter poll={poll} />}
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
