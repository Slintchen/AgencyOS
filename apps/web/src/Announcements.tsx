import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useLocation } from "react-router-dom";
import { Megaphone, Pin, Plus, RefreshCw, ArrowLeft, ArrowRight } from "lucide-react";
import { api, dateTime, post } from "./api";
import { useEmployee } from "./Company";
import { Empty } from "./agency/Empty";
import { clearDraft, useDraftBusy, useDraftRef, useDraftScope, useDraftState } from "./drafts";
import { DraftNotice, Modal, Notice } from "./ui";
import { onNotification } from "./Notifications";

type Announcement = {
  id: string;
  title: string;
  content: string;
  level: "important" | "normal";
  author: { id: string; displayName: string };
  createdAt: string;
};
type Page = { items: Announcement[]; total: number };
export function Announcements() {
  const location = useLocation();
  const scrolled = useRef("");
  const { user } = useEmployee();
  const [page, setPage] = useState<Page | null>(null);
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [compose, setCompose] = useState(false);
  useEffect(() => {
    let live = true;
    setError("");
    api<Page>(`/announcements?offset=${offset}&limit=20`)
      .then((v) => {
        if (live) setPage(v);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [offset, refresh]);
  useEffect(() => onNotification("announcement", () => setRefresh((n) => n + 1)), []);
  useEffect(() => {
    const key = location.key + location.hash;
    if (!page || !location.hash.startsWith("#announcement-") || scrolled.current === key) return;
    const card = document.getElementById(location.hash.slice(1));
    if (card) {
      card.scrollIntoView({ block: "center" });
      scrolled.current = key;
    }
  }, [page, location.key, location.hash]);
  return (
    <>
      <div className="mail-heading">
        <div>
          <span className="eyebrow">机构通知</span>
          <h1>机构公告</h1>
          <p className="muted">本公司发布的公告会保存在这里，新入职的员工也可以查阅。</p>
        </div>
        {user?.role === "gm" && (
          <button className="button primary" onClick={() => setCompose(true)}>
            <Plus size={18} />
            发布公告
          </button>
        )}
      </div>
      <div className="announcement-toolbar">
        <span>{page?.total ?? 0} 项公告 · 重要公告优先显示</span>
        <button className="button secondary small" onClick={() => setRefresh((n) => n + 1)}>
          <RefreshCw size={15} />
          刷新
        </button>
      </div>
      {error && <Notice>{error}</Notice>}
      {!page && !error ? (
        <p role="status">正在读取机构通知…</p>
      ) : page?.items.length ? (
        <div className="announcement-list">
          {page.items.map((n) => (
            <article
              id={`announcement-${n.id}`}
              key={n.id}
              className={`panel announcement-card ${n.level}`}
            >
              <div className="announcement-meta">
                <span className="announcement-level">
                  {n.level === "important" ? (
                    <>
                      <Pin size={14} />
                      重要公告 · 置顶
                    </>
                  ) : (
                    <>
                      <Megaphone size={14} />
                      一般公告
                    </>
                  )}
                </span>
                <span>
                  {n.author.displayName} · {dateTime(n.createdAt)}
                </span>
              </div>
              <h2>{n.title}</h2>
              <div className="announcement-content">{n.content}</div>
            </article>
          ))}
        </div>
      ) : (
        <Empty title="暂无机构公告">总经理发布的通知将在此长期保存，供您随时查阅。</Empty>
      )}
      {!!page?.total && (
        <div className="mail-pagination">
          <button
            className="icon-button"
            aria-label="上一页公告"
            disabled={!offset}
            onClick={() => setOffset((n) => Math.max(0, n - 20))}
          >
            <ArrowLeft size={16} />
          </button>
          <span>
            {Math.floor(offset / 20) + 1} / {Math.ceil(page.total / 20)}
          </span>
          <button
            className="icon-button"
            aria-label="下一页公告"
            disabled={offset + 20 >= page.total}
            onClick={() => setOffset((n) => n + 20)}
          >
            <ArrowRight size={16} />
          </button>
        </div>
      )}
      {compose && (
        <ComposeAnnouncement
          onClose={() => setCompose(false)}
          onPublished={() => {
            setCompose(false);
            setOffset(0);
            setRefresh((n) => n + 1);
          }}
        />
      )}
    </>
  );
}

function ComposeAnnouncement({
  onClose,
  onPublished,
}: {
  onClose: () => void;
  onPublished: () => void;
}) {
  const scope = useDraftScope("announcement:new");
  const [title, setTitle] = useDraftState(scope, "title", "");
  const [content, setContent] = useDraftState(scope, "content", "");
  const [level, setLevel] = useDraftState<"important" | "normal">(scope, "level", "normal");
  const operation = useDraftRef(scope, "operation", { id: "", content: "" });
  const [busy, setBusy] = useDraftBusy(scope);
  const [sendError, setSendError] = useState("");
  async function publish(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setSendError("");
    const body = { title, content, level };
    const current = JSON.stringify(body);
    if (current !== operation.current.content)
      operation.current = { id: crypto.randomUUID(), content: current };
    try {
      await post("/announcements", { ...body, operationId: operation.current.id });
      clearDraft(scope);
      onPublished();
    } catch (e) {
      setSendError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="发布公告"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form onSubmit={publish}>
        <DraftNotice scope={scope} locked={busy} />
        <fieldset disabled={busy} className="announcement-form">
          <label>
            公告类型
            <select
              value={level}
              onChange={(e) => setLevel(e.target.value as "important" | "normal")}
            >
              <option value="normal">一般公告</option>
              <option value="important">重要公告</option>
            </select>
          </label>
          {level === "important" && (
            <Notice kind="info">重要公告将自动置顶，并提醒每位员工点击“我已了解”确认。</Notice>
          )}
          <label>
            公告标题
            <input
              required
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label>
            公告内容
            <textarea
              required
              maxLength={20000}
              rows={9}
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
          </label>
        </fieldset>
        {sendError && <Notice>{sendError}</Notice>}
        <div className="form-actions">
          <button type="button" className="button secondary" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button className="button primary" disabled={busy}>
            {busy ? "正在发布…" : "确认发布"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function ImportantAnnouncementReminder() {
  const [items, setItems] = useState<Announcement[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const live = useRef(false);
  const sending = useRef(false);
  const generation = useRef(0);
  const load = useCallback(async () => {
    if (sending.current) return;
    const request = ++generation.current;
    try {
      const result = await api<{ items: Announcement[] }>("/announcements/pending");
      if (live.current && request === generation.current) {
        setItems(result.items);
        setError("");
      }
    } catch (e) {
      if (live.current && request === generation.current) setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    live.current = true;
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 30000);
    const focus = () => void load();
    window.addEventListener("focus", focus);
    return () => {
      live.current = false;
      generation.current++;
      clearInterval(timer);
      window.removeEventListener("focus", focus);
    };
  }, [load]);
  useEffect(
    () =>
      onNotification("announcement", (n) => {
        if (n.level === "important") void load();
      }),
    [load],
  );
  const current = items[0];
  useEffect(() => {
    if (current && !dialog.current?.open) dialog.current?.showModal();
    else if (!current) dialog.current?.close();
  }, [current?.id]);
  async function acknowledge() {
    if (!current || sending.current) return;
    sending.current = true;
    generation.current++;
    setBusy(true);
    setError("");
    try {
      await post(`/announcements/${current.id}/acknowledge`);
      if (live.current) setItems((v) => v.filter((n) => n.id !== current.id));
    } catch (e) {
      if (live.current) setError((e as Error).message);
    } finally {
      sending.current = false;
      if (live.current) setBusy(false);
      void load();
    }
  }
  return (
    <>
      {!current && error && (
        <div className="announcement-load-error">
          <Notice>
            {error}
            <button className="button secondary small" onClick={() => void load()}>
              重试公告提醒
            </button>
          </Notice>
        </div>
      )}
      <dialog
        ref={dialog}
        className="announcement-reminder"
        aria-labelledby="important-announcement-title"
        onCancel={(e) => e.preventDefault()}
      >
        {current && (
          <>
            <div className="announcement-meta">
              <span className="announcement-level">
                <Pin size={16} />
                重要公告
              </span>
              <span>尚有 {items.length} 项待确认</span>
            </div>
            <h2 id="important-announcement-title">{current.title}</h2>
            <p className="muted">
              {current.author.displayName} · {dateTime(current.createdAt)}
            </p>
            <div className="announcement-content">{current.content}</div>
            {error && <Notice>{error}</Notice>}
            <div className="form-actions">
              <button
                autoFocus
                className="button primary"
                disabled={busy}
                onClick={() => void acknowledge()}
              >
                {busy ? "正在确认…" : "我已了解"}
              </button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
