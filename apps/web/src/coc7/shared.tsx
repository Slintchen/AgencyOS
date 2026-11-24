import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { X } from "lucide-react";
import { api } from "../api";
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
  closeRef.current = close;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const fn = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
      if (e.key === "Tab") {
        const dialog = document.querySelector(".abyss-modal")!;
        const nodes = Array.from(
          dialog.querySelectorAll<HTMLElement>("button,input,select,textarea,a[href]"),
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
    <div className="abyss-overlay" {...useBackdropClose(close)}>
      <section
        className={`abyss-modal ${wide ? "wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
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
