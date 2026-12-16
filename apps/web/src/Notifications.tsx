import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { io } from "socket.io-client";
import { Mail, Megaphone, X } from "lucide-react";
import { api, getToken, post } from "./api";
import type { Company } from "./Company";
import "./notifications.css";

export type AgencyNotification = {
  id: string;
  kind: "mail" | "announcement";
  sourceId: string;
  title: string;
  actor: { id: string; displayName: string };
  level: "important" | "normal" | null;
  createdAt: string;
};
/** Dispatched on window for every new notification so open mail and announcement pages can refresh. */
export const NOTIFICATION_EVENT = "agency:notification";
export function onNotification(
  kind: AgencyNotification["kind"],
  handler: (n: AgencyNotification) => void,
) {
  const listener = (event: Event) => {
    const n = (event as CustomEvent<AgencyNotification>).detail;
    if (n.kind === kind) handler(n);
  };
  window.addEventListener(NOTIFICATION_EVENT, listener);
  return () => window.removeEventListener(NOTIFICATION_EVENT, listener);
}

const MAX_VISIBLE = 3; // a fourth toast pushes out the oldest one
const LIFETIME_MS = 5000; // each toast stays at most five seconds
const STAGGER_MS = 450; // gap between toasts when a backlog is replayed in order
const EXIT_MS = 260; // slide-out duration; matches notifications.css
const MODAL_GRACE_MS = 1500; // players get a reminder dialog for important announcements; let it open first

type Toast = AgencyNotification & { leaving: boolean };
function modalOpen() {
  try {
    return !!document.querySelector("dialog:modal");
  } catch {
    return !!document.querySelector("dialog[open]");
  }
}
const byTime = (a: AgencyNotification, b: AgencyNotification) =>
  a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

/**
 * Red toasts for new mail and announcements, bottom-right. Live notifications arrive over Socket.IO;
 * after every (re)connect the backlog from GET /notifications/pending is replayed oldest first.
 * A notification is reported as shown only when its toast actually appears on a visible page.
 */
export function NotificationToasts({ company }: { company: Company }) {
  const navigate = useNavigate();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const queue = useRef<AgencyNotification[]>([]);
  const seen = useRef(new Set<string>());
  const active = useRef<string[]>([]);
  const lifetimes = useRef(new Map<string, number>());
  const pumpTimer = useRef<number | undefined>(undefined);
  const lastShown = useRef(0);
  const shown = useRef<string[]>([]);
  const reportTimer = useRef<number | undefined>(undefined);
  const morePending = useRef(false);
  const enqueueRef = useRef<(items: AgencyNotification[]) => void>(() => {});
  const arrivedAt = useRef(new Map<string, number>());
  const isPlayer = useRef(false);
  isPlayer.current = !company.manager;

  const dismiss = useCallback((id: string) => {
    const timer = lifetimes.current.get(id);
    if (timer !== undefined) window.clearTimeout(timer);
    lifetimes.current.delete(id);
    active.current = active.current.filter((x) => x !== id);
    setToasts((list) => list.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    window.setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), EXIT_MS);
  }, []);

  const fetchPending = useCallback(async () => {
    try {
      const page = await api<{ items: AgencyNotification[]; total: number }>(
        "/notifications/pending",
      );
      morePending.current = page.total > page.items.length;
      enqueueRef.current(page.items);
    } catch {
      // The next connect retries; nothing is lost because pending items stay on the server.
    }
  }, []);

  const flushReports = useCallback(async () => {
    reportTimer.current = undefined;
    const ids = shown.current.splice(0);
    for (let i = 0; i < ids.length; i += 50)
      await post("/notifications/delivered", { ids: ids.slice(i, i + 50) }).catch(() => {});
    if (morePending.current && !queue.current.length) {
      morePending.current = false;
      void fetchPending();
    }
  }, [fetchPending]);

  const show = useCallback(
    (n: AgencyNotification) => {
      while (active.current.length >= MAX_VISIBLE) dismiss(active.current[0]);
      active.current.push(n.id);
      setToasts((list) => [...list, { ...n, leaving: false }]);
      lifetimes.current.set(
        n.id,
        window.setTimeout(() => dismiss(n.id), LIFETIME_MS),
      );
      shown.current.push(n.id);
      reportTimer.current ??= window.setTimeout(() => void flushReports(), 300);
    },
    [dismiss, flushReports],
  );

  const pump = useCallback(() => {
    if (pumpTimer.current !== undefined) return;
    const step = () => {
      pumpTimer.current = undefined;
      if (document.visibilityState === "hidden") return; // resumes when the page becomes visible
      // A modal <dialog> (e.g. the important-announcement reminder) sits above everything; wait for it.
      const head = queue.current[0];
      const awaitingReminder =
        head &&
        isPlayer.current &&
        head.kind === "announcement" &&
        head.level === "important" &&
        Date.now() - (arrivedAt.current.get(head.id) ?? 0) < MODAL_GRACE_MS;
      if (head && (modalOpen() || awaitingReminder)) {
        pumpTimer.current = window.setTimeout(step, awaitingReminder ? 150 : 500);
        return;
      }
      const next = queue.current.shift();
      if (!next) return;
      show(next);
      lastShown.current = Date.now();
      if (queue.current.length) pump();
    };
    pumpTimer.current = window.setTimeout(
      step,
      Math.max(0, lastShown.current + STAGGER_MS - Date.now()),
    );
  }, [show]);

  function enqueue(items: AgencyNotification[]) {
    let added = false;
    for (const n of items) {
      if (seen.current.has(n.id)) continue;
      seen.current.add(n.id);
      arrivedAt.current.set(n.id, Date.now());
      queue.current.push(n);
      added = true;
      window.dispatchEvent(new CustomEvent(NOTIFICATION_EVENT, { detail: n }));
    }
    if (!added) return;
    queue.current.sort(byTime);
    pump();
  }
  enqueueRef.current = enqueue;

  useEffect(() => {
    const token = getToken();
    if (!token) return;
    const socket = io({ auth: { token, taBranchId: company.id } });
    socket.on("connect", () => void fetchPending());
    socket.on("notification:created", (n: AgencyNotification) => enqueueRef.current([n]));
    socket.on("connect_error", (error) => {
      if (error.message === "UNAUTHENTICATED") socket.disconnect();
    });
    const resume = () => {
      if (document.visibilityState === "visible") pump();
    };
    document.addEventListener("visibilitychange", resume);
    return () => {
      socket.disconnect();
      document.removeEventListener("visibilitychange", resume);
      if (pumpTimer.current !== undefined) window.clearTimeout(pumpTimer.current);
      pumpTimer.current = undefined;
    };
  }, [company.id, fetchPending, pump]);

  useEffect(
    () => () => {
      for (const timer of lifetimes.current.values()) window.clearTimeout(timer);
      if (reportTimer.current !== undefined) {
        window.clearTimeout(reportTimer.current);
        void flushReports();
      }
    },
    [flushReports],
  );

  function open(n: Toast) {
    dismiss(n.id);
    const base = company.manager ? "/gm" : "/app";
    navigate(
      n.kind === "mail"
        ? `${base}/mail?mail=${encodeURIComponent(n.sourceId)}`
        : `${base}/announcements#announcement-${n.sourceId}`,
    );
  }

  if (!toasts.length) return null;
  return (
    <section className="agency-toasts" aria-label="新消息通知" aria-live="polite">
      {toasts.map((t) => {
        const label =
          t.kind === "mail" ? "新邮件" : t.level === "important" ? "重要公告" : "机构公告";
        return (
          <div key={t.id} className={`agency-toast ${t.leaving ? "leaving" : ""}`}>
            <button
              type="button"
              className="agency-toast-body"
              onClick={() => open(t)}
              disabled={t.leaving}
            >
              <span className="agency-toast-icon" aria-hidden="true">
                {t.kind === "mail" ? <Mail size={18} /> : <Megaphone size={18} />}
              </span>
              <span className="agency-toast-text">
                <small>
                  {label} · {t.actor.displayName}
                </small>
                <b>{t.title}</b>
                <span className="agency-toast-hint">点击查看</span>
              </span>
            </button>
            <button
              type="button"
              className="agency-toast-close"
              aria-label={`关闭通知：${t.title}`}
              onClick={() => dismiss(t.id)}
            >
              <X size={15} />
            </button>
            <span className="agency-toast-timer" aria-hidden="true" />
          </div>
        );
      })}
    </section>
  );
}
