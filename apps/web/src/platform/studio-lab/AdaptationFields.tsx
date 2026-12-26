import { useState } from "react";
import {
  adaptationIssue,
  ruleIdentity,
  type RuleAdaptation,
  type RuleDeclaration,
  type RuleField,
  type RuleRef,
  type RuleScope as Scope,
  type RuleValue,
} from "../../../../../packages/studio-core/adaptations.js";

const common = {
  blocks: [
    ["check", "检定建议", 256],
    ["difficulty", "难度", 128],
    ["success", "成功提示", 2000],
    ["failure", "失败提示", 2000],
  ],
  people: [["stats", "人物数值", 4000]],
} as const;

// A changed type or a retired choice must not turn into a blank input on save.
export function readOnlyReason(item: RuleAdaptation, scope: Scope, declaration?: RuleDeclaration) {
  if (item.version !== 1) return `不认识的适配格式 v${item.version}。`;
  if (!item.fields?.length) return;
  if (!declaration) return "尚无对应版次的模块声明，无法识别扩展。";
  for (const { key, value } of item.fields) {
    const field = declaration[scope].find((f) => f.key === key);
    if (
      !field ||
      (field.type === "enum" && (typeof value !== "string" || !field.options?.includes(value))) ||
      (field.type === "text" && typeof value !== "string") ||
      (field.type === "number" && typeof value !== "number") ||
      (field.type === "boolean" && typeof value !== "boolean")
    )
      return `当前声明无法识别扩展「${key}」或它的值。`;
  }
}

export function ReadOnlyFields({ item, scope }: { item: RuleAdaptation; scope: Scope }) {
  return (
    <dl className="adapt-readonly">
      {common[scope].map(([key, label]) =>
        item[key] !== undefined ? (
          <div key={key}>
            <dt>{label}</dt>
            <dd>{item[key]}</dd>
          </div>
        ) : null,
      )}
      {item.fields?.map(({ key, value }) => (
        <div key={key}>
          <dt>扩展 · {key}</dt>
          <dd>{String(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function Extension({
  field,
  value,
  change,
}: {
  field: RuleField;
  value: string;
  change: (value: string) => void;
}) {
  const { type, options, required, min, max } = field;
  return (
    <label>
      {field.label}
      {required && "（必填）"}
      {type === "number" ? (
        <input
          inputMode="decimal"
          placeholder={`${min ?? -1e9} 至 ${max ?? 1e9}`}
          value={value}
          onChange={(e) => change(e.target.value)}
        />
      ) : type === "text" ? (
        <textarea
          rows={2}
          maxLength={field.maxLength ?? 2000}
          value={value}
          onChange={(e) => change(e.target.value)}
        />
      ) : (
        <select value={value} onChange={(e) => change(e.target.value)}>
          <option value="">未填写</option>
          {type === "boolean" ? (
            <>
              <option value="true">是</option>
              <option value="false">否</option>
            </>
          ) : (
            options?.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))
          )}
        </select>
      )}
    </label>
  );
}

export function AdaptationFields({
  scope,
  rule,
  item,
  declaration,
  busy,
  save,
}: {
  scope: Scope;
  rule: RuleRef;
  item?: RuleAdaptation;
  declaration?: RuleDeclaration;
  busy: boolean;
  save: (item: RuleAdaptation) => void;
}) {
  const [text, setText] = useState<Partial<RuleAdaptation>>(item ?? {});
  // Keep raw input until save: an incomplete number is not an omitted value, and false ≠ absent.
  const [values, setValues] = useState(
    () => new Map(item?.fields?.map(({ key, value }) => [key, String(value)] as const)),
  );
  const [error, setError] = useState("");
  const extensions = declaration?.[scope] ?? [];

  function apply() {
    const next: RuleAdaptation = { ...ruleIdentity(rule), version: 1 };
    for (const [key] of common[scope]) {
      const value = text[key];
      if (value?.trim()) next[key] = value;
    }
    const fields: RuleValue[] = [];
    for (const field of extensions) {
      const raw = values.get(field.key);
      if (!raw?.trim()) continue;
      const value = field.type === "number" ? raw.trim() : raw;
      if (field.type === "number" && !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value))
        return setError(`「${field.label}」请填写数字。`);
      fields.push({
        key: field.key,
        value:
          field.type === "number"
            ? Number(value)
            : field.type === "boolean"
              ? value === "true"
              : value,
      });
    }
    if (fields.length) next.fields = fields;
    const issue = adaptationIssue(next, scope, declaration);
    if (issue) return setError(issue);
    save(next);
  }

  return (
    <div className="adapt-fields" onInput={() => setError("")}>
      {common[scope].map(([key, label, limit]) => (
        <label key={key}>
          {label}
          <textarea
            rows={limit <= 256 ? 1 : 3}
            maxLength={limit}
            value={text[key] ?? ""}
            onChange={(e) => setText({ ...text, [key]: e.target.value })}
          />
        </label>
      ))}
      {!!extensions.length && <strong>模块扩展</strong>}
      {extensions.map((field) => (
        <Extension
          key={field.key}
          field={field}
          value={values.get(field.key) ?? ""}
          change={(value) => setValues(new Map(values).set(field.key, value))}
        />
      ))}
      {error && <p role="alert">{error}</p>}
      <button type="button" className="primary" disabled={busy} onClick={apply}>
        {scope === "people" ? "暂存此版到人物" : "保存此版适配"}
      </button>
    </div>
  );
}
