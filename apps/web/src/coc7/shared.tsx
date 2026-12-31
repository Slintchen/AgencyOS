import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FieldWindow } from "./fieldWindow";
import type { ReactNode } from "react";
import { X } from "lucide-react";
import { api, ApiError, isCurrentSession, sessionGeneration } from "../api";
import { clearDraft, useRestoredDraft } from "../drafts";
import { useBackdropClose } from "../ui";
import type { Catalog, Skill, SkillCheck } from "./types";

/** The sheet's description of an attribute value, from the server catalogue. */
export function statNote(catalog: Catalog, key: string, value?: number) {
  const d = catalog.statDescriptions;
  if (!d || value === undefined || !Number.isFinite(value)) return "";
  if (value > d.beyondHumanAbove)
    return d.beyondHumanTemplate.replace("{name}", catalog.statNames[key] ?? key);
  return d.bands[key]?.find((b) => value <= b.max)?.text ?? "";
}

function accessRefused(error: unknown) {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

export function useCoc<T>(path: string) {
  const [data, setData] = useState<T | null>(null),
    [failure, setFailure] = useState<Error | null>(null);
  const session = sessionGeneration();
  const reader = useRef<{ path: string; issued: number; applied: number } | null>(null);
  const refresh = useCallback(async () => {
    const current = reader.current;
    if (!current || current.path !== path || !isCurrentSession(session)) return null;
    // Polls can overlap. A newer rejection must permanently supersede a slower, earlier reply.
    const ticket = ++current.issued;
    const valid = () =>
      reader.current === current && ticket > current.applied && isCurrentSession(session);
    try {
      const d = await api<T>("/coc7" + path, {
        cache: path.startsWith("/scenarios") ? "no-store" : "default",
      });
      if (!valid()) return null;
      current.applied = ticket;
      setData(d);
      setFailure(null);
      return d;
    } catch (e) {
      if (!valid()) return null;
      if (accessRefused(e)) {
        // Only a fresh request started after the rejection may restore this view.
        current.applied = current.issued;
        setData(null);
        setFailure(e as Error);
      } else {
        // A network failure cannot supersede an access decision, even one still in flight.
        setFailure((previous) => (accessRefused(previous) ? previous : (e as Error)));
      }
      return null;
    }
  }, [path, session]);
  useEffect(() => {
    reader.current = { path, issued: 0, applied: 0 };
    setData(null);
    setFailure(null);
    void refresh();
    return () => {
      reader.current = null;
    };
  }, [path, refresh]);
  return {
    data,
    error: failure?.message ?? "",
    /** The server no longer shows this to the reader; a lost connection says nothing about that. */
    refused: accessRefused(failure),
    refresh,
    setData,
  };
}
/** Says that a dialog reopened with unsent contents, and offers a fresh start. */
/** `locked`: what was typed is being sent, so it can no longer be taken back. */
export function CocDraftNotice({
  scope,
  locked,
  outdated = [],
  outcome = "已改用最新资料",
}: {
  scope: string;
  locked: boolean;
  outdated?: string[];
  outcome?: string;
}) {
  if (!useRestoredDraft(scope)) return null;
  return (
    <p className="abyss-draft" role="status">
      已恢复上次未提交的内容。
      {outdated.length > 0 && `其中「${outdated.join("、")}」之后有更新，${outcome}。`}
      <button type="button" disabled={locked} onClick={() => clearDraft(scope)}>
        清空重填
      </button>
    </p>
  );
}
/** Fields that changed elsewhere while being edited here; saving waits for a choice. */
export function CocConflict({
  fields,
  keepMine,
  takeLatest,
}: {
  fields: { label: string; latest: unknown }[];
  keepMine: () => void;
  takeLatest: () => void;
}) {
  if (!fields.length) return null;
  return (
    <div className="abyss-conflict" role="alert">
      <p>以下内容刚刚在别处更新，请先选择再保存：</p>
      <ul>
        {fields.map(({ label, latest }) => (
          <li key={label}>
            {label}
            {typeof latest === "string" && `：${latest || "（空）"}`}
          </li>
        ))}
      </ul>
      <div className="abyss-actions">
        <button type="button" onClick={takeLatest}>
          采用最新资料
        </button>
        <button type="button" onClick={keepMine}>
          保留我的修改
        </button>
      </div>
    </div>
  );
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
  const tools = useContext(FieldWindow);
  const [target] = useState(() => (tools?.ownerDocument.hasFocus() ? tools : null));
  const modal = useRef<HTMLElement>(null);
  closeRef.current = close;
  useEffect(() => {
    const dialog = modal.current!;
    const owner = dialog.ownerDocument;
    const before = owner.activeElement as HTMLElement | null;
    const fn = (e: KeyboardEvent) => {
      const dialogs = owner.querySelectorAll(".abyss-modal");
      if (dialogs[dialogs.length - 1] !== dialog) return;
      if (e.key === "Escape") closeRef.current();
      if (e.key === "Tab") {
        const nodes = Array.from(
          dialog.querySelectorAll<HTMLElement>("button,input,select,textarea,a[href]"),
        ).filter((n) => !n.hasAttribute("disabled"));
        const first = nodes[0],
          last = nodes[nodes.length - 1];
        if (e.shiftKey && owner.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && owner.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    owner.addEventListener("keydown", fn);
    const t = setTimeout(() => dialog.querySelector<HTMLElement>("button")?.focus(), 0);
    return () => {
      clearTimeout(t);
      owner.removeEventListener("keydown", fn);
      if (before?.ownerDocument === owner) before.focus({ preventScroll: true });
    };
  }, [tools]);
  const overlay = (
    <div className="abyss-overlay" {...useBackdropClose(close)}>
      <section
        ref={modal}
        className={`abyss-modal ${wide ? "wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <div>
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
  return target ? createPortal(overlay, target) : overlay;
}
/** Occupation <option>s: the core list first, then one group per supplement. */
export function OccupationOptions({ catalog }: { catalog: Catalog }) {
  const groups: { label: string; items: Catalog["occupations"] }[] = [];
  for (const o of catalog.occupations) {
    const label = o.book ? o.book + (o.kpConsent ? "（需 KP 同意）" : "") : "规则书职业";
    const group = groups.find((g) => g.label === label);
    if (group) group.items.push(o);
    else groups.push({ label, items: [o] });
  }
  return (
    <>
      {groups.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.items.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}
/** The occupation to show: 职业名称 first, else the occupation template's name. */
export function occupationLabel(
  card: { occupationDisplay?: string; profile: { occupationId: string; occupationTitle?: string } },
  catalog?: Catalog | null,
) {
  return (
    card.occupationDisplay ||
    card.profile.occupationTitle?.trim() ||
    catalog?.occupations.find((o) => o.id === card.profile.occupationId)?.name ||
    ""
  );
}
/** Where an extended occupation comes from, or "" for the core list. */
export function occupationSource(o?: Catalog["occupations"][number]) {
  return o?.book ? `出自${o.book}${o.kpConsent ? "，使用前请征得守密人同意" : ""}` : "";
}
/** Display name of an imported skill: slot markers dropped, specialty in brackets. */
export function skillName(
  s: Pick<Skill, "id" | "specialty"> & { name?: string },
  catalog: Catalog,
) {
  const name = (s.name ?? catalog.skills.find((d) => d.id === s.id)?.name ?? s.id)
    .replace(/[①②③]/g, "")
    .replace(/[:：]$/, "");
  return s.specialty ? `${name}（${s.specialty}）` : name;
}
/** Results of the server's import skill check; never blocks, the Keeper decides. */
export function SkillCheckList({
  checks,
  title = "技能检查",
}: {
  checks: SkillCheck[];
  title?: string;
}) {
  const errors = checks.filter((c) => c.level === "error").length;
  return (
    <section className="abyss-skill-checks" aria-label={title}>
      <h4>
        {title}
        <b className={errors ? "bad" : "ok"}>
          {errors ? `${errors} 项与建卡规则不符` : "未发现与建卡规则不符"}
        </b>
      </h4>
      {checks.length > 0 && (
        <ul>
          {checks.map((c) => (
            <li key={c.code + c.message} className={c.level}>
              <span>{c.level === "error" ? "不符" : "提示"}</span>
              {c.message}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
export function CocError({ error }: { error: string }) {
  return error ? (
    <p className="abyss-error" role="alert">
      {error}
    </p>
  ) : null;
}
