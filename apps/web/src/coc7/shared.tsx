import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { X } from "lucide-react";
import { api } from "../api";

export function useCoc<T>(path: string) {
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState("");
  const refresh = useCallback(async () => {
    try {
      const d = await api<T>("/coc7" + path);
      setData(d);
      setError("");
      return d;
    } catch (e) {
      setError((e as Error).message);
      return null;
    }
  }, [path]);
  useEffect(() => {
    let live = true;
    setData(null);
    setError("");
    api<T>("/coc7" + path)
      .then((d) => {
        if (live) setData(d);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [path]);
  return { data, error, refresh, setData };
}
export function CocModal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
}) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const fn = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
      if (e.key === "Tab") {
        const dialog = document.querySelector(".abyss-modal")!;
        const nodes = Array.from(
          dialog.querySelectorAll<HTMLElement>(
            "button,input,select,textarea,a[href]",
          ),
        ).filter((n) => !n.hasAttribute("disabled"));
        const first = nodes[0],
          last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", fn);
    const t = setTimeout(
      () => document.querySelector<HTMLElement>(".abyss-modal button")?.focus(),
      0,
    );
    return () => {
      clearTimeout(t);
      document.removeEventListener("keydown", fn);
      before?.focus();
    };
  }, []);
  return (
    <div className="abyss-overlay" onClick={close}>
      <section
        className={`abyss-modal ${wide ? "wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <div>
            <small>THE ABYSS / COC VII</small>
            <h2>{title}</h2>
          </div>
          <button type="button" onClick={close} aria-label="关闭窗口">
            <X size={20} />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
export function CocError({ error }: { error: string }) {
  return error ? (
    <p className="abyss-error" role="alert">
      {error}
    </p>
  ) : null;
}
export function Sigil() {
  return (
    <svg className="abyss-sigil" viewBox="0 0 400 400" aria-hidden="true">
      <defs>
        <radialGradient id="abyss-mist">
          <stop stopColor="#58c5ab" stopOpacity=".25" />
          <stop offset="1" stopColor="#58c5ab" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="200" cy="200" r="190" fill="url(#abyss-mist)" />
      <g fill="none" stroke="currentColor">
        <circle cx="200" cy="200" r="160" strokeDasharray="2 15" />
        <circle cx="200" cy="200" r="145" />
        <path d="M200 55 338 280H62ZM200 345 62 120H338Z" />
        <circle cx="200" cy="200" r="79" />
        <path d="M120 200Q200 105 280 200Q200 295 120 200Z" />
        <circle cx="200" cy="200" r="22" />
        <path d="M200 178V222M178 200H222" />
      </g>
    </svg>
  );
}
