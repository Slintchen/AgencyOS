import { useEffect, useRef, useState, type ReactNode } from "react";
import { isCurrentSession, sessionGeneration } from "../../../api";
import { listSheets } from "../../api";
import { pickLabel } from "../../sheets/helpers";
import type { RulesModule, SheetFieldOption, SheetKind } from "../../types";
import { monsterTemplates, type Edition, type Template } from "./card";
import { monsterFeatures } from "./configuration";

export function TemplateFields({
  module,
  edition,
  ownerId,
  source,
  choose,
}: {
  module: RulesModule;
  edition: Edition;
  ownerId: string;
  source: Template | null;
  choose: (source: Template | null) => void;
}) {
  const [options, setOptions] = useState<Template[] | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!module.id || !ownerId) return;
    const session = sessionGeneration();
    let live = true;
    listSheets(module.id)
      .then((sheets) => {
        if (live && isCurrentSession(session)) {
          setOptions(monsterTemplates(module, edition, ownerId, sheets));
          setError("");
        }
      })
      .catch((e: unknown) => {
        if (live && isCurrentSession(session))
          setError(e instanceof Error ? e.message : "未能读取模板。");
      });
    return () => {
      live = false;
    };
  }, [module, edition, ownerId, revision]);
  return (
    <>
      <div className="dg-monster-heading">
        <span role="status">
          {error ||
            (!options
              ? "正在读取个人卡…"
              : options.length
                ? `同版快速 NPC · ${options.length} 张`
                : "暂无同版模板，请先自制 NPC 或从图鉴建卡。")}
        </span>
        <button
          type="button"
          disabled={!error && !options}
          onClick={() => {
            choose(null);
            setOptions(null);
            setError("");
            setRevision((n) => n + 1);
          }}
        >
          刷新模板
        </button>
      </div>
      <label>
        来源模板
        <select
          name="monsterTemplateId"
          required
          value={source?.id ?? ""}
          disabled={!options?.length}
          onChange={(e) => choose(options?.find((s) => s.id === e.currentTarget.value) ?? null)}
        >
          <option value="">请选择自己的快速 NPC</option>
          {options?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} · {s.id.slice(-6)}
            </option>
          ))}
        </select>
      </label>
      <label>
        实例名称
        <input
          key={source?.id}
          name="name"
          required
          maxLength={80}
          disabled={!source}
          defaultValue={source?.name}
        />
      </label>
      <p>
        复制模板的基础数值与配置，满血入桌，不继承状态与充能消耗。新卡和来源卡分别记录，之后互不影响。
      </p>
    </>
  );
}

function ExtraRows({ title, max, children }: { title: string; max: number; children: ReactNode }) {
  const next = useRef(0);
  const [rows, setRows] = useState<number[]>([]);
  return (
    <>
      {rows.map((row, i) => (
        <div className="dg-monster-row" key={row}>
          {children}
          <button
            type="button"
            aria-label={`移除第 ${i + 1} 条${title}`}
            onClick={() => setRows(rows.filter((id) => id !== row))}
          >
            移除
          </button>
        </div>
      ))}
      <button
        type="button"
        disabled={rows.length >= max}
        onClick={() => setRows([...rows, next.current++])}
      >
        添加{title}
      </button>
    </>
  );
}

export function CombatFields({ module, kind }: { module: RulesModule; kind: SheetKind }) {
  const { actions, defenses, charges } = monsterFeatures(module, kind);
  if (!actions.length && !defenses && !charges) return null;
  const language = module.sheets!.language;
  const options = (items: SheetFieldOption[]) =>
    items.map(({ label, value }) => (
      <option key={value} value={value}>
        {pickLabel(label, language) || value}
      </option>
    ));
  return (
    <details>
      <summary>战斗动作与防御</summary>
      <div className="dg-monster-config">
        {actions.map((action) => (
          <div key={action.id}>
            <label className="tw-check">
              <input type="checkbox" name={action.id} />
              {pickLabel(action.label, language)}
            </label>
            <small>{pickLabel(action.hint, language)}</small>
          </div>
        ))}
        {defenses && (
          <>
            <small>{pickLabel(defenses.hint, language)}</small>
            <ExtraRows title="防御" max={defenses.max}>
              <label>
                伤害类型<select name="damageType">{options(defenses.types)}</select>
              </label>
              <label>
                效果<select name="effect">{options(defenses.effects)}</select>
              </label>
            </ExtraRows>
          </>
        )}
        {charges && (
          <>
            <small>手动充能只记名称与可用状态，由主持在卡上标记，不会自动执行。</small>
            <ExtraRows title="手动充能" max={charges.max}>
              <label>
                能力名称
                <input name="rechargeName" required maxLength={charges.length} />
              </label>
            </ExtraRows>
          </>
        )}
      </div>
    </details>
  );
}
