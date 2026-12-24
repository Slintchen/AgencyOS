import { useRef } from "react";
import { ArrowUp } from "lucide-react";
import type { Sheet, SheetAction, SheetGroup } from "../types";
import { pickLabel } from "./helpers";

// The directory and the body must use the same projection, including action-only groups.
export function visibleSheetGroups(
  groups: SheetGroup[],
  values: Sheet["values"],
  allowedActions: SheetAction[],
  language: string,
) {
  return groups.flatMap((group) => {
    const visibleFields = group.fields.filter((f) => Object.hasOwn(values, f.id));
    const groupActions = allowedActions.filter((a) => a.group === group.id && !a.list);
    if (!visibleFields.length && !groupActions.length) return [];
    return [
      {
        id: group.id,
        label: pickLabel(group.label, language) || group.id,
        hint: pickLabel(group.hint, language),
        visibleFields,
        groupActions,
      },
    ];
  });
}

function jumpTo(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "start" });
}

export function SheetNavigation({
  prefix,
  groups,
  canSave,
  hasResult,
}: {
  prefix: string;
  groups: { id: string; label: string }[];
  canSave: boolean;
  hasResult: boolean;
}) {
  const select = useRef<HTMLSelectElement>(null);
  return (
    <nav className="p-sheet-nav" aria-label="角色卡目录">
      {/* A separate button lets keyboard users browse all options before moving focus. */}
      <select id={prefix} className="p-select" aria-label="选择分组" ref={select}>
        {groups.map(({ id, label }, index) => (
          <option key={id} value={`${prefix}-group-${id}`}>
            {index + 1}. {label}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="p-btn small"
        onClick={() => select.current && jumpTo(select.current.value)}
      >
        前往
      </button>
      {canSave ? (
        <button type="button" className="p-btn small" onClick={() => jumpTo(`${prefix}-save`)}>
          去保存
        </button>
      ) : hasResult ? (
        <button type="button" className="p-btn small" onClick={() => jumpTo(`${prefix}-result`)}>
          看结果
        </button>
      ) : null}
      <button type="button" className="p-btn small" onClick={() => jumpTo(`${prefix}-top`)}>
        <ArrowUp size={14} aria-hidden="true" />
        回顶
      </button>
    </nav>
  );
}
