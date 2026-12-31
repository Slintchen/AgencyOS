import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUp, BookOpen, PencilLine, Play } from "lucide-react";
import type { Sheet, SheetAction, SheetField } from "../../types";
import { pickLabel } from "../helpers";
import { Front, Panel } from "./Front";
import { displayValue, listRows, paperModel, paperPages, type VisibleGroups } from "./model";

type PaperProps = {
  name: string;
  edition?: string;
  language: string;
  values: Sheet["values"];
  groups: VisibleGroups;
  actions: SheetAction[];
  editing: boolean;
  dirty: boolean;
  errors: Record<string, string>;
  locked: boolean;
  runningAction: string | null;
  onAction: (action: SheetAction, rowId?: string) => void;
  renderField: (field: SheetField) => ReactNode;
  topId: string;
};

function Buttons({
  actions,
  rowId,
  card,
}: {
  actions: SheetAction[];
  rowId?: string;
  card: PaperProps;
}) {
  if (!actions.length) return null;
  return (
    <div className="pc-actions">
      {actions.map((a) => (
        <button
          key={a.id}
          type="button"
          disabled={card.locked}
          title={pickLabel(a.hint, card.language)}
          onClick={() => card.onAction(a, rowId)}
        >
          <Play size={13} aria-hidden="true" />
          {card.runningAction === a.id ? "执行中…" : pickLabel(a.label, card.language) || a.id}
        </button>
      ))}
    </div>
  );
}

function ReadField({ field, card }: { field: SheetField; card: PaperProps }) {
  const value = card.values[field.id];
  const label = pickLabel(field.label, card.language) || field.id;
  if (field.type === "list") {
    const rows = listRows(value);
    const actions = card.actions.filter((a) => a.list === field.id);
    return (
      <section className="pc-list">
        <b>
          {label} · {rows.length}
        </b>
        {rows.map((row, i) => (
          <div key={typeof row.id === "string" ? row.id : i}>
            <dl>
              {field.item?.map((col) => (
                <div key={col.id}>
                  <dt>{pickLabel(col.label, card.language) || col.id}</dt>
                  <dd>{displayValue(col, row[col.id], card.language)}</dd>
                </div>
              ))}
            </dl>
            {typeof row.id === "string" && <Buttons actions={actions} rowId={row.id} card={card} />}
          </div>
        ))}
      </section>
    );
  }
  const text = displayValue(field, value, card.language);
  return (
    <dl className={field.multiline || text.length > 35 ? "pc-wide" : ""}>
      <dt>{label}</dt>
      <dd>{text}</dd>
    </dl>
  );
}

const shortcuts = [
  ["readiness", "先攻"],
  ["turn", "回合"],
  ["arsenal", "武器"],
  ["spellbook", "法术书"],
  ["spellSlots", "法术位"],
] as const;

export function PaperCard(card: PaperProps) {
  const { name, edition, groups, language, editing, dirty, errors, renderField } = card;
  const pages = paperPages(groups, errors);
  const [selected, setSelected] = useState<{ title: string; group?: string }>({ title: "主要" });
  const page = pages.find((p) => p.title === selected.title) ?? pages[0];
  const book = useRef<HTMLDivElement>(null);
  // Jump only after React has mounted the target page. Never invoke an action on navigation.
  useLayoutEffect(() => {
    if (!selected.group) return;
    const heading = document.getElementById(`${card.topId}-section-${selected.group}`);
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start" });
  }, [selected, card.topId]);
  const links = shortcuts.flatMap(([group, label]) => {
    const target = pages.find((p) => p.groups.some((g) => g.id === group));
    return target ? [{ group, label, title: target.title }] : [];
  });
  const main = page.title === "主要";
  const front = main && !editing;
  const model = paperModel(groups, card.values, language);
  const toTop = () => {
    const header = document.getElementById(card.topId);
    header?.focus({ preventScroll: true });
    header?.scrollIntoView({ block: "start" });
  };
  return (
    <div className={`pc-book${editing ? " pc-edit" : ""}`} ref={book}>
      <nav className="pc-tabs" aria-label="角色卡分页">
        {pages.map(({ title, invalid }) => (
          <button
            type="button"
            key={title}
            aria-current={page.title === title ? "page" : undefined}
            onClick={() => {
              setSelected({ title });
              if (book.current && book.current.getBoundingClientRect().top < 64) {
                book.current.scrollIntoView({ block: "start" });
              }
            }}
          >
            {title}
            {invalid && <b aria-label="有字段错误">！</b>}
          </button>
        ))}
        <button
          type="button"
          className="pc-return"
          aria-label="返回卡片操作栏"
          title="返回卡片操作栏"
          onClick={toTop}
        >
          <ArrowUp size={15} aria-hidden="true" />
        </button>
      </nav>
      {links.length > 0 && (
        <nav className="pc-jumps" aria-label="战斗与法术定位">
          {links.map(({ group, label, title }) => (
            <button type="button" key={group} onClick={() => setSelected({ title, group })}>
              {label}
            </button>
          ))}
        </nav>
      )}
      <div className="pc-leaf">
        <article
          className="pc-page"
          aria-label={`${page.title} · ${editing ? "清晰操作" : "纸面卡"}`}
        >
          <header className="pc-running">
            <span>DUNGEONS &amp; DRAGONS</span>
            <span>
              {edition} {editing ? "清晰操作" : "纸面卡"}{" "}
              {editing ? <PencilLine size={16} /> : <BookOpen size={16} />}
            </span>
          </header>
          {dirty && <p className="pc-warning">正在预览未保存的草稿，计算值在保存后更新。</p>}
          {front ? (
            <Front name={name} card={model} edition={edition} />
          ) : (
            <div className="pc-rule">
              {name || "—"} · {page.title}
            </div>
          )}
          {front && page.groups.length > 0 && <div className="pc-rule">状态与动作</div>}
          <div className="pc-sections">
            {page.groups.map(({ id, label, hint, visibleFields, groupActions }) => (
              <Panel
                key={id}
                title={
                  <h3 id={`${card.topId}-section-${id}`} tabIndex={-1}>
                    {label}
                  </h3>
                }
                className="pc-group"
              >
                <Buttons actions={groupActions} card={card} />
                {editing && hint && <p className="pc-hint">{hint}</p>}
                {editing ? (
                  <div className="p-sheet-fields">{visibleFields.map(renderField)}</div>
                ) : (
                  <div className="pc-values">
                    {visibleFields.map((field) => (
                      <ReadField field={field} card={card} key={field.id} />
                    ))}
                  </div>
                )}
              </Panel>
            ))}
          </div>
          <footer className="pc-footer">
            <span>
              {page.title} · {pages.indexOf(page) + 1} / {pages.length}
            </span>
            <button type="button" onClick={toTop}>
              <ArrowUp size={15} /> {dirty ? "返回保存" : "回到页首"}
            </button>
          </footer>
        </article>
      </div>
    </div>
  );
}
