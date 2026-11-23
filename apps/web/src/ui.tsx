import { useEffect } from "react";
import type { ReactNode } from "react";
import { BriefcaseBusiness, X } from "lucide-react";

export function Logo({
  inverse = false,
  compact = false,
}: {
  inverse?: boolean;
  compact?: boolean;
}) {
  return (
    <span className={`brand ${inverse ? "inverse" : ""}`}>
      <svg viewBox="0 0 60 54" aria-hidden="true">
        <path fill="currentColor" fillRule="evenodd" d="M30 1 59 53H1Zm0 20L18 43h24Z" />
      </svg>
      {!compact && (
        <span>
          <b>三角机构</b>
          <small>TRIANGLE AGENCY</small>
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
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <BriefcaseBusiness size={34} strokeWidth={1.3} />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  );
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
    <div className="modal-backdrop" onClick={onClose}>
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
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
