import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ChevronRight, Plus, Tags, Trash2 } from "lucide-react";
import {
  ruleIdentity,
  ruleKey,
  ruleLabel,
  type RuleRef,
} from "../../../../../packages/studio-core/adaptations.js";
import { projectInfoIssue, type Draft, type ProjectInfo, type RuleTag } from "./local";
import "./adaptations.css";

function adaptationUsage(draft: Draft) {
  const usage = new Map<string, { rule: RuleRef; blocks: number; people: number; maps: number }>();
  function add(value: RuleRef, scope: "blocks" | "people" | "maps") {
    const rule = ruleIdentity(value);
    const key = ruleKey(rule);
    const entry = usage.get(key) ?? { rule, blocks: 0, people: 0, maps: 0 };
    entry[scope]++;
    usage.set(key, entry);
  }
  for (const chapter of draft.chapters) {
    for (const block of chapter.blocks) block.adaptations?.forEach((item) => add(item, "blocks"));
  }
  for (const resource of draft.library) {
    resource.adaptations?.forEach((item) => add(item, "people"));
    resource.mapEffects?.forEach((item) => add(item, "maps"));
  }
  return usage;
}

export function ProjectRulesButton({
  rules,
  disabled,
  open,
}: {
  rules: RuleTag[];
  disabled: boolean;
  open: () => void;
}) {
  const summaryId = useId();
  const primary = rules.find((rule) => rule.primary);
  const summary = primary
    ? `主规则：${primary.name || primary.module}${primary.edition ? ` · ${primary.edition}` : ""}`
    : "未标记规则";
  return (
    <button
      className="project-rules-button"
      aria-label="剧本信息与规则"
      aria-describedby={summaryId}
      aria-haspopup="dialog"
      disabled={disabled}
      onClick={open}
    >
      <Tags aria-hidden="true" />
      剧本信息与规则
      <ChevronRight aria-hidden="true" />
      <small id={summaryId} title={summary}>
        <span>{summary}</span>
        {rules.length > 1 && `共 ${rules.length} 项`}
      </small>
    </button>
  );
}

export function ProjectRules({
  draft,
  update,
  close,
}: {
  draft: Draft;
  update: (draft: Draft) => void;
  close: () => void;
}) {
  // Keep field keys stable so deleting a row never shifts unsaved input onto another rule.
  const [rows, setRows] = useState(() => draft.rules.map((rule, key) => ({ rule, key })));
  const [usage] = useState(() => adaptationUsage(draft));
  const marked = new Set(
    rows.map(({ rule }) =>
      ruleKey({
        module: rule.module?.trim() || undefined,
        name: rule.name?.trim() || undefined,
        edition: rule.edition?.trim() || undefined,
      }),
    ),
  );
  const detached = [...usage].filter(([key]) => !marked.has(key));
  const nextKey = useRef(rows.length);
  const [primary, setPrimary] = useState(rows.find((row) => row.rule.primary)?.key);
  const [error, setError] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const focusField = useRef("");
  useLayoutEffect(() => {
    if (!focusField.current) return;
    const field = form.current?.elements.namedItem(focusField.current);
    if (field instanceof HTMLElement) field.focus();
    focusField.current = "";
  }, [rows]);

  function add(rule: RuleTag = {}) {
    const key = nextKey.current++;
    if (!rows.length) setPrimary(key);
    setError("");
    focusField.current = `name-${key}`;
    setRows([...rows, { key, rule }]);
  }

  function identify(key: number, patch: Partial<RuleRef>) {
    setRows(
      rows.map((row) => (row.key === key ? { ...row, rule: { ...row.rule, ...patch } } : row)),
    );
  }

  function remove(index: number) {
    const remaining = rows.filter((_, i) => i !== index);
    if (rows[index].key === primary) setPrimary(remaining[0]?.key);
    const next = remaining[index] ?? remaining[index - 1];
    focusField.current = next ? `name-${next.key}` : "add";
    setError("");
    setRows(remaining);
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const text = (field: string) => String(values.get(field) ?? "").trim();
    const info: ProjectInfo = {};
    for (const field of ["author", "version", "language", "description"] as const) {
      const value = text(field);
      if (value) info[field] = value;
    }
    const rules: RuleTag[] = rows.map(({ key }) => {
      const name = text(`name-${key}`);
      const module = text(`module-${key}`);
      const edition = text(`edition-${key}`);
      return {
        ...(module && { module }),
        ...(name && { name }),
        ...(edition && { edition }),
        ...(key === primary && { primary: true }),
      };
    });
    const issue = projectInfoIssue(info, rules);
    if (issue) {
      setError(issue);
      return;
    }
    const next = new Set(rules.map(ruleKey));
    const removed = draft.rules.filter(
      (rule) => usage.has(ruleKey(rule)) && !next.has(ruleKey(rule)),
    );
    if (
      removed.length &&
      !confirm(
        `解除 ${removed.map(ruleLabel).join("、")} 的标记？适配与地图联动将原样保留，不再参与发布。可在下方「未标记的适配」中恢复。`,
      )
    )
      return;
    update({ ...draft, info, rules });
    close();
  }

  return (
    <form ref={form} className="project-rules" onSubmit={apply} onInput={() => setError("")}>
      <p>《{draft.title}》的剧本信息均可选。应用后随正文一起保存。</p>
      <div className="project-meta">
        <label>
          作者
          <input name="author" defaultValue={draft.info.author} maxLength={100} />
        </label>
        <label>
          作品版本
          <input name="version" defaultValue={draft.info.version} maxLength={40} />
        </label>
        <label>
          语言
          <input name="language" defaultValue={draft.info.language} maxLength={40} />
        </label>
        <label>
          简介
          <textarea name="description" defaultValue={draft.info.description} maxLength={2000} />
        </label>
      </div>
      <div className="project-heading">
        <h3>适配规则</h3>
        <span aria-live="polite">{rows.length ? `${rows.length} / 32 项` : "未标记规则"}</span>
      </div>
      <p>
        不标记也能导出。添加规则时只填名称即可，知道模块代码也可直接填代码。发布时另选实桌模块。
        适配按代码（未填时按名称）和版次保存。修改标识或移除标记后，原适配可恢复，不会自动迁移。
      </p>
      {rows.map(({ key, rule }, index) => (
        <fieldset key={key}>
          <legend>规则 {index + 1}</legend>
          <div className="rule-fields">
            <label>
              规则名称
              <input
                name={`name-${key}`}
                value={rule.name ?? ""}
                onChange={(e) => identify(key, { name: e.target.value })}
                maxLength={80}
                placeholder="如 克苏鲁的呼唤"
              />
            </label>
            <label>
              版次
              <input
                name={`edition-${key}`}
                value={rule.edition ?? ""}
                onChange={(e) => identify(key, { edition: e.target.value })}
                maxLength={40}
                placeholder="选填，如 2024"
              />
            </label>
            <label>
              模块代码（选填）
              <input
                name={`module-${key}`}
                value={rule.module ?? ""}
                onChange={(e) => identify(key, { module: e.target.value })}
                maxLength={40}
                placeholder="不知道可留空"
                autoCapitalize="none"
                spellCheck={false}
              />
            </label>
          </div>
          <div className="rule-options">
            <label>
              <input
                type="radio"
                name="primary"
                checked={key === primary}
                onChange={() => setPrimary(key)}
              />
              主规则
            </label>
            <button
              type="button"
              className="destructive"
              aria-label={`移除规则标记 ${index + 1}`}
              onClick={() => remove(index)}
            >
              <Trash2 aria-hidden="true" /> 移除标记
            </button>
          </div>
        </fieldset>
      ))}
      <button
        name="add"
        type="button"
        className="outline"
        disabled={rows.length >= 32}
        onClick={() => add()}
      >
        <Plus aria-hidden="true" /> 添加规则
      </button>
      {!!detached.length && (
        <div className="adapt-choices">
          <strong>未标记的适配 · 只读保留，不参与发布</strong>
          {detached.map(([key, { rule, blocks, people, maps }]) => (
            <button key={key} type="button" disabled={rows.length >= 32} onClick={() => add(rule)}>
              <span>
                {ruleLabel(rule)} · {blocks} 个内容块、{people} 个人物
                {!!maps && `、${maps} 张地图联动`}
              </span>
              <span>恢复标记</span>
            </button>
          ))}
        </div>
      )}
      <div className="export-actions">
        {error && (
          <p className="save-error" role="alert">
            {error}
          </p>
        )}
        <button type="button" className="outline" onClick={close}>
          取消
        </button>
        <button className="primary">应用到草稿</button>
      </div>
    </form>
  );
}
