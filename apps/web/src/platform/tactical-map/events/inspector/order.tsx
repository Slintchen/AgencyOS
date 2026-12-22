import { ArrowDown, ArrowRight, ArrowUp, Plus, Trash2 } from "lucide-react";
import { isCycle, locateStep, stepDetail, stepLabel, walkSteps } from "../tree";
import type { Editor, Script, Step } from "../types";
import { IconButton } from "./fields";

type ChainProps = { editor: Editor; event: Script; steps: Step[]; branchId?: string };
export const code = (index: number) => `#${String(index + 1).padStart(2, "0")}`;

function describe(editor: Editor, step: Step, index: number) {
  return `${code(index)} ${stepLabel(step)} · ${stepDetail(step, editor.book, editor.project).slice(0, 64)}`;
}

// Every link has an explicit insertion point. The select moves an existing step, never
// copies it, and the arrow opens the linked step without modifying the order.
export function NextStep({
  editor,
  event,
  steps,
  branchId,
  index = -1,
  label = "下一步",
}: ChainProps & { index?: number; label?: string }) {
  const all = walkSteps(event.steps);
  const next = steps[index + 1];
  const full = steps.length >= 64 || all.length >= 256;
  const target = { eventId: event.id, branchId, after: steps[index]?.id };
  return (
    <div className="ei-field ei-next">
      <span>{label}</span>
      <div className="ei-inline">
        <select
          aria-label={label}
          title="选择已有步骤移到这里"
          value={next?.id ?? ""}
          onChange={(e) => editor.connect(target, e.target.value)}
        >
          <option value="" disabled>
            结束
          </option>
          {all.map(
            (step, i) =>
              !isCycle(step, target) && (
                <option key={step.id} value={step.id}>
                  {describe(editor, step, i)}
                </option>
              ),
          )}
        </select>
        {next && (
          <IconButton
            label={`编辑${label}`}
            onClick={() => editor.select({ eventId: event.id, stepId: next.id }, true)}
          >
            <ArrowRight />
          </IconButton>
        )}
        <IconButton
          label={full ? "已达步骤上限" : `${label} · 插入节点`}
          disabled={full}
          onClick={() => editor.add(target)}
        >
          <Plus />
        </IconButton>
      </div>
    </div>
  );
}

function MoveButtons({ editor, event, steps, branchId, index }: ChainProps & { index: number }) {
  const step = steps[index];
  function move(after: number) {
    editor.connect({ eventId: event.id, branchId, after: steps[after]?.id }, step.id);
  }
  return (
    <>
      <IconButton label="上移步骤" onClick={() => move(index - 2)} disabled={index === 0}>
        <ArrowUp />
      </IconButton>
      <IconButton
        label="下移步骤"
        onClick={() => move(index + 1)}
        disabled={index === steps.length - 1}
      >
        <ArrowDown />
      </IconButton>
    </>
  );
}

export function StepList(props: ChainProps) {
  const { editor, event, branchId, steps } = props;
  const all = walkSteps(event.steps);
  return (
    <div className="ei-list">
      <div className="ei-row">
        <strong>
          {branchId ? "分支步骤" : "主线步骤"} · {steps.length}
        </strong>
        <button
          type="button"
          className="ei-link"
          disabled={steps.length >= 64 || all.length >= 256}
          onClick={() => editor.add({ eventId: event.id, branchId, after: steps.at(-1)?.id })}
        >
          <Plus />
          {steps.length ? "末尾添加" : "添加步骤"}
        </button>
      </div>
      {steps.map((step, index) => {
        const selection = { eventId: event.id, stepId: step.id };
        const title = describe(editor, step, all.indexOf(step));
        return (
          <div className="ei-inline" key={step.id} role="group" aria-label={title}>
            <button
              type="button"
              className="ei-link"
              title={title}
              onClick={() => editor.select(selection, true)}
            >
              <span className="ei-clip">{title}</span>
            </button>
            <MoveButtons {...props} index={index} />
            <IconButton label="删除步骤" onClick={() => editor.remove(selection)}>
              <Trash2 />
            </IconButton>
          </div>
        );
      })}
    </div>
  );
}

export function StepOrder({ editor, event, step }: { editor: Editor; event: Script; step: Step }) {
  const at = locateStep(event, step.id);
  if (!at) return null;
  const parent =
    at.branchId &&
    walkSteps(event.steps).find(
      (item) =>
        item.kind === "condition" &&
        (item.else?.id === at.branchId || item.branches.some((b) => b.id === at.branchId)),
    );
  return (
    <>
      <NextStep editor={editor} event={event} {...at} />
      <div className="ei-inline">
        <span>
          {parent ? "分支" : "主线"} · 第 {at.index + 1} / {at.steps.length} 步
        </span>
        <MoveButtons editor={editor} event={event} {...at} />
      </div>
      {parent && (
        <button
          type="button"
          className="ei-outline"
          onClick={() => editor.select({ eventId: event.id, stepId: parent.id }, true)}
        >
          返回所属条件分支
        </button>
      )}
    </>
  );
}
