import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { conditionDetail } from "../tree";
import { newId, type Branch, type Condition, type Editor, type Script, type Step } from "../types";
import { IconButton, SceneField, type Setting } from "./fields";
import { useIssueSelection, useIssueTarget } from "./focus";
import { NextStep, StepList } from "./order";
import { CompareFields, comparison } from "./values";

const operations: Record<Condition["op"], string> = {
  compare: "变量比较",
  players_in_scene: "玩家在场景中",
  all: "全部满足（且）",
  any: "任一满足（或）",
  not: "取反（非）",
};

function Expression({
  editor,
  value,
  onChange,
  depth = 0,
  path,
  remove,
}: Setting<Condition> & { depth?: number; path?: string; remove?: () => void }) {
  const focused =
    path !== undefined && !path.startsWith(".conditions[") && !path.startsWith(".condition.");
  const reveal = useIssueTarget(focused ? editor.focusIssue : undefined);
  const children =
    "conditions" in value ? value.conditions : "condition" in value ? [value.condition] : [];
  function change(op: Condition["op"]) {
    if (op === "all" || op === "any") {
      onChange({ op, conditions: children.length ? children : [value] });
      return;
    }
    if (children.length > 1 && !confirm("只保留第一个子条件，移除其余子条件？")) return;
    const child = children[0];
    if (op === "not") onChange({ op, condition: child ?? value });
    else if (child?.op === op) onChange(child);
    else if (op === "players_in_scene")
      onChange({ op, scene: editor.current?.home ?? editor.project.active });
    else onChange(comparison(editor));
  }
  return (
    <div className="ei-expression" data-ei-issue={focused || undefined}>
      <div className="ei-inline">
        <select
          ref={reveal}
          aria-label={depth ? `第 ${depth} 层子条件类型` : "条件类型"}
          value={value.op}
          onChange={(e) => change(e.target.value as Condition["op"])}
        >
          {Object.entries(operations).map(([op, label]) => (
            <option
              key={op}
              value={op}
              disabled={depth >= 8 && (op === "all" || op === "any" || op === "not")}
            >
              {label}
            </option>
          ))}
        </select>
        {remove && (
          <IconButton label="删除子条件" onClick={remove}>
            <Trash2 />
          </IconButton>
        )}
      </div>
      {value.op === "players_in_scene" && (
        <SceneField
          editor={editor}
          value={value.scene}
          onChange={(scene) => onChange({ ...value, scene })}
        />
      )}
      {value.op === "compare" && (
        <CompareFields editor={editor} value={value} onChange={onChange} />
      )}
      {value.op === "not" && (
        <Expression
          editor={editor}
          value={value.condition}
          depth={depth + 1}
          path={path?.startsWith(".condition.") ? path.slice(".condition".length) : undefined}
          onChange={(condition) => onChange({ ...value, condition })}
        />
      )}
      {"conditions" in value && (
        <>
          {value.conditions.map((condition, i) => (
            <Expression
              key={i}
              editor={editor}
              value={condition}
              depth={depth + 1}
              path={
                path?.startsWith(`.conditions[${i}]`)
                  ? path.slice(`.conditions[${i}]`.length)
                  : undefined
              }
              remove={
                value.conditions.length === 1
                  ? undefined
                  : () => onChange({ ...value, conditions: children.filter((_, j) => j !== i) })
              }
              onChange={(next) =>
                onChange({
                  ...value,
                  conditions: children.map((item, j) => (j === i ? next : item)),
                })
              }
            />
          ))}
          <button
            type="button"
            className="ei-link"
            disabled={children.length >= 16 || depth >= 8}
            onClick={() => onChange({ ...value, conditions: [...children, comparison(editor)] })}
          >
            <Plus />
            添加子条件 · {children.length}/16
          </button>
        </>
      )}
    </div>
  );
}

export function BranchFields({
  editor,
  event,
  step,
}: {
  editor: Editor;
  event: Script;
  step: Extract<Step, { kind: "condition" }>;
}) {
  const { branches, else: fallback } = step;
  // A nested step's path also contains its ancestors' branch indices. Only its own suffix matters.
  const issue =
    editor.focusIssue?.stepId === step.id && editor.focusIssue.eventId === event.id
      ? editor.focusIssue
      : undefined;
  const suffix = issue?.path.split(/\.steps\[\d+\]/).at(-1);
  const match = suffix?.match(/^\.(?:branches\[(\d+)\]|else)(.*)$/);
  const target = match && (match[1] ? branches[Number(match[1])] : fallback);
  const [selected, select] = useIssueSelection(issue, target?.id);
  const active =
    branches.find((b) => b.id === selected) ??
    (fallback && selected === fallback.id ? fallback : (branches[0] ?? fallback));
  const index = branches.findIndex((item) => item.id === active?.id);
  const path = target && active === target ? match?.[2] : undefined;
  const expressionPath = path?.startsWith(".condition")
    ? path.slice(".condition".length)
    : undefined;
  const focusBranch =
    (path !== undefined && expressionPath === undefined) || suffix === ".branches";
  const reveal = useIssueTarget(focusBranch ? issue : undefined);
  function add(otherwise: boolean) {
    const chain = { id: newId(), steps: [] };
    if (otherwise) editor.replace({ ...step, else: chain });
    else
      editor.replace({
        ...step,
        branches: [...branches, { ...chain, condition: comparison(editor) }],
      });
    select(chain.id);
  }
  function replace(next: Branch) {
    editor.replace({ ...step, branches: branches.map((item, i) => (i === index ? next : item)) });
  }
  function move(to: number) {
    const next = branches.slice();
    next.splice(to, 0, ...next.splice(index, 1));
    editor.replace({ ...step, branches: next });
    select(active.id);
  }
  function remove() {
    if (!confirm("删除当前分支及其中的所有步骤？")) return;
    if (active === fallback) editor.replace({ ...step, else: undefined });
    else editor.replace({ ...step, branches: branches.filter((item) => item !== active) });
    select(undefined);
  }
  return (
    <>
      <p>依次判断，只执行首个满足条件的分支。分支结束后继续下一步。</p>
      <div className="ei-inline">
        <select
          aria-label="当前分支"
          ref={reveal}
          data-ei-issue={focusBranch || undefined}
          value={active?.id ?? ""}
          onChange={(e) => select(e.target.value)}
        >
          {branches.map((item, i) => (
            <option key={item.id} value={item.id}>
              {i + 1} · {conditionDetail(item.condition, editor.book, editor.project).slice(0, 64)}
            </option>
          ))}
          {fallback && <option value={fallback.id}>否则 · 全部不满足</option>}
        </select>
        {active && (
          <IconButton
            label="删除分支"
            onClick={remove}
            disabled={index >= 0 && branches.length <= 1}
          >
            <Trash2 />
          </IconButton>
        )}
      </div>
      <div className="ei-inline">
        <button
          type="button"
          className="ei-link"
          disabled={branches.length >= 16}
          onClick={() => add(false)}
        >
          <Plus />
          添加分支 · {branches.length}/16
        </button>
        {index >= 0 && branches.length > 1 && (
          <>
            <IconButton label="上移分支" disabled={index === 0} onClick={() => move(index - 1)}>
              <ArrowUp />
            </IconButton>
            <IconButton
              label="下移分支"
              disabled={index === branches.length - 1}
              onClick={() => move(index + 1)}
            >
              <ArrowDown />
            </IconButton>
          </>
        )}
      </div>
      {!fallback && (
        <button type="button" className="ei-outline" onClick={() => add(true)}>
          <Plus />
          添加「否则」分支
        </button>
      )}
      {active && (
        <div className="ei-stack" key={active.id}>
          {index >= 0 && (
            <Expression
              editor={editor}
              value={branches[index].condition}
              path={expressionPath}
              onChange={(condition) => replace({ ...branches[index], condition })}
            />
          )}
          <NextStep
            editor={editor}
            event={event}
            steps={active.steps}
            branchId={active.id}
            label={index >= 0 ? "满足条件" : "否则执行"}
          />
          <StepList editor={editor} event={event} steps={active.steps} branchId={active.id} />
        </div>
      )}
    </>
  );
}
