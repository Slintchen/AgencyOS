import { useState } from "react";
import { useEncounter } from "../../platform/encounter/useEncounter";
import { formatValuePreview, pickLabel } from "../../platform/sheets/helpers";
import { visibleSheetGroups } from "../../platform/sheets/SheetNavigation";
import type { GenericTable, Sheet, SheetField, SheetTemplate } from "../../platform/types";
import "./genericScreen.css";

function fieldText(field: SheetField, value: unknown, language: string) {
  if (field.type === "choice") {
    const option = field.options?.find((item) => item.value === value);
    if (option) return pickLabel(option.label, language) || option.value;
  }
  if (Array.isArray(value)) return `${value.length} 项`;
  return formatValuePreview(value) || "—";
}

// Never mount another editable sheet or infer hidden values from template defaults.
export function GenericSheetScreen({
  sheets,
  template,
  me,
}: {
  sheets: Sheet[];
  template: SheetTemplate;
  me: string;
}) {
  const [selected, select] = useState("");
  const sheet =
    sheets.find((s) => s.id === selected) ?? sheets.find((s) => s.owner.id === me) ?? sheets[0];
  const kind = template.kinds.find((k) => k.id === sheet?.kind);
  if (!sheet || !kind) return <p className="companion-empty">暂无可见的桌上角色卡。</p>;
  const groups = visibleSheetGroups(kind.groups, sheet.values, [], template.language);
  return (
    <section className="generic-screen" aria-label="桌上角色卡摘要">
      <strong>角色摘要 · 只读</strong>
      <select
        className="p-select"
        aria-label="查看角色"
        value={sheet.id}
        onChange={(event) => select(event.target.value)}
      >
        {sheets.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name} · {item.owner.displayName}
          </option>
        ))}
      </select>
      {!groups.length && <p>暂无可见字段。</p>}
      {groups.map((group) => (
        <details key={`${sheet.id}:${group.id}`} open>
          <summary>{group.label}</summary>
          <dl>
            {group.visibleFields.map((field) => (
              <div key={field.id}>
                <dt>{pickLabel(field.label, template.language) || field.id}</dt>
                <dd>{fieldText(field, sheet.values[field.id], template.language)}</dd>
              </div>
            ))}
          </dl>
        </details>
      ))}
    </section>
  );
}

export function GenericCombatScreen({ table }: { table: GenericTable }) {
  const { snapshot, syncError } = useEncounter(
    `/${encodeURIComponent(table.module)}/tables/${encodeURIComponent(table.id)}/encounter`,
  );
  if (syncError)
    return (
      <p className="companion-empty" role="alert">
        {syncError}
      </p>
    );
  if (!snapshot)
    return (
      <p className="companion-empty" role="status">
        正在同步遭遇…
      </p>
    );
  const { current, fighters, paused, pendingTurn, round, reason } = snapshot;
  return (
    <section className="generic-screen" aria-label="战斗轮次与先攻">
      <strong aria-live="polite">
        {current ? `${paused ? "已暂停 · " : ""}第 ${round} 轮` : "自由探索"} · 只读
      </strong>
      {!current && reason && <p>战斗结束 · {reason}</p>}
      {current && !fighters.some((fighter) => fighter.id === current) && <p>等待主持处理</p>}
      {current && (
        <ol>
          {fighters.map((fighter) => (
            <li key={fighter.id} aria-current={fighter.id === current ? "step" : undefined}>
              <strong>
                {fighter.id === current && (pendingTurn ? "预选 · " : "当前回合 · ")}
                {fighter.name}
              </strong>
              <div>
                先攻 {fighter.initiative}
                {fighter.hp != null && ` · HP ${fighter.hp}`}
                {fighter.firstRound != null &&
                  fighter.firstRound > round &&
                  ` · 等待第 ${fighter.firstRound} 轮`}
                {fighter.dead ? " · 死亡" : fighter.disabled ? " · 无法行动" : ""}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
