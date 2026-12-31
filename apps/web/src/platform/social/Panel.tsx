import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Copy, RefreshCw, X } from "lucide-react";
import {
  ApiError,
  dateTime,
  isCurrentSession,
  onSessionChange,
  sessionGeneration,
} from "../../api";
import {
  dismiss,
  socialState,
  subscribeSocial,
  type Invitation,
  type Room,
  type SocialState,
} from "./api";
import { copyCode } from "./copy";
import "./social-panel.css";

export function errorText(error: unknown) {
  if (error instanceof ApiError && error.status === 429) {
    return error.retryAfterMs
      ? `操作频繁，请在 ${Math.ceil(error.retryAfterMs / 1000)} 秒后重试。`
      : "操作频繁，请稍后重试。";
  }
  return error instanceof Error && !(error instanceof TypeError) && error.message
    ? error.message
    : "未能完成操作，请检查网络后重试。";
}

export function usePanel(onClose: () => void) {
  const [state, setState] = useState<SocialState>();
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const [busy, setBusy] = useState(false);
  const [session] = useState(sessionGeneration);
  const revision = useRef(0);
  const mounted = useRef(false);
  const locked = useRef(false);
  const refresh = useCallback(async () => {
    if (!mounted.current || !isCurrentSession(session)) return;
    const request = ++revision.current;
    try {
      const next = await socialState();
      if (!mounted.current || request !== revision.current || !isCurrentSession(session)) return;
      setState(next);
      setLoadError("");
    } catch (error) {
      if (mounted.current && request === revision.current && isCurrentSession(session))
        setLoadError(errorText(error));
    }
  }, [session]);

  useEffect(() => onSessionChange(onClose), [onClose]);
  useEffect(() => {
    mounted.current = true;
    const off = subscribeSocial(refresh);
    return () => {
      mounted.current = false;
      off();
    };
  }, [refresh]);

  // The server sends active invitations only. Expiration itself has no socket event.
  useEffect(() => {
    if (!state) return;
    const next = [...state.received, ...state.sent, ...state.hosting].reduce(
      (soonest, item) => (item.expiresAt ? Math.min(soonest, Date.parse(item.expiresAt)) : soonest),
      Infinity,
    );
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(
      () => {
        const now = Date.now();
        const active = (item: Invitation) => Date.parse(item.expiresAt) > now;
        setState((current) =>
          current === state
            ? {
                ...current,
                received: current.received.filter(active),
                sent: current.sent.filter(active),
                hosting: current.hosting.map((room) =>
                  room.expiresAt && Date.parse(room.expiresAt) <= now
                    ? { ...room, expiresAt: undefined }
                    : room,
                ),
              }
            : current,
        );
      },
      Math.max(0, next - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [state]);

  // A successful write is not a failed action just because the subsequent read failed.
  async function run<T>(operation: () => Promise<T>, text: string, success?: (result: T) => void) {
    if (locked.current || !isCurrentSession(session)) return;
    locked.current = true;
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await operation();
      if (!mounted.current || !isCurrentSession(session)) return;
      success?.(result);
      if (text) setMessage({ text });
    } catch (error) {
      if (mounted.current && isCurrentSession(session))
        setMessage({ error: true, text: errorText(error) });
    } finally {
      if (mounted.current && isCurrentSession(session)) {
        await refresh();
        setBusy(false);
      }
      locked.current = false;
    }
  }
  return { state, busy, message, setMessage, loadError, refresh, run };
}

export type PanelState = ReturnType<typeof usePanel>;

export function Panel({
  title,
  panel,
  onClose,
  children,
  later,
  onBack,
}: {
  title: string;
  panel: PanelState;
  onClose: () => void;
  children: ReactNode;
  later?: boolean;
  onBack?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { state, busy, message, loadError, refresh } = panel;
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog
      className="soc-panel"
      ref={dialog}
      aria-label={title}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        (onBack ?? onClose)();
      }}
    >
      <div className="soc-head">
        <h2>{title}</h2>
        {onBack ? (
          <button type="button" data-social-back="" onClick={onBack}>
            返回邀请
          </button>
        ) : (
          <button type="button" aria-label="刷新" disabled={busy} onClick={() => void refresh()}>
            <RefreshCw size={17} />
          </button>
        )}
        <button type="button" aria-label="关闭" onClick={onClose}>
          <X size={19} />
        </button>
      </div>
      {loadError && (
        <div className="soc-row soc-feedback" role="alert">
          <span>{loadError}</span>
          <button type="button" disabled={busy} onClick={() => void refresh()}>
            重新加载
          </button>
        </div>
      )}
      {message && (
        <div className="soc-feedback" role={message.error ? "alert" : "status"}>
          {message.text}
        </div>
      )}
      {!state && !loadError && <p role="status">正在加载…</p>}
      {state && (
        <fieldset className="soc-body" aria-busy={busy} disabled={busy}>
          {children}
        </fieldset>
      )}
      {later && (
        <button type="button" onClick={onClose}>
          稍后再说
        </button>
      )}
    </dialog>
  );
}

export function CopyCode({ code, room = false }: { code: string; room?: boolean }) {
  const [feedback, setFeedback] = useState("");
  const value = useRef<HTMLElement>(null);
  async function copy() {
    const element = value.current;
    if (!element) return;
    const copied = await copyCode(element);
    if (element === value.current)
      setFeedback(copied ? "已复制" : "无法自动复制，请长按上方代码手动复制。");
  }
  return (
    <div className="soc-row soc-copy">
      <code ref={value} dir="ltr" data-testid={room ? "social-room-code" : "social-friend-code"}>
        {code}
      </code>
      <button type="button" onClick={copy}>
        <Copy size={15} />
        复制{room ? "邀请码" : "好友码"}
      </button>
      <small role="status">{feedback}</small>
    </div>
  );
}

export function Confirm({
  label,
  detail,
  onConfirm,
}: {
  label: string;
  detail: string;
  onConfirm: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming)
    return (
      <button type="button" onClick={() => setConfirming(true)}>
        {label}
      </button>
    );
  return (
    <div className="soc-row soc-confirm">
      <span>{detail}</span>
      <button type="button" onClick={() => setConfirming(false)}>
        取消
      </button>
      <button
        type="button"
        className="soc-danger"
        onClick={() => {
          setConfirming(false);
          onConfirm();
        }}
      >
        确认{label}
      </button>
    </div>
  );
}

export function roomLabel(room: Room) {
  return [room.title, room.module, room.ruleSet, room.visibility === "unlisted" ? "非公开" : "公开"]
    .filter(Boolean)
    .join(" · ");
}

export function InvitationCard({
  item,
  panel,
  view,
}: {
  item: Invitation;
  panel: PanelState;
  view?: () => void;
}) {
  const { room, from, to, expiresAt, id } = item;
  return (
    <article className="soc-card">
      <strong>{roomLabel(room)}</strong>
      <div>{view ? `主持：${from.displayName}` : `受邀好友：${to.displayName}`}</div>
      <small>
        {room.schedule || "时间待定"}
        {room.slots != null && ` · 剩余 ${room.slots} 席`} · 邀请截止 {dateTime(expiresAt)}
      </small>
      <div className="soc-row">
        {view && (
          <button type="button" className="soc-primary" onClick={view}>
            查看并报名
          </button>
        )}
        <button
          type="button"
          onClick={() => void panel.run(() => dismiss(id), view ? "已忽略邀请。" : "已撤回邀请。")}
        >
          {view ? "忽略" : "撤回邀请"}
        </button>
      </div>
    </article>
  );
}
