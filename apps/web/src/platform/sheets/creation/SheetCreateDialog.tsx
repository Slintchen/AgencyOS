import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import type { Sheet, SheetKind, SheetTemplate } from "../../types";
import { tableRuleSets, tableSeats } from "../../rule-sets";
import { pickLabel } from "../helpers";
import { SheetFieldControl } from "../SheetFieldControl";
import { creationDraft, creationFields, creationValues, describeValue } from "./model";

export const seatLabels = {
  required: "入座必选",
  optional: "入座可选",
  none: "仅个人管理",
};

export function SheetCreateDialog({
  moduleName,
  template,
  initialKind,
  sheets,
  onClose,
  onCreate,
}: {
  moduleName: string;
  template: SheetTemplate;
  initialKind: SheetKind;
  sheets: Sheet[];
  onClose: () => void;
  onCreate: (payload: {
    name: string;
    kind: string;
    values?: Record<string, unknown>;
  }) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [state, setState] = useState(() => creationDraft(initialKind));
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const [invalidField, setInvalidField] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const { kinds, language } = template;
  const kind = kinds.find((k) => k.id === state.kind);
  const rules = tableRuleSets(template);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useLayoutEffect(() => {
    if (invalidField && expanded) {
      document.getElementById(`new-sheet-field-${invalidField}`)?.focus();
    }
  }, [invalidField, expanded]);

  function choose(next: SheetKind, index = 0) {
    setState(creationDraft(next, index));
    setInvalidField(undefined);
    setError("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!kind || !trimmed || submitting) return;
    const result = creationValues(kind, state.draft, language);
    if (result.error) {
      setInvalidField(result.invalidField);
      setError(result.error);
      setExpanded(true);
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      await onCreate({ name: trimmed, kind: kind.id, values: result.values });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  const { fields, groups } = creationFields(kind ?? initialKind);
  const presets = kind?.creation?.presets ?? [];
  const guided = !!kind && fields.length > 0;
  const rulesOnly = rules.length > 0 && rules.length === kinds.length;

  return (
    <dialog
      ref={dialog}
      className={`platform-modal p-forge${guided ? " has-guide" : ""}`}
      aria-label="创建角色卡"
      onCancel={(event) => {
        event.preventDefault();
        if (!submitting) onClose();
      }}
    >
      <div className="platform-modal-head">
        <h2>创建角色卡 · {moduleName}</h2>
        <button
          type="button"
          className="p-btn ghost small"
          aria-label="关闭"
          disabled={submitting}
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>
      <form noValidate onSubmit={submit}>
        <fieldset disabled={submitting}>
          {rules.length > 0 && (
            <div className="p-forge-rules" role="group" aria-label="规则版本">
              {rules.map((rule) => {
                const { player } = tableSeats(template, rule, true);
                if (!player) return null;
                const active = rule === kind?.ruleSet;
                return (
                  <button
                    key={rule}
                    type="button"
                    aria-pressed={active}
                    className={`p-btn${active ? " primary" : ""}`}
                    onClick={() => !active && choose(player)}
                  >
                    {rule} 版
                  </button>
                );
              })}
            </div>
          )}
          {!rulesOnly && (
            <div className="p-field">
              <label htmlFor="new-sheet-kind">角色卡种类</label>
              <select
                id="new-sheet-kind"
                className="p-select"
                value={state.kind}
                onChange={(e) => choose(kinds[e.target.selectedIndex])}
              >
                {kinds.map((k) => (
                  <option key={k.id} value={k.id}>
                    {pickLabel(k.label, language)}（{sheets.filter((s) => s.kind === k.id).length}/
                    {k.limit}，{seatLabels[k.seat] ?? k.seat}）
                  </option>
                ))}
              </select>
            </div>
          )}
          {kind?.ruleSet && (
            <p className="p-forge-note">
              {pickLabel(kind.label, language)} · 已有{" "}
              {sheets.filter((s) => s.kind === kind.id).length}/{kind.limit}{" "}
              张。建卡后只能加入同版游戏桌。
            </p>
          )}
          <div className="p-forge-fields">
            <div className="p-field">
              <label htmlFor="new-sheet-name">角色名称</label>
              <input
                id="new-sheet-name"
                className="p-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                required
                placeholder={guided ? "为角色取个名字" : "创建后将进入角色卡详情页填写各字段"}
              />
            </div>
            {guided && presets.length > 0 && (
              <div className="p-field">
                <label htmlFor="new-sheet-preset">快速预设{state.edited && " · 已调整"}</label>
                <select
                  id="new-sheet-preset"
                  className="p-select"
                  value={state.preset}
                  onChange={(e) => choose(kind, Number(e.target.value))}
                >
                  {presets.map((preset, index) => (
                    <option key={index} value={index}>
                      {pickLabel(preset.label, language)}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          {guided && (
            <>
              <dl className="p-forge-preview" aria-live="polite">
                {fields.slice(0, 4).map((field) => (
                  <div key={field.id}>
                    <dt>{pickLabel(field.label, language)}</dt>
                    <dd>{describeValue(field, state.draft[field.id], language) || "—"}</dd>
                  </div>
                ))}
              </dl>
              <p className="p-forge-note">
                {state.edited
                  ? "切换版本、卡种或预设会重置已调整的字段，只保留角色名称。"
                  : "可直接创建，也可先调整下方字段。创建后请核对完整卡面。"}
              </p>
              <button
                type="button"
                className="p-btn small"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                {expanded ? "收起调整" : "详细调整"}
              </button>
              {state.edited && (
                <button
                  type="button"
                  className="p-btn small ghost"
                  onClick={() => choose(kind, state.preset)}
                >
                  恢复初始值
                </button>
              )}
              {expanded &&
                Array.from(groups, ([group, items]) => {
                  const scores = items.every((f) => f.type === "integer" || f.type === "number");
                  return (
                    <section className="p-forge-section" key={`${kind.id}:${group.id}`}>
                      <h3>{pickLabel(group.label, language)}</h3>
                      {group.hint && (
                        <p className="p-forge-note">{pickLabel(group.hint, language)}</p>
                      )}
                      <div className={`p-forge-fields${scores ? " p-forge-scores" : ""}`}>
                        {items.map((field) => (
                          <SheetFieldControl
                            key={field.id}
                            controlId={`new-sheet-field-${field.id}`}
                            field={field}
                            value={state.draft[field.id]}
                            templateLanguage={language}
                            editable
                            error={invalidField === field.id ? error : undefined}
                            onChange={(next) => {
                              setInvalidField(undefined);
                              setError("");
                              setState({
                                ...state,
                                draft: { ...state.draft, [field.id]: next },
                                edited: true,
                              });
                            }}
                          />
                        ))}
                      </div>
                    </section>
                  );
                })}
            </>
          )}
          <footer>
            {!kind && (
              <div className="p-alert error" role="alert">
                卡面模板已更新，请重新选择卡种。
              </div>
            )}
            {error && (
              <div className="p-alert error" role="alert">
                {error}
              </div>
            )}
            <div className="p-actions">
              <button type="button" className="p-btn" onClick={onClose}>
                取消
              </button>
              <button type="submit" className="p-btn primary" disabled={!kind || !name.trim()}>
                {submitting ? "正在创建…" : "创建并打开"}
              </button>
            </div>
          </footer>
        </fieldset>
      </form>
    </dialog>
  );
}
