import { useState } from "react";
import {
  variableKey,
  variableRef,
  type Editor,
  type Ref,
  type Value,
  type ValueType,
  type Variable,
} from "../types";
import { builtins, typeLabels, validValue } from "./model";

type Field<T> = { value: T; onChange: (v: T) => void; label?: string; disabled?: boolean };

export function ValueInput({
  type,
  value,
  onChange,
  label,
  disabled,
}: Field<Value> & { type: ValueType }) {
  const [draft, setDraft] = useState<{ base: Value; text: string }>();
  const props = { className: "ev-variable-input", "aria-label": label, disabled };
  if (type === "boolean") {
    return (
      <select
        {...props}
        value={typeof value === "boolean" ? String(value) : ""}
        required
        onChange={(e) => onChange(e.target.value === "true")}
      >
        {typeof value !== "boolean" && (
          <option value="" disabled>
            请选择真值
          </option>
        )}
        <option value="false">false · 假</option>
        <option value="true">true · 真</option>
      </select>
    );
  }
  if (type === "string") {
    return (
      <textarea
        {...props}
        rows={1}
        maxLength={4000}
        value={String(value)}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  // Keep incomplete signs and exponents in the field, never in the project or rehearsal.
  const text = draft?.base === value ? draft.text : String(value);
  const max =
    type === "int"
      ? Number.MAX_SAFE_INTEGER
      : type === "float"
        ? 3.4028234663852886e38
        : Number.MAX_VALUE;
  const invalid = !text || !validValue(type, Number(text));
  return (
    <input
      {...props}
      type="number"
      required
      min={-max}
      max={max}
      step={type === "int" ? 1 : "any"}
      aria-invalid={invalid}
      value={text}
      title={`请输入${typeLabels[type]}（±${max} 以内）`}
      onChange={({ currentTarget: input }) => {
        const next = input.valueAsNumber;
        const valid = validValue(type, next) && input.validity.valid;
        setDraft({ base: valid ? next : value, text: input.value });
        if (valid && next !== value) onChange(next);
      }}
      onBlur={(e) => {
        if (!e.target.form || !invalid) setDraft(undefined);
      }}
    />
  );
}

export function variableGroups({ project, book }: Editor) {
  const groups = new Map<string | undefined, Variable[]>([
    [project.active, []],
    [undefined, []],
  ]);
  for (const variable of book.variables) {
    if (!groups.has(variable.scene)) groups.set(variable.scene, []);
    groups.get(variable.scene)!.push(variable);
  }
  return Array.from(groups, ([scene, variables]) => {
    const room = project.rooms.find((r) => r.id === scene);
    const label =
      scene === undefined
        ? "全局变量"
        : scene === project.active
          ? "地图变量"
          : (room?.history.scene.name ?? `场景缺失 · ${scene}`);
    return { label, scene, variables, missing: scene !== undefined && !room };
  });
}

export function VariableSelect({
  editor,
  value,
  onChange,
  writable,
  label,
  disabled,
}: Field<Ref> & { editor: Editor; writable?: boolean }) {
  const groups = variableGroups(editor)
    .filter((g) => !g.missing && g.variables.length)
    .map((group) => ({
      label: group.label,
      items: group.variables
        .filter((v) => !builtins.some((b) => b.variable === v.id))
        .map((v) => ({
          ref: variableRef(v),
          label: `${group.label} · ${v.name} (${typeLabels[v.type]})`,
        })),
    }));
  if (!writable)
    groups.push({
      label: "内置变量 · 只读",
      items: builtins.map((b) => ({
        ref: { variable: b.variable },
        label: `${b.name} · ${b.variable}`,
      })),
    });
  const options = groups.flatMap((g) => g.items);
  const selected = variableKey(value);
  const found = options.find((o) => variableKey(o.ref) === selected);
  return (
    <select
      className="ev-variable-input"
      aria-label={label}
      disabled={disabled || !options.length}
      title={found?.label}
      value={selected}
      aria-invalid={!found}
      onChange={(e) => {
        const item = options.find((o) => variableKey(o.ref) === e.target.value);
        if (item) onChange(item.ref);
      }}
    >
      {!found && (
        <option value={selected} disabled>
          {!options.length
            ? "请先创建变量"
            : value.variable
              ? `变量不可用 · ${value.variable}`
              : "请选择变量"}
        </option>
      )}
      {groups.map(
        ({ label: group, items }) =>
          items.length > 0 && (
            <optgroup key={variableKey(items[0].ref)} label={group}>
              {items.map(({ ref, label: text }) => (
                <option key={variableKey(ref)} value={variableKey(ref)}>
                  {text}
                </option>
              ))}
            </optgroup>
          ),
      )}
    </select>
  );
}
