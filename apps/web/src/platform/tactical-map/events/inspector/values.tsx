import { Braces } from "lucide-react";
import {
  variableKey,
  variableRef,
  type Compare,
  type Editor,
  type Operation,
  type Ref,
  type Step,
} from "../types";
import { ValueInput, VariableSelect } from "../variables/inputs";
import {
  builtins,
  defaultValue,
  formatOffset,
  formatOffsetTime,
  typeLabels,
  variableType,
} from "../variables/model";
import type { Setting } from "./fields";

export function comparison(editor: Editor, ref?: Ref): Compare {
  const available = editor.book.variables;
  const first =
    available.find((v) => v.scene === editor.current?.home) ??
    available.find((v) => v.scope === "global") ??
    available[0];
  const target = ref ?? (first ? variableRef(first) : { variable: "round" });
  const type = variableType(editor.book, target) ?? "int";
  const value =
    target.variable === "current_time"
      ? formatOffsetTime(Date.now(), editor.book.utcOffsetMinutes)
      : type === "boolean"
        ? true
        : target.variable === "round"
          ? 1
          : defaultValue(type);
  return { ...target, op: "compare", comparator: "eq", value };
}

function VariableField({
  editor,
  value,
  onChange,
  label,
  writable,
}: Setting<Ref> & { label: string; writable?: boolean }) {
  return (
    <div className="ei-reference">
      <div className="ei-row">
        <span>{label}</span>
        <button type="button" className="ei-link" onClick={editor.variables}>
          <Braces />
          编辑变量
        </button>
      </div>
      <VariableSelect
        editor={editor}
        value={value}
        label={label}
        onChange={onChange}
        writable={writable}
      />
    </div>
  );
}

const comparators: Record<Compare["comparator"], string> = {
  eq: "等于 =",
  ne: "不等于 ≠",
  lt: "小于 <",
  lte: "小于等于 ≤",
  gt: "大于 >",
  gte: "大于等于 ≥",
};

export function CompareFields({
  editor,
  value,
  onChange,
  watch,
}: Setting<Compare> & { watch?: boolean }) {
  const type = variableType(editor.book, value);
  const options = Object.entries(comparators).filter(
    ([key]) => type !== "boolean" || key === "eq" || key === "ne",
  );
  return (
    <>
      <VariableField
        editor={editor}
        label={watch ? "监听的变量" : "变量"}
        value={value}
        onChange={(ref) => onChange(comparison(editor, ref))}
      />
      {type && (
        <div className="ei-pair">
          <label>
            比较
            <select
              aria-label="比较"
              value={value.comparator}
              onChange={(e) =>
                onChange({ ...value, comparator: e.target.value as Compare["comparator"] })
              }
            >
              {!options.some(([key]) => key === value.comparator) && (
                <option value={value.comparator} disabled>
                  无效比较
                </option>
              )}
              {options.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            值 · {typeLabels[type]}
            <ValueInput
              key={variableKey(value)}
              label="比较值"
              type={type}
              value={value.value}
              onChange={(v) => onChange({ ...value, value: v })}
            />
          </label>
        </div>
      )}
      {value.variable === "current_time" && (
        <p>
          按时间字符串比较，格式为 YYYY-MM-DDThh:mm:ss{formatOffset(editor.book.utcOffsetMinutes)}。
        </p>
      )}
    </>
  );
}

const operations: Record<Operation["type"], string> = {
  set: "赋值",
  add: "增加",
  subtract: "减少",
  toggle: "取反",
};

export function VariableFields({
  editor,
  step,
}: {
  editor: Editor;
  step: Extract<Step, { kind: "variable" }>;
}) {
  const { operation } = step;
  const type = builtins.some((v) => v.variable === step.variable)
    ? undefined
    : variableType(editor.book, step);
  const options = Object.entries(operations).filter(
    ([key]) =>
      key === "set" ||
      (type === "boolean" ? key === "toggle" : type !== "string" && key !== "toggle"),
  );
  const listeners = editor.book.events.filter(
    (event) =>
      event.binding?.kind === "watch" && variableKey(event.binding.condition) === variableKey(step),
  );
  function change(next: Operation) {
    editor.replace({ ...step, operation: next });
  }
  function select(ref: Ref) {
    const type = variableType(editor.book, ref);
    if (type)
      editor.replace({
        id: step.id,
        kind: "variable",
        ...ref,
        operation: { type: "set", value: defaultValue(type) },
      });
  }
  return (
    <>
      <VariableField editor={editor} label="变量" value={step} onChange={select} writable />
      {!type ? (
        <p>请选择可写的地图或全局变量。内置变量只读。</p>
      ) : (
        <div className="ei-pair">
          <label>
            操作
            <select
              aria-label="变量操作"
              value={operation.type}
              onChange={(e) => {
                const next = e.target.value as Operation["type"];
                if (next === "set") change({ type: next, value: defaultValue(type) });
                else if (next === "toggle") change({ type: next });
                else change({ type: next, amount: "amount" in operation ? operation.amount : 1 });
              }}
            >
              {!options.some(([key]) => key === operation.type) && (
                <option value={operation.type} disabled>
                  无效操作
                </option>
              )}
              {options.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {operation.type !== "toggle" && (
            <label>
              值 · {typeLabels[type]}
              <ValueInput
                label="操作值"
                key={`${variableKey(step)}/${operation.type}`}
                type={type}
                value={operation.type === "set" ? operation.value : operation.amount}
                onChange={(value) => {
                  if (operation.type === "set") change({ type: "set", value });
                  else if (typeof value === "number") change({ ...operation, amount: value });
                }}
              />
            </label>
          )}
        </div>
      )}
      {listeners.length > 0 && (
        <div className="ei-stack">
          <span>{listeners.length} 个事件在监听此变量</span>
          {listeners.map((event) => (
            <button
              type="button"
              className="ei-link"
              key={event.id}
              onClick={() => editor.select({ eventId: event.id }, true)}
            >
              <span className="ei-clip">{event.title || "未命名事件"}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
