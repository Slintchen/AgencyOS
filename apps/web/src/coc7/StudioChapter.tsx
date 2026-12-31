import * as React from "react";
import { api, ApiError, isCurrentSession, onSessionChange } from "../api";
import { chapterView, type ChapterView } from "../platform/chapter-resources";
import { ChapterMaps } from "./ChapterMaps";
import { HostHandbook } from "./HostHandbook";
import { FieldWindow } from "./fieldWindow";
import {
  canChangeChapter,
  handbookView,
  type ChapterChange,
  type Handbook,
  type HandbookActionsProps,
} from "./handbookView";
import type { Scenario } from "./types";

type Reading = Pick<ChapterView, "title" | "text" | "resources"> & {
  source?: { title: string; revision: number; notes: string };
  book?: Handbook;
  notice?: string;
};

type Reader = {
  owner?: () => Pick<Document, "hidden" | "addEventListener" | "removeEventListener"> | undefined;
  tableId: string;
  keeper: boolean;
  session: number;
  handbook?: boolean;
  active?: boolean;
};

// The player and the F1 fallback never retain the directory, even on a malformed host response.
export async function readStudioChapter(reader: Reader, signal: AbortSignal) {
  return studioRequest(reader, signal);
}

async function studioRequest(
  { tableId, keeper, session, handbook }: Reader,
  signal: AbortSignal,
  target?: ChapterChange,
): Promise<Reading | undefined> {
  if (signal.aborted || !isCurrentSession(session)) return;
  const result = await api<unknown>(`/tables/${encodeURIComponent(tableId)}/scenario`, {
    cache: "no-store",
    signal,
    ...(target && {
      method: "PATCH",
      body: JSON.stringify({ version: target.version, chapterId: target.chapterId }),
    }),
  });
  if (signal.aborted || !isCurrentSession(session)) return;
  const view = chapterView(result, keeper);
  const { title, text, resources, host } = view;
  if (keeper && !host?.edition) throw Error("无法确认本桌的剧本来源。");
  if (target && (view.id !== target.chapterId || host?.version !== target.version + 1)) {
    throw Error("未能核实切章结果。");
  }
  return {
    title,
    text,
    resources,
    ...(host?.edition && { source: { ...host.edition, notes: host.notes } }),
    ...(keeper && handbook && { book: handbookView(result, view) }),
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
  let owner = reader.owner?.() ?? document;
  let suspended = owner.hidden;
  let book: Handbook | undefined;
  let notice = "";
  function stop() {
    request?.abort();
    request = undefined;
    book = undefined;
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
  // Event handlers, timers, retries and reconnects can only issue GET, never another PATCH.
  function load() {
    void run();
  }
  async function run(target?: ChapterChange) {
    if (disposed || owner.hidden || !isCurrentSession(reader.session)) return;
    if (target) {
      if (
        !reader.keeper ||
        !reader.active ||
        !reader.handbook ||
        !book ||
        !canChangeChapter(book, target)
      )
        return;
      // Invalidate an older GET and disarm the confirmation before dispatch (including double clicks).
      clear();
    } else if (request) return;
    window.clearTimeout(timer);
    const remaining = limit.retryAt - Date.now();
    if (remaining > 0) {
      schedule(remaining);
      return;
    }
    request = new AbortController();
    const { signal } = request;
    let reconcile = false;
    try {
      const reading = await studioRequest(reader, signal, target);
      if (!reading || signal.aborted || !isCurrentSession(reader.session)) return;
      limit.backoffMs = pollMs;
      book = reading.book;
      publish(notice ? { ...reading, notice } : reading);
      notice = "";
    } catch (error) {
      if (signal.aborted || !isCurrentSession(reader.session)) return;
      book = undefined;
      const message = error instanceof ApiError && error.message.trim();
      if (target) {
        notice =
          error instanceof ApiError && error.status === 409
            ? "本桌进度或主持状态已变化。请核对最新章节，重新选择并确认。"
            : "未能确认切章结果，未自动重试。请先核对最新章节。";
      }
      if (error instanceof ApiError && error.status === 429) {
        limit.backoffMs = Math.min(2 * limit.backoffMs, 120_000);
        const delay = error.retryAfterMs || limit.backoffMs;
        limit.retryAt = Date.now() + delay;
        publish({ error: message || "读章请求过于频繁。" });
        schedule(delay);
        return;
      }
      if (target) reconcile = true;
      else publish({ error: message || "章节暂时无法读取，不影响继续调查。", retry: load });
    } finally {
      if (!signal.aborted) request = undefined;
    }
    if (reconcile) load();
    else schedule(pollMs);
  }
  const visible = () => {
    // Closing a pop-out fires pagehide (which docks the book) before the old
    // document's visibilitychange, sometimes before React transfers the listener.
    if (owner !== (reader.owner?.() ?? document)) return followWindow();
    suspended = owner.hidden;
    if (suspended) return clear();
    if (isCurrentSession(reader.session) && limit.retryAt > Date.now()) {
      publish({ error: "读章请求过于频繁。" });
    }
    void load();
  };
  // A minimized pop-out may be docked without a visibilitychange on the main page.
  function followWindow() {
    const next = reader.owner?.() ?? document;
    if (disposed || owner === next) return;
    owner.removeEventListener("visibilitychange", visible);
    owner = next;
    owner.addEventListener("visibilitychange", visible);
    if (suspended !== owner.hidden) visible();
  }
  const unsubscribe = onSessionChange(clear);
  owner.addEventListener("visibilitychange", visible);
  window.addEventListener("online", load);
  visible();
  function dispose() {
    disposed = true;
    stop();
    unsubscribe();
    owner.removeEventListener("visibilitychange", visible);
    window.removeEventListener("online", load);
  }
  return Object.assign(dispose, {
    followWindow,
    refresh: load,
    change: (target: ChapterChange) => run(target),
  });
}

type PanelProps = Reader & {
  expanded?: boolean;
  chapterMaps?: boolean;
  participants?: HandbookActionsProps["participants"];
  renderResources?: (actions?: HandbookActionsProps) => React.ReactNode;
  changed?: () => void;
};
type Poll = ReturnType<typeof createStudioChapterPoll>;

function OpenChapter({
  poll,
  tableId,
  session,
  keeper,
  active,
  handbook,
  chapterMaps,
  participants,
  renderResources,
  changed,
}: PanelProps & { poll: Poll }) {
  const [state, setState] = React.useState<ChapterState>();
  const controller = React.useRef<ReturnType<Poll> | undefined>(undefined);
  const tools = React.useContext(FieldWindow);
  React.useEffect(() => {
    const stop = poll(setState);
    controller.current = stop;
    return () => {
      controller.current = undefined;
      stop();
    };
  }, [poll]);
  React.useEffect(() => {
    controller.current?.followWindow();
  }, [tools, poll]);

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
  if (keeper && handbook && state.book) {
    const { book } = state;
    const { current } = book;
    const actions = active
      ? {
          tableId,
          session,
          version: book.version,
          chapterId: current.id,
          text: current.text,
          resources: [...current.resources, ...current.secrets],
          participants:
            participants?.map(({ userId, displayName }) => ({ userId, displayName })) ?? [],
          refresh: () => {
            if (!controller.current || !isCurrentSession(session)) return;
            controller.current.refresh();
            changed?.();
          },
        }
      : undefined;
    return (
      <>
        {state.notice && <p role="status">{state.notice}</p>}
        <HostHandbook
          book={book}
          active={!!active}
          change={(target) => void controller.current?.change(target)}
        >
          {actions && chapterMaps && (
            <ChapterMaps
              key={current.id}
              tableId={tableId}
              session={session}
              progress={book.version}
              changed={changed}
            />
          )}
          {renderResources?.(actions)}
        </HostHandbook>
      </>
    );
  }
  return (
    <>
      <ChapterReading reading={state} />
      {!keeper && handbook && renderResources?.()}
    </>
  );
}

function ChapterPanel(props: PanelProps) {
  const { tableId, keeper, session, handbook, active } = props;
  const panel = React.useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = React.useState(false);
  const poll = React.useMemo(
    () =>
      createStudioChapterPoll({
        tableId,
        keeper,
        session,
        handbook,
        active,
        owner: () => panel.current?.ownerDocument,
      }),
    [tableId, keeper, session, handbook, active],
  );
  return (
    <details
      ref={panel}
      className="abyss-panel abyss-studio-chapter"
      open={props.expanded || open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{keeper ? (handbook ? "主持手册" : "当前章节") : "本章见闻"}</summary>
      {open && <OpenChapter {...props} poll={poll} />}
    </details>
  );
}

type Props = Omit<PanelProps, "tableId" | "active" | "participants"> & {
  scenario: Pick<Scenario, "id" | "status" | "hasScenario"> &
    Partial<Pick<Scenario, "participants">>;
  participant: boolean;
  available: boolean;
};

// Scope changes must unmount the entire book, including previews and pending confirmations.
export function StudioChapter({
  scenario,
  keeper,
  participant,
  session,
  available,
  handbook,
  ...rest
}: Props) {
  if (
    scenario.hasScenario !== true ||
    (!keeper && !participant) ||
    (scenario.status !== "active" && scenario.status !== "completed") ||
    !isCurrentSession(session)
  )
    return null;
  if (!available) return <p className="abyss-muted">章节资料暂不可用，不影响继续调查。</p>;
  return (
    <ChapterPanel
      key={`${scenario.id}:${session}:${keeper}:${scenario.status}:${!!handbook}`}
      tableId={scenario.id}
      keeper={keeper}
      session={session}
      handbook={handbook}
      active={scenario.status === "active"}
      participants={keeper ? scenario.participants : undefined}
      {...rest}
    />
  );
}
