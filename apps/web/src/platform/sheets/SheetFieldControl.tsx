import { Play, Plus, Trash2 } from "lucide-react";
import type { SheetAction, SheetField } from "../types";
import { defaultForField, KNOWN_SHEET_FIELD_TYPES, pickLabel } from "./helpers";

let localRowCounter = 0;

export function SheetFieldControl({
  field,
  controlId,
  value,
  editable,
  disabled,
  wrapComputedText,
  templateLanguage,
  error,
  onChange,
  rowActions,
  runningAction,
  onRunRowAction,
}: {
  field: SheetField;
  controlId?: string;
  value: unknown;
  editable: boolean;
  /** Temporarily locks editing controls (e.g. while a save request is in flight) without hiding them. */
  disabled?: boolean;
  wrapComputedText?: boolean;
  templateLanguage: string;
  error?: string;
  onChange: (next: unknown) => void;
  rowActions?: SheetAction[];
  runningAction?: string | null;
  onRunRowAction?: (action: SheetAction, rowId: string) => void;
}) {
  const label = pickLabel(field.label, templateLanguage) || field.id;
  const hint = pickLabel(field.hint, templateLanguage);
  const canEdit = editable && !field.computed && KNOWN_SHEET_FIELD_TYPES.has(field.type);
  const inputEditable = canEdit && !disabled;

  if (!KNOWN_SHEET_FIELD_TYPES.has(field.type)) {
    return (
      <div className="p-field">
        <span>
          {label} <small>（未知类型：{field.type}，只读）</small>
        </span>
        <div className="p-input" style={{ background: "var(--p-surface-alt)" }}>
          {typeof value === "string" ? value : JSON.stringify(value)}
        </div>
      </div>
    );
  }

  if (field.type === "text") {
    const str = typeof value === "string" ? value : "";
    const wrap = wrapComputedText && field.computed;
    const full = field.multiline || (wrap && (str.length > 40 || str.includes("\n")));
    return (
      <div className={`p-field ${full ? "full" : ""}`}>
        <label htmlFor={controlId}>
          <span>
            {label}
            {field.computed && <small> · 计算值</small>}
          </span>
          {hint && <small>{hint}</small>}
        </label>
        {wrap ? (
          <div className="p-input p-sheet-computed">{str}</div>
        ) : field.multiline ? (
          <textarea
            id={controlId}
            className="p-textarea"
            value={str}
            disabled={!inputEditable}
            maxLength={field.maxLength ?? undefined}
            onChange={(e) => onChange(e.target.value)}
          />
        ) : (
          <input
            id={controlId}
            type="text"
            className="p-input"
            value={str}
            disabled={!inputEditable}
            maxLength={field.maxLength ?? undefined}
            onChange={(e) => onChange(e.target.value)}
          />
        )}
        {error && <span className="p-field-error">{error}</span>}
      </div>
    );
  }

  if (field.type === "number" || field.type === "integer") {
    const display = value === "" || value === null || value === undefined ? "" : String(value);
    const bounds =
      field.min !== null || field.max !== null
        ? `（${field.min !== null ? `最小 ${field.min}` : ""}${field.min !== null && field.max !== null ? "，" : ""}${field.max !== null ? `最大 ${field.max}` : ""}）`
        : "";
    return (
      <div className="p-field">
        <label htmlFor={controlId}>
          <span>
            {label}
            {field.computed && <small> · 计算值</small>}
            {bounds && <small> {bounds}</small>}
          </span>
          {hint && <small>{hint}</small>}
        </label>
        <input
          id={controlId}
          type="number"
          className="p-input"
          step={field.type === "integer" ? 1 : "any"}
          min={field.min ?? undefined}
          max={field.max ?? undefined}
          value={display}
          disabled={!inputEditable}
          onChange={(e) => {
            const raw = e.target.value;
            if (raw === "") onChange("");
            else onChange(Number(raw));
          }}
        />
        {error && <span className="p-field-error">{error}</span>}
      </div>
    );
  }

  if (field.type === "choice") {
    const str = typeof value === "string" ? value : "";
    return (
      <div className="p-field">
        <label htmlFor={controlId}>
          <span>{label}</span>
          {hint && <small>{hint}</small>}
        </label>
        <select
          id={controlId}
          className="p-select"
          value={str}
          disabled={!inputEditable}
          onChange={(e) => onChange(e.target.value)}
        >
          {(field.options ?? []).map((opt) => (
            <option key={opt.value} value={opt.value}>
              {pickLabel(opt.label, templateLanguage) || opt.value}
            </option>
          ))}
        </select>
        {error && <span className="p-field-error">{error}</span>}
      </div>
    );
  }

  if (field.type === "boolean") {
    const checked = Boolean(value);
    return (
      <div className="p-field">
        <label
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            cursor: inputEditable ? "pointer" : "default",
          }}
        >
          <input
            id={controlId}
            type="checkbox"
            checked={checked}
            disabled={!inputEditable}
            onChange={(e) => onChange(e.target.checked)}
          />
          <span>
            {label}
            {field.computed && <small> · 计算值</small>}
          </span>
        </label>
        {hint && <small>{hint}</small>}
        {error && <span className="p-field-error">{error}</span>}
      </div>
    );
  }

  if (field.type === "resource") {
    const res =
      value && typeof value === "object" && !Array.isArray(value)
        ? (value as { current?: unknown; max?: unknown })
        : { current: field.min ?? 0, max: field.min ?? 0 };
    const curVal = res.current === "" || res.current === undefined ? "" : String(res.current);
    const maxVal = res.max === "" || res.max === undefined ? "" : String(res.max);
    return (
      <div className="p-field">
        <span>
          {label}
          {hint && <small style={{ display: "block" }}>{hint}</small>}
        </span>
        <div className="p-resource-row">
          <input
            type="number"
            className="p-input"
            aria-label={`${label} 当前值`}
            step={1}
            min={field.min ?? 0}
            max={field.max ?? undefined}
            value={curVal}
            disabled={!inputEditable}
            onChange={(e) =>
              onChange({
                current: e.target.value === "" ? "" : Number(e.target.value),
                max: res.max,
              })
            }
          />
          <span style={{ color: "var(--p-subtle)" }}>/</span>
          <input
            type="number"
            className="p-input"
            aria-label={`${label} 上限`}
            step={1}
            min={field.min ?? 0}
            max={field.max ?? undefined}
            value={maxVal}
            disabled={!inputEditable}
            onChange={(e) =>
              onChange({
                current: res.current,
                max: e.target.value === "" ? "" : Number(e.target.value),
              })
            }
          />
        </div>
        {error && <span className="p-field-error">{error}</span>}
      </div>
    );
  }

  // `list` field
  const cols = field.item ?? [];
  const rows = Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
  const maxItems = field.maxItems ?? 50;
  const actions = rowActions ?? [];

  function addRow() {
    if (!inputEditable || rows.length >= maxItems) return;
    const fresh: Record<string, unknown> = { _key: `new-${++localRowCounter}` };
    for (const col of cols) fresh[col.id] = defaultForField(col);
    onChange([...rows, fresh]);
  }

  function updateCell(rowIndex: number, colId: string, cellValue: unknown) {
    if (!inputEditable) return;
    const next = rows.map((r, i) => (i === rowIndex ? { ...r, [colId]: cellValue } : r));
    onChange(next);
  }

  function removeRow(rowIndex: number) {
    if (!inputEditable) return;
    onChange(rows.filter((_, i) => i !== rowIndex));
  }

  return (
    <div className="p-field full">
      <div
        style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}
      >
        <span>
          {label}{" "}
          <small>
            （{rows.length} / {maxItems}）
          </small>
          {hint && <small style={{ display: "block" }}>{hint}</small>}
        </span>
        {canEdit && (
          <button
            type="button"
            className="p-btn small"
            disabled={!inputEditable || rows.length >= maxItems}
            onClick={addRow}
          >
            <Plus size={14} />
            新增一行
          </button>
        )}
      </div>
      {rows.length === 0 ? (
        <div
          style={{
            padding: "12px 14px",
            border: "1px dashed var(--p-line-strong)",
            borderRadius: "var(--p-radius-s)",
            color: "var(--p-subtle)",
            fontSize: 13,
          }}
        >
          暂无条目。
        </div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="p-list-table">
            <thead>
              <tr>
                {cols.map((col) => (
                  <th key={col.id}>{pickLabel(col.label, templateLanguage) || col.id}</th>
                ))}
                {(actions.length > 0 || canEdit) && <th>操作</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => {
                const rowKey =
                  typeof row.id === "string"
                    ? row.id
                    : typeof row._key === "string"
                      ? row._key
                      : `row-${rowIndex}`;
                const savedRowId = typeof row.id === "string" ? row.id : null;
                return (
                  <tr key={rowKey}>
                    {cols.map((col) => (
                      <td key={col.id}>
                        <ListCellInput
                          col={col}
                          value={row[col.id]}
                          editable={inputEditable}
                          templateLanguage={templateLanguage}
                          onChange={(v) => updateCell(rowIndex, col.id, v)}
                        />
                      </td>
                    ))}
                    {(actions.length > 0 || canEdit) && (
                      <td style={{ whiteSpace: "nowrap" }}>
                        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                          {savedRowId &&
                            actions.map((act) => (
                              <button
                                key={act.id}
                                type="button"
                                className="p-btn primary small"
                                disabled={!!runningAction || !!disabled}
                                onClick={() => onRunRowAction?.(act, savedRowId)}
                              >
                                <Play size={12} />
                                {pickLabel(act.label, templateLanguage) || act.id}
                              </button>
                            ))}
                          {canEdit && (
                            <button
                              type="button"
                              className="p-btn danger small"
                              aria-label="删除行"
                              disabled={!inputEditable}
                              onClick={() => removeRow(rowIndex)}
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {error && <span className="p-field-error">{error}</span>}
    </div>
  );
}

function ListCellInput({
  col,
  value,
  editable,
  templateLanguage,
  onChange,
}: {
  col: SheetField;
  value: unknown;
  editable: boolean;
  templateLanguage: string;
  onChange: (next: unknown) => void;
}) {
  if (!KNOWN_SHEET_FIELD_TYPES.has(col.type)) {
    return <span>{typeof value === "string" ? value : JSON.stringify(value)}</span>;
  }
  if (col.type === "boolean") {
    return (
      <input
        type="checkbox"
        checked={Boolean(value)}
        disabled={!editable}
        onChange={(e) => onChange(e.target.checked)}
      />
    );
  }
  if (col.type === "choice") {
    return (
      <select
        className="p-select"
        value={typeof value === "string" ? value : ""}
        disabled={!editable}
        onChange={(e) => onChange(e.target.value)}
      >
        {(col.options ?? []).map((o) => (
          <option key={o.value} value={o.value}>
            {pickLabel(o.label, templateLanguage) || o.value}
          </option>
        ))}
      </select>
    );
  }
  if (col.type === "number" || col.type === "integer") {
    return (
      <input
        type="number"
        className="p-input"
        step={col.type === "integer" ? 1 : "any"}
        min={col.min ?? undefined}
        max={col.max ?? undefined}
        value={value === "" || value === null || value === undefined ? "" : String(value)}
        disabled={!editable}
        onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
      />
    );
  }
  if (col.type === "resource") {
    const r =
      value && typeof value === "object" && !Array.isArray(value)
        ? (value as { current?: unknown; max?: unknown })
        : { current: 0, max: 0 };
    return (
      <div className="p-resource-row">
        <input
          type="number"
          className="p-input"
          step={1}
          value={r.current === "" || r.current === undefined ? "" : String(r.current)}
          disabled={!editable}
          onChange={(e) =>
            onChange({
              current: e.target.value === "" ? "" : Number(e.target.value),
              max: r.max,
            })
          }
        />
        <span>/</span>
        <input
          type="number"
          className="p-input"
          step={1}
          value={r.max === "" || r.max === undefined ? "" : String(r.max)}
          disabled={!editable}
          onChange={(e) =>
            onChange({
              current: r.current,
              max: e.target.value === "" ? "" : Number(e.target.value),
            })
          }
        />
      </div>
    );
  }
  return (
    <input
      type="text"
      className="p-input"
      value={typeof value === "string" ? value : ""}
      maxLength={col.maxLength ?? undefined}
      disabled={!editable}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
