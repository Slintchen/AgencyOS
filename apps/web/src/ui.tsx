import { useEffect, useRef } from "react";
import type { MouseEvent, ReactNode } from "react";
import { X } from "lucide-react";
import { clearDraft, useRestoredDraft } from "./drafts";

export function Logo({
  inverse = false,
  compact = false,
}: {
  inverse?: boolean;
  compact?: boolean;
}) {
  return (
    <span className={`brand ${inverse ? "inverse" : ""}`}>
      <svg viewBox="0 0 28 28" aria-hidden="true">
        <rect width="28" height="28" rx="6" fill="#2e1a47" />
        <path d="M7 7.5 13.5 14 7 20.5" fill="none" stroke="#fff" strokeWidth="3.4" />
        <path d="M14.5 18.5H22v3.2h-7.5z" fill="#f2344c" />
      </svg>
      {!compact && (
        <span>
          <b>AgencyOS</b>
          <small>三角机构跑团平台</small>
        </span>
      )}
    </span>
  );
}
export function Loading({ label = "正在接入 AgencyOS…" }: { label?: string }) {
  return (
    <div className="loading">
      <span className="loading-triangle" />
      {label}
    </div>
  );
}
export function Notice({
  children,
  kind = "error",
}: {
  children: ReactNode;
  kind?: "error" | "success" | "info";
}) {
  return (
    <div className={`notice ${kind}`} role={kind === "error" ? "alert" : "status"}>
      {children}
    </div>
  );
}
/** Says that a dialog reopened with unsent contents, and offers a fresh start. */
/** `locked`: what was typed is being sent, so it can no longer be taken back. */
export function DraftNotice({ scope, locked }: { scope: string; locked: boolean }) {
  if (!useRestoredDraft(scope)) return null;
  return (
    <div className="draft-notice">
      <Notice kind="info">
        已恢复上次未提交的内容。
        <button
          type="button"
          className="inline-action"
          disabled={locked}
          onClick={() => clearDraft(scope)}
        >
          清空重填
        </button>
      </Notice>
    </div>
  );
}
/** Close on a click that starts and ends on the backdrop, not on a text selection dragged out. */
export function useBackdropClose(onClose: () => void) {
  const pressed = useRef(false);
  return {
    onMouseDown: (e: MouseEvent) => {
      pressed.current = e.target === e.currentTarget;
    },
    onClick: (e: MouseEvent) => {
      if (pressed.current && e.target === e.currentTarget) onClose();
    },
  };
}
export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", fn);
    return () => document.removeEventListener("keydown", fn);
  }, [onClose]);
  return (
    <div className="modal-backdrop" {...useBackdropClose(onClose)}>
      <section className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <button className="icon-button" aria-label="关闭" onClick={onClose}>
            <X />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

export function PageHeading({
  overline,
  title,
  children,
}: {
  overline: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <span className="eyebrow">{overline}</span>
        <h1>{title}</h1>
      </div>
      {children}
    </div>
  );
}
